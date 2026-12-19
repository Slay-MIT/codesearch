import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Pool } from "pg";
import { PgvectorSemanticRetriever, vectorLiteral } from "../src/retrieval/pgvector-semantic.retriever";
import { QueryEmbedder } from "../src/retrieval/types";

/**
 * Runs the real retriever against a LIVE Postgres + pgvector. Only when
 * RUN_INTEGRATION=1. Creates the table from the committed copy of the
 * ingestion worker's schema (idempotent; drift-guarded by
 * tests/test_mapping_fixture.py), writes rows under a unique repo prefix and
 * deletes them afterwards — safe against your dev database.
 *
 * Stored embeddings are REAL all-MiniLM-L6-v2 vectors from the parity fixture,
 * so the ranking assertions test real semantic neighbours, not toy numbers.
 * The query side uses a lookup embedder: model parity is tested separately.
 */
const DSN = process.env.POSTGRES_DSN ?? "postgresql://codesearch:codesearch_dev_only@localhost:5432/codesearch";
const run = process.env.RUN_INTEGRATION === "1" ? describe : describe.skip;

const { cases } = JSON.parse(readFileSync(join(__dirname, "fixtures", "query-embeddings.json"), "utf8")) as {
  cases: Array<{ text: string; vector: number[] }>;
};
const VEC = new Map(cases.map((c) => [c.text, c.vector]));
const vec = (text: string) => {
  const v = VEC.get(text);
  if (!v) throw new Error(`no fixture vector for ${JSON.stringify(text)}`);
  return v;
};

run("PgvectorSemanticRetriever (live pgvector)", () => {
  const prefix = `it-${randomUUID().slice(0, 8)}`;
  const A = `${prefix}/lib`;
  const B = `${prefix}/other`;
  const pool = new Pool({ connectionString: DSN });
  const embedder: QueryEmbedder = { embed: async (t) => vec(t) };
  const retriever = new PgvectorSemanticRetriever(pool, embedder);

  const C = `${prefix}/long`;
  // [chunk_id, repo, path, language, stars, pushed_at, windows (each embedded with its fixture vector)]
  const ROWS = [
    [`${prefix}-1`, A, "retry.py", "py", 900, "2026-12-01T00:00:00Z", ["def retry_with_backoff(fn, retries=3):"]],
    [`${prefix}-2`, A, "limits.ts", "ts", 5, null, ["RateLimiter"]],
    [`${prefix}-3`, A, "client.py", "py", 0, null, ["parse json response and handle errors"]],
    [`${prefix}-4`, B, "adapter.py", "py", 0, null, ["session.mount('https://', HTTPAdapter(max_retries=3))"]],
    // a long chunk whose relevant part is its SECOND window: a single vector of the start would miss it
    [`${prefix}-5`, C, "long.py", "py", 0, null, ["parse json response and handle errors", "def retry_with_backoff(fn, retries=3):"]],
  ] as const;
  const WINDOWS = new Map<string, readonly string[]>(ROWS.map((r) => [r[0], r[6]]));
  const cosine = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0);

  beforeAll(async () => {
    await pool.query(readFileSync(join(__dirname, "fixtures", "code_chunks.schema.sql"), "utf8"));
    for (const [id, repo, path, language, stars, pushedAt, windows] of ROWS) {
      await pool.query(
        `INSERT INTO code_chunks (chunk_id, repo, path, language, start_line, end_line, content, stars, pushed_at)
         VALUES ($1, $2, $3, $4, 1, 3, $5, $6, $7)`,
        [id, repo, path, language, windows.join("\n"), stars, pushedAt],
      );
      for (const [n, text] of windows.entries()) {
        await pool.query("INSERT INTO chunk_windows (chunk_id, window_no, embedding) VALUES ($1, $2, $3::vector)", [
          id,
          n,
          vectorLiteral(vec(text)),
        ]);
      }
    }
  });

  afterAll(async () => {
    await pool.query("DELETE FROM code_chunks WHERE repo LIKE $1", [`${prefix}/%`]);
    await pool.end();
  });

  it.each([
    ["how to retry an http request with exponential backoff", "retry.py"],
    ["rate limiter", "limits.ts"],
  ])("finds the semantic neighbour of %j -> %s", async (q, path) => {
    const hits = await retriever.search(q, { repo: A }, 3);
    expect(hits[0].path).toBe(path);
  });

  it("returns similarities in descending order that equal the true cosine", async () => {
    const q = "how to retry an http request with exponential backoff";
    const hits = await retriever.search(q, { repo: A }, 3);
    expect(hits).toHaveLength(3);
    const sims = hits.map((h) => h.similarity);
    expect([...sims].sort((x, y) => y - x)).toEqual(sims);
    for (const h of hits) {
      const [only] = WINDOWS.get(h.chunkId)!;
      expect(h.similarity).toBeCloseTo(cosine(vec(only), vec(q)), 4);
    }
  });

  it("scores a long chunk by its best window, not its first", async () => {
    const q = "how to retry an http request with exponential backoff";
    const [hit] = await retriever.search(q, { repo: C }, 1);
    const [first, second] = WINDOWS.get(hit.chunkId)!.map((w) => cosine(vec(w), vec(q)));
    expect(second).toBeGreaterThan(first);
    expect(hit.similarity).toBeCloseTo(second, 4);
  });

  it("maps ranking metadata, degrading unknowns to 0 / null", async () => {
    const hits = await retriever.search("def retry_with_backoff(fn, retries=3):", { repo: A }, 3);
    expect(hits[0]).toMatchObject({ chunkId: `${prefix}-1`, stars: 900, startLine: 1, endLine: 3, language: "py" });
    expect(hits[0].pushedAt).toBe("2026-12-01T00:00:00.000Z");
    expect(hits.find((h) => h.path === "limits.ts")).toMatchObject({ stars: 5, pushedAt: null });
  });

  it("filters by language and repo, and respects limit", async () => {
    const ts = await retriever.search("rate limiter", { repo: A, language: "ts" }, 10);
    expect(ts.map((h) => h.path)).toEqual(["limits.ts"]);
    const other = await retriever.search("rate limiter", { repo: B }, 10);
    expect(other.map((h) => h.path)).toEqual(["adapter.py"]);
    expect(await retriever.search("rate limiter", { repo: A }, 1)).toHaveLength(1);
    expect(await retriever.search("rate limiter", { repo: `${prefix}/none` }, 5)).toEqual([]);
  });
});
