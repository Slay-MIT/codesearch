import { EMBEDDING_DIM } from "./transformers-query-embedder";
import {
  MAX_LIMIT,
  QueryEmbedder,
  SearchFilters,
  SemanticHit,
  SemanticRetriever,
  SemanticSearchError,
} from "./types";

/** Tables written by the ingestion worker (`vector_store.SCHEMA_SQL`). */
export const CHUNKS_TABLE = "code_chunks";
/** One vector per window of a chunk that the model reads whole (worker: `src/windows.py`). */
export const WINDOWS_TABLE = "chunk_windows";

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
 * Nearest chunks by cosine similarity, a chunk scoring as its BEST window ("MaxP").
 * The model reads ~256 word-pieces and most chunks are longer, so one vector per chunk
 * described only its first half. Pure, so it's unit-tested without a database.
 *
 * - Every input is a bind parameter, never string-concatenated: filter values
 *   come from users.
 * - Both stored and query vectors are unit-length, so `1 - distance` is the
 *   cosine similarity.
 * - Filters are in WHERE, and the chunks table is joined only when there are filters.
 *   With no ANN index (today: exact scan of every window) that's exact. An HNSW index
 *   cannot serve a GROUP BY: when one is added, take the nearest N windows first
 *   (`ORDER BY embedding <=> $1 LIMIT n`), then group, and mind that pgvector filters
 *   after the index scan (`hnsw.ef_search` / iterative scans).
 * - Ties are broken by chunk id, so equal scores never reorder between runs.
 */
export function buildSemanticQuery(vector: number[], filters: SearchFilters, limit: number): SqlQuery {
  const values: unknown[] = [vectorLiteral(vector)];
  const where: string[] = [];
  if (filters.language) {
    values.push(filters.language);
    where.push(`f.language = $${values.length}`);
  }
  if (filters.repo) {
    values.push(filters.repo);
    where.push(`f.repo = $${values.length}`);
  }
  values.push(limit);

  const text = [
    "SELECT c.chunk_id, c.repo, c.path, c.language, c.start_line, c.end_line, c.content, c.stars, c.pushed_at,",
    "       best.similarity",
    "FROM (",
    "  SELECT w.chunk_id, MAX(1 - (w.embedding <=> $1::vector)) AS similarity",
    `  FROM ${WINDOWS_TABLE} w`,
    where.length ? `  JOIN ${CHUNKS_TABLE} f ON f.chunk_id = w.chunk_id` : "",
    where.length ? `  WHERE ${where.join(" AND ")}` : "",
    "  GROUP BY w.chunk_id",
    "  ORDER BY similarity DESC, w.chunk_id",
    `  LIMIT $${values.length}`,
    ") best",
    `JOIN ${CHUNKS_TABLE} c ON c.chunk_id = best.chunk_id`,
    "ORDER BY best.similarity DESC, c.chunk_id",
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
