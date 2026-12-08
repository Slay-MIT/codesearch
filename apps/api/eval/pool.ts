import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Candidate, LexicalHit, SemanticHit } from "../src/retrieval/types";
import { ResolvedTarget } from "./metrics";

/**
 * A frozen copy of what both retrievers returned for every query, so fusion can be
 * scored offline: same input every time, no stores, no model, milliseconds per variant.
 * Written by `capture.ts`. Chunk text is left out (fusion never reads it).
 */
export interface Pool {
  /** Also the `now` used for recency, so scores do not drift as time passes. */
  capturedAt: string;
  /** Hits requested from each retriever. Production uses fewer; a prefix gives the same result. */
  depth: number;
  corpusChunks: number;
  repos: Array<{ repo: string; stars: number; pushedAt: string | null }>;
  /** [chunkId, index into repos, path, startLine, endLine] */
  chunks: Array<[string, number, string, number, number]>;
  queries: PoolQuery[];
}

export interface PoolQuery {
  query: string;
  /** Empty for the no-answer queries. */
  targets: ResolvedTarget[];
  /** [index into chunks, raw score], best first. */
  lexical: Array<[number, number]>;
  semantic: Array<[number, number]>;
}

/** Not "pool.json": `./pool` would then resolve to the data instead of this module. */
export const POOL_PATH = join(__dirname, "candidates.json");

export function loadPool(path = POOL_PATH): Pool {
  return JSON.parse(readFileSync(path, "utf8")) as Pool;
}

function candidate(pool: Pool, index: number): Candidate {
  const [chunkId, repoIndex, path, startLine, endLine] = pool.chunks[index];
  return {
    chunkId,
    ...pool.repos[repoIndex],
    path,
    startLine,
    endLine,
    language: path.slice(path.lastIndexOf(".") + 1),
    content: "",
  };
}

/** The hits as the retrievers would have returned them with `limit = depth`. */
export function hits(pool: Pool, q: PoolQuery, depth: number): { lexical: LexicalHit[]; semantic: SemanticHit[] } {
  if (depth > pool.depth) throw new RangeError(`pool holds ${pool.depth} hits per retriever, asked for ${depth}`);
  return {
    lexical: q.lexical.slice(0, depth).map(([i, bm25]) => ({ ...candidate(pool, i), bm25 })),
    semantic: q.semantic.slice(0, depth).map(([i, similarity]) => ({ ...candidate(pool, i), similarity })),
  };
}
