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

/** Largest `limit` any retriever accepts (fusion re-ranks the union of both). */
export const MAX_LIMIT = 100;

/** `bm25` is the raw OpenSearch score: unbounded, only comparable within one query. */
export interface LexicalHit extends Candidate {
  bm25: number;
}

/**
 * `similarity` is cosine similarity in [-1, 1] (in practice ~0-1 for this
 * model). Unlike BM25 it is comparable across queries.
 */
export interface SemanticHit extends Candidate {
  similarity: number;
}

/** Port: the rest of the app depends on this, not on OpenSearch. */
export interface LexicalRetriever {
  search(query: string, filters: SearchFilters, limit: number): Promise<LexicalHit[]>;
}

/** Port: nearest chunks by embedding. */
export interface SemanticRetriever {
  search(query: string, filters: SearchFilters, limit: number): Promise<SemanticHit[]>;
}

/** One selectable filter value and how many chunks carry it. */
export interface FacetValue {
  value: string;
  count: number;
}

/** What the UI can filter on: the values actually present in the index, most common first. */
export interface Facets {
  languages: FacetValue[];
  repos: FacetValue[];
}

/** Port: which filter values exist. Keeps the UI's dropdowns in step with the index. */
export interface FacetSource {
  facets(): Promise<Facets>;
}

/** Port: query text -> unit-length vector in the same space the chunks were embedded in. */
export interface QueryEmbedder {
  embed(text: string): Promise<number[]>;
}

export const LEXICAL_RETRIEVER = Symbol("LEXICAL_RETRIEVER");
export const SEMANTIC_RETRIEVER = Symbol("SEMANTIC_RETRIEVER");
export const QUERY_EMBEDDER = Symbol("QUERY_EMBEDDER");
export const FACET_SOURCE = Symbol("FACET_SOURCE");

/** A retrieval dependency (store or model) failed: the API maps this to 502, not 500. */
export class RetrievalError extends Error {}
export class LexicalSearchError extends RetrievalError {}
export class SemanticSearchError extends RetrievalError {}
export class EmbeddingError extends RetrievalError {}
export class FacetsError extends RetrievalError {}
