import { BadGatewayException, Controller, Get, Inject, Query } from "@nestjs/common";
import {
  LEXICAL_RETRIEVER,
  LexicalHit,
  LexicalRetriever,
  RetrievalError,
  SearchFilters,
  SEMANTIC_RETRIEVER,
  SemanticHit,
  SemanticRetriever,
} from "../retrieval/types";
import { parseSearchParams } from "./search-params";

/**
 * DEBUG endpoints: each retriever's raw results, no fusion. Useful for
 * inspecting what each side alone returns while tuning ranking. The real
 * `GET /search` (lexical + semantic + fusion + score breakdown) replaces them
 * for the UI.
 */
@Controller("search")
export class SearchController {
  constructor(
    @Inject(LEXICAL_RETRIEVER) private readonly lexical: LexicalRetriever,
    @Inject(SEMANTIC_RETRIEVER) private readonly semantic: SemanticRetriever,
  ) {}

  @Get("lexical")
  lexicalSearch(
    @Query() query: Record<string, unknown>,
  ): Promise<{ query: string; count: number; results: LexicalHit[] }> {
    return this.run(query, this.lexical);
  }

  @Get("semantic")
  semanticSearch(
    @Query() query: Record<string, unknown>,
  ): Promise<{ query: string; count: number; results: SemanticHit[] }> {
    return this.run(query, this.semantic);
  }

  private async run<H>(
    query: Record<string, unknown>,
    retriever: { search(q: string, f: SearchFilters, l: number): Promise<H[]> },
  ): Promise<{ query: string; count: number; results: H[] }> {
    const { q, filters, limit } = parseSearchParams(query);
    try {
      const results = await retriever.search(q, filters, limit);
      return { query: q, count: results.length, results };
    } catch (err) {
      // A store or the model failed: upstream (502). Anything else is a bug (500).
      if (err instanceof RetrievalError) throw new BadGatewayException(err.message);
      throw err;
    }
  }
}
