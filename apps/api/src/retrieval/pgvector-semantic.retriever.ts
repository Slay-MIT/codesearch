import { EMBEDDING_DIM } from "./transformers-query-embedder";
import {
  MAX_LIMIT,
  QueryEmbedder,
  SearchFilters,
  SemanticHit,
  SemanticRetriever,
  SemanticSearchError,
} from "./types";

/** Table written by the ingestion worker (`vector_store.SCHEMA_SQL`). */
export const CHUNKS_TABLE = "code_chunks";

/** The subset of `pg.Pool` we use; a structural type so tests pass a fake. */
export interface Queryable {
  query(text: string, values: unknown[]): Promise<{ rows: unknown[] }>;
}

export interface SqlQuery {
  text: string;
  values: unknown[];
}

/** pgvector's text input format, e.g. "[0.1,-0.2,...]". */
export function vectorLiteral(vector: number[]): string {
  if (vector.length !== EMBEDDING_DIM) {
    throw new RangeError(`expected ${EMBEDDING_DIM}-dim vector, got ${vector.length}`);
  }
  if (!vector.every(Number.isFinite)) throw new RangeError("vector contains NaN/Infinity");
  return `[${vector.join(",")}]`;
}

/**
 * Nearest chunks by cosine distance (`<=>`). Pure, so it's unit-tested
 * without a database.
 *
 * - Every input is a bind parameter, never string-concatenated: filter values
 *   come from users.
 * - Both stored and query vectors are unit-length, so `1 - distance` is the
 *   cosine similarity.
 * - Filters are in WHERE. With no ANN index (today: exact scan) that's exact.
 *   If an HNSW index is added later, pgvector filters *after* the index scan,
 *   so filtered queries can return fewer than `limit` rows; revisit
 *   (`hnsw.ef_search` / iterative scans) at that point.
 */
export function buildSemanticQuery(vector: number[], filters: SearchFilters, limit: number): SqlQuery {
  const values: unknown[] = [vectorLiteral(vector)];
  const where: string[] = [];
  if (filters.language) {
    values.push(filters.language);
    where.push(`language = $${values.length}`);
  }
  if (filters.repo) {
    values.push(filters.repo);
    where.push(`repo = $${values.length}`);
  }
  values.push(limit);

  const text = [
    "SELECT chunk_id, repo, path, language, start_line, end_line, content, stars, pushed_at,",
    "       1 - (embedding <=> $1::vector) AS similarity",
    `FROM ${CHUNKS_TABLE}`,
    where.length ? `WHERE ${where.join(" AND ")}` : "",
    "ORDER BY embedding <=> $1::vector",
    `LIMIT $${values.length}`,
  ]
    .filter(Boolean)
    .join("\n");
  return { text, values };
}

interface Row {
  chunk_id: string;
  repo: string;
  path: string;
  language: string;
  start_line: number;
  end_line: number;
  content: string;
  stars: number | null;
  pushed_at: Date | null;
  similarity: number;
}

export function mapRows(rows: Row[]): SemanticHit[] {
  return rows.map((r) => ({
    chunkId: r.chunk_id,
    similarity: r.similarity,
    repo: r.repo,
    path: r.path,
    language: r.language,
    startLine: r.start_line,
    endLine: r.end_line,
    content: r.content,
    stars: r.stars ?? 0,
    // pg parses TIMESTAMPTZ into a Date; expose ISO 8601 UTC like the lexical side.
    pushedAt: r.pushed_at ? r.pushed_at.toISOString() : null,
  }));
}

export class PgvectorSemanticRetriever implements SemanticRetriever {
  constructor(
    private readonly db: Queryable,
    private readonly embedder: QueryEmbedder,
  ) {}

  async search(query: string, filters: SearchFilters, limit: number): Promise<SemanticHit[]> {
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
      throw new RangeError(`limit must be an integer in 1-${MAX_LIMIT}, got ${limit}`);
    }
    const trimmed = query.trim();
    if (!trimmed) return []; // don't spend an embedding on nothing

    const vector = await this.embedder.embed(trimmed); // EmbeddingError propagates as-is
    // Outside the try: a malformed vector is our bug (500), not an upstream failure.
    const { text, values } = buildSemanticQuery(vector, filters, limit);
    let rows: unknown[];
    try {
      ({ rows } = await this.db.query(text, values));
    } catch (err) {
      throw new SemanticSearchError(`pgvector query failed: ${String(err)}`);
    }
    return mapRows(rows as Row[]);
  }
}
