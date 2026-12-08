/**
 * Runs every labelled query through the REAL retrievers and freezes the results in
 * candidates.json. Needs OpenSearch, Postgres and the embedding model; reads only.
 *
 *   $env:OPENSEARCH_INDEX="code_chunks_eval"
 *   $env:POSTGRES_DSN="postgresql://codesearch:codesearch_dev_only@localhost:5432/codesearch_eval"
 *   pnpm --filter api eval:capture
 */
import { writeFileSync } from "node:fs";
import { Pool as PgPool } from "pg";
import { loadConfig } from "../src/config/app-config";
import { OpenSearchLexicalRetriever } from "../src/retrieval/opensearch-lexical.retriever";
import { CHUNKS_TABLE, PgvectorSemanticRetriever } from "../src/retrieval/pgvector-semantic.retriever";
import { TransformersQueryEmbedder } from "../src/retrieval/transformers-query-embedder";
import { Candidate, MAX_LIMIT } from "../src/retrieval/types";
import { ResolvedTarget } from "./metrics";
import { Pool, POOL_PATH, PoolQuery } from "./pool";
import { LabelledQuery, NO_ANSWER_QUERIES, QUERIES } from "./queries";

/** A label matching more chunks than this is too vague to mean "this place in the code". */
const MAX_CHUNKS_PER_TARGET = 4;

async function resolveTargets(db: PgPool, q: LabelledQuery, problems: string[]): Promise<ResolvedTarget[]> {
  const owner = new Map<string, string>();
  const resolved: ResolvedTarget[] = [];
  for (const { grade, at } of q.targets) {
    const { rows } = await db.query<{ chunk_id: string }>(
      `SELECT chunk_id FROM ${CHUNKS_TABLE}
       WHERE repo = $1 AND path = $2 AND EXISTS (SELECT 1 FROM unnest($3::text[]) AS t(s) WHERE position(t.s in content) > 0)
       ORDER BY start_line`,
      [at.repo, at.path, at.contains],
    );
    const label = `"${q.query}" -> ${at.repo}/${at.path} containing "${at.contains.join('" or "')}"`;
    if (rows.length === 0) problems.push(`no chunk matches: ${label}`);
    if (rows.length > MAX_CHUNKS_PER_TARGET) problems.push(`matches ${rows.length} chunks, too vague: ${label}`);
    for (const { chunk_id } of rows) {
      // One chunk paying out for two targets would make a perfect score unreachable.
      const other = owner.get(chunk_id);
      if (other) problems.push(`same chunk as "${other}": ${label}`);
      owner.set(chunk_id, at.contains[0]);
    }
    resolved.push({ grade, chunkIds: rows.map((r) => r.chunk_id) });
  }
  return resolved;
}

async function main(): Promise<void> {
  const cfg = loadConfig();
  const db = new PgPool({ connectionString: cfg.postgresDsn });
  try {
    const lexical = new OpenSearchLexicalRetriever(cfg.opensearchHost, cfg.opensearchIndex);
    const semantic = new PgvectorSemanticRetriever(db, new TransformersQueryEmbedder());

    const { rows } = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${CHUNKS_TABLE}`);
    const corpusChunks = rows[0].n;
    const counted = await fetch(`${cfg.opensearchHost}/${cfg.opensearchIndex}/_count`);
    const { count } = (await counted.json()) as { count: number };
    if (count !== corpusChunks) {
      throw new Error(`stores disagree: ${count} chunks in OpenSearch, ${corpusChunks} in Postgres`);
    }

    const pool: Pool = {
      capturedAt: new Date().toISOString(),
      depth: MAX_LIMIT,
      corpusChunks,
      repos: [],
      chunks: [],
      queries: [],
    };
    const repoIndex = new Map<string, number>();
    const chunkIndex = new Map<string, number>();
    const intern = (c: Candidate): number => {
      let i = chunkIndex.get(c.chunkId);
      if (i !== undefined) return i;
      let r = repoIndex.get(c.repo);
      if (r === undefined) {
        r = pool.repos.push({ repo: c.repo, stars: c.stars, pushedAt: c.pushedAt }) - 1;
        repoIndex.set(c.repo, r);
      }
      i = pool.chunks.push([c.chunkId, r, c.path, c.startLine, c.endLine]) - 1;
      chunkIndex.set(c.chunkId, i);
      return i;
    };
    // Enough digits to keep the order; full doubles would triple the file size.
    const round = (x: number) => Number(x.toFixed(6));
    const capture = async (query: string, targets: ResolvedTarget[]): Promise<PoolQuery> => ({
      query,
      targets,
      lexical: (await lexical.search(query, {}, pool.depth)).map((h) => [intern(h), round(h.bm25)]),
      semantic: (await semantic.search(query, {}, pool.depth)).map((h) => [intern(h), round(h.similarity)]),
    });

    const problems: string[] = [];
    for (const q of QUERIES) pool.queries.push(await capture(q.query, await resolveTargets(db, q, problems)));
    for (const query of NO_ANSWER_QUERIES) pool.queries.push(await capture(query, []));
    if (problems.length) throw new Error(`bad labels, nothing written:\n  ${problems.join("\n  ")}`);

    // One chunk or query per line, so a re-capture gives a readable diff.
    const lines = (items: unknown[]) => `[\n${items.map((x) => JSON.stringify(x)).join(",\n")}\n]`;
    const { repos, chunks, queries, ...header } = pool;
    const head = JSON.stringify(header).slice(0, -1);
    writeFileSync(
      POOL_PATH,
      `${head},\n"repos":${lines(repos)},\n"chunks":${lines(chunks)},\n"queries":${lines(queries)}}\n`,
    );
    console.log(`${queries.length} queries, ${chunks.length} distinct chunks of ${corpusChunks} -> ${POOL_PATH}`);
  } finally {
    await db.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
