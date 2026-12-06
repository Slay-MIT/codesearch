/** Narrowing filters, applied *before* scoring (so they never affect relevance). */
export interface SearchFilters {
  language?: string;
  repo?: string;
}

/** One indexed chunk of a file, plus the repo-level ranking signals. */
export interface Candidate {
  chunkId: string;
  repo: string;
  path: string;
  startLine: number;
  endLine: number;
  language: string;
  content: string;
  stars: number;
  /** ISO 8601 UTC, or null if the repo's push time was unknown at ingestion. */
  pushedAt: string | null;
}

/** `bm25` is the raw OpenSearch score: unbounded, only comparable within one query. */
export interface LexicalHit extends Candidate {
  bm25: number;
}

/** Port: the rest of the app depends on this, not on OpenSearch. */
export interface LexicalRetriever {
  search(query: string, filters: SearchFilters, limit: number): Promise<LexicalHit[]>;
}

export const LEXICAL_RETRIEVER = Symbol("LEXICAL_RETRIEVER");

export class LexicalSearchError extends Error {}
