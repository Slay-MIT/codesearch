import { BadGatewayException, Controller, Get, Inject, Logger, Query } from "@nestjs/common";
import {
  FACET_SOURCE,
  Facets,
  type FacetSource,
  LEXICAL_RETRIEVER,
  LexicalHit,
  type LexicalRetriever,
  RetrievalError,
  SEMANTIC_RETRIEVER,
  SemanticHit,
  type SemanticRetriever,
} from "../retrieval/types";
import { parseSearchParams } from "./search-params";
import { SearchResponse, SearchService } from "./search.service";

const logger = new Logger("Search");

/**
 * A store or the model failed: upstream (502). Anything else is a bug (500).
 * The cause goes to the log and not to the caller: driver errors name hosts,
 * users and indexes, which a public response must not reveal.
 */
async function mapUpstreamErrors<T>(what: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (!(err instanceof RetrievalError)) throw err;
    logger.error(`${what} failed: ${err.message}`);
    throw new BadGatewayException(`${what} is unavailable`);
  }
}

/**
 * `GET /search` is the real endpoint: lexical + semantic + fusion + per-result
 * score breakdown. `/search/lexical` and `/search/semantic` are DEBUG endpoints
 * that expose each retriever's raw results, for inspecting one side while
 * tuning ranking.
 */
@Controller("search")
export class SearchController {
  constructor(
    private readonly search: SearchService,
    @Inject(LEXICAL_RETRIEVER) private readonly lexical: LexicalRetriever,
    @Inject(SEMANTIC_RETRIEVER) private readonly semantic: SemanticRetriever,
    @Inject(FACET_SOURCE) private readonly facetSource: FacetSource,
  ) {}

  @Get()
  fusedSearch(@Query() query: Record<string, unknown>): Promise<SearchResponse> {
    const { q, filters, limit } = parseSearchParams(query);
    return mapUpstreamErrors("search", () => this.search.search(q, filters, limit));
  }

  /** The filter values that exist in the index (for the UI's language/repo dropdowns). */
  @Get("facets")
  facets(): Promise<Facets> {
    return mapUpstreamErrors("filter list", () => this.facetSource.facets());
  }

  @Get("lexical")
  lexicalSearch(
    @Query() query: Record<string, unknown>,
  ): Promise<{ query: string; count: number; results: LexicalHit[] }> {
    const { q, filters, limit } = parseSearchParams(query);
    return mapUpstreamErrors("keyword search", async () => {
      const results = await this.lexical.search(q, filters, limit);
      return { query: q, count: results.length, results };
    });
  }

  @Get("semantic")
  semanticSearch(
    @Query() query: Record<string, unknown>,
  ): Promise<{ query: string; count: number; results: SemanticHit[] }> {
    const { q, filters, limit } = parseSearchParams(query);
    return mapUpstreamErrors("semantic search", async () => {
      const results = await this.semantic.search(q, filters, limit);
      return { query: q, count: results.length, results };
    });
  }
}
