import { LexicalHit, LexicalRetriever, LexicalSearchError, MAX_LIMIT, SearchFilters } from "./types";

export { MAX_LIMIT }; // kept so existing importers don't break
const REQUEST_TIMEOUT_MS = 5000;

/**
 * The OpenSearch request body for a lexical query. Pure, so it's unit-tested
 * without a server.
 *
 * - `match` on `content` is analysed with the field's *search_analyzer* (set in
 *   the index mapping by the ingestion worker), so "rate limiter" finds
 *   `RateLimiter` and `retry_with_backoff` — we must NOT re-analyse here.
 * - `defines` (names the chunk defines, extracted at index time) is a `should`:
 *   optional, it only adds score. Without it, a file calling `discriminatedUnion(`
 *   thirty times outranks the one chunk that defines it. It matches whole names only,
 *   so it is silent for prose queries, and on an index built before the field
 *   existed it matches nothing rather than failing.
 * - Filters go in `bool.filter`: exact-match, cached, and (unlike `must`) they
 *   don't contribute to the BM25 score.
 */
export function buildLexicalQuery(query: string, filters: SearchFilters, limit: number) {
  const filter: object[] = [];
  if (filters.language) filter.push({ term: { language: filters.language } });
  if (filters.repo) filter.push({ term: { repo: filters.repo } });

  return {
    size: limit,
    track_total_hits: false,
    _source: [
      "repo", "path", "language", "start_line", "end_line", "content", "stars", "pushed_at",
    ],
    query: {
      bool: {
        must: [{ match: { content: { query } } }],
        should: [{ match: { defines: { query, operator: "and" } } }],
        filter,
      },
    },
  };
}

interface OpenSearchResponse {
  hits: {
    hits: Array<{
      _id: string;
      _score: number;
      _source: {
        repo: string;
        path: string;
        language?: string;
        start_line: number;
        end_line: number;
        content: string;
        stars?: number;
        pushed_at?: string | null;
      };
    }>;
  };
}

export function mapHits(body: OpenSearchResponse): LexicalHit[] {
  return body.hits.hits.map((h) => ({
    chunkId: h._id,
    bm25: h._score,
    repo: h._source.repo,
    path: h._source.path,
    language: h._source.language ?? "",
    startLine: h._source.start_line,
    endLine: h._source.end_line,
    content: h._source.content,
    stars: h._source.stars ?? 0, // chunks ingested before metadata existed
    pushedAt: h._source.pushed_at ?? null,
  }));
}

export class OpenSearchLexicalRetriever implements LexicalRetriever {
  constructor(
    private readonly host: string,
    private readonly index: string,
    /** Injectable so tests never touch the network. */
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async search(query: string, filters: SearchFilters, limit: number): Promise<LexicalHit[]> {
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
      throw new RangeError(`limit must be an integer in 1-${MAX_LIMIT}, got ${limit}`);
    }
    const trimmed = query.trim();
    if (!trimmed) return []; // nothing to match; skip the round trip

    const url = `${this.host.replace(/\/$/, "")}/${encodeURIComponent(this.index)}/_search`;
    let res: Response;
    try {
      res = await this.fetchFn(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(buildLexicalQuery(trimmed, filters, limit)),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      throw new LexicalSearchError(`OpenSearch unreachable at ${this.host}: ${String(err)}`);
    }
    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 200);
      throw new LexicalSearchError(`OpenSearch returned ${res.status}: ${detail}`);
    }
    return mapHits((await res.json()) as OpenSearchResponse);
  }
}
