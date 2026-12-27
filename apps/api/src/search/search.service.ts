import { Inject, Injectable, Logger } from "@nestjs/common";
import { fuse, RankedResult } from "../ranking/fusion";
import {
  LEXICAL_RETRIEVER,
  type LexicalRetriever,
  MAX_LIMIT,
  RetrievalError,
  SEMANTIC_RETRIEVER,
  SearchFilters,
  type SemanticRetriever,
} from "../retrieval/types";

/** Minimum candidates fetched from EACH retriever before fusion cuts to `limit`. */
export const MIN_CANDIDATES = 50;

export type RetrieverName = "lexical" | "semantic";

export interface SearchResponse {
  query: string;
  count: number;
  /** Retrievers that failed. Non-empty means results come from the other side only. */
  degraded: RetrieverName[];
  results: RankedResult[];
}

/**
 * Orchestrates one search: both retrievers in parallel -> fuse -> top `limit`.
 * Kept out of the controller so it can be unit-tested with fake retrievers.
 */
@Injectable()
export class SearchService {
  private readonly logger = new Logger(SearchService.name);

  constructor(
    @Inject(LEXICAL_RETRIEVER) private readonly lexical: LexicalRetriever,
    @Inject(SEMANTIC_RETRIEVER) private readonly semantic: SemanticRetriever,
  ) {}

  /** `now` is a parameter (not `new Date()` inside) so recency is testable. */
  async search(
    query: string,
    filters: SearchFilters,
    limit: number,
    now: Date = new Date(),
  ): Promise<SearchResponse> {
    // Fusion can only re-rank what it's given: fetch a wider pool than `limit`
    // so a chunk ranked 12th by both retrievers can still win at limit=10.
    const candidates = Math.min(Math.max(limit, MIN_CANDIDATES), MAX_LIMIT);

    // allSettled (not all): one retriever failing must not discard the other's results.
    const [lex, sem] = await Promise.allSettled([
      this.lexical.search(query, filters, candidates),
      this.semantic.search(query, filters, candidates),
    ]);

    const degraded: RetrieverName[] = [];
    const failures: string[] = [];
    const settle = <T>(r: PromiseSettledResult<T[]>, name: RetrieverName): T[] => {
      if (r.status === "fulfilled") return r.value;
      // A store/model outage is expected and survivable; anything else is a bug: surface it (500).
      if (!(r.reason instanceof RetrievalError)) throw r.reason;
      degraded.push(name);
      failures.push(`${name}: ${r.reason.message}`);
      return [];
    };
    const lexicalHits = settle(lex, "lexical");
    const semanticHits = settle(sem, "semantic");

    if (degraded.length === 2) {
      throw new RetrievalError(`all retrievers failed (${failures.join("; ")})`);
    }
    // The caller only learns that a side is missing; the reason is for whoever runs the api.
    if (failures.length > 0) this.logger.warn(`partial results, ${failures.join("; ")}`);

    const results = fuse(lexicalHits, semanticHits, { limit, now });
    return { query, count: results.length, degraded, results };
  }
}
