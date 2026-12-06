import { BadGatewayException, Controller, Get, Inject, Query } from "@nestjs/common";
import {
  LEXICAL_RETRIEVER,
  LexicalHit,
  LexicalRetriever,
  LexicalSearchError,
} from "../retrieval/types";
import { parseSearchParams } from "./search-params";

/**
 * DEBUG endpoint: raw BM25 results, no fusion. Useful for inspecting what the
 * lexical side alone returns while tuning ranking. The real `GET /search`
 * (lexical + semantic + fusion + score breakdown) replaces it for the UI.
 */
@Controller("search")
export class SearchController {
  constructor(@Inject(LEXICAL_RETRIEVER) private readonly lexical: LexicalRetriever) {}

  @Get("lexical")
  async lexicalSearch(
    @Query() query: Record<string, unknown>,
  ): Promise<{ query: string; count: number; results: LexicalHit[] }> {
    const { q, filters, limit } = parseSearchParams(query);
    try {
      const results = await this.lexical.search(q, filters, limit);
      return { query: q, count: results.length, results };
    } catch (err) {
      if (err instanceof LexicalSearchError) throw new BadGatewayException(err.message);
      throw err;
    }
  }
}
