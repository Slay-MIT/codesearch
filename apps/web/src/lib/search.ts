/**
 * Types and client for the api's `GET /search`. The response is parsed, not just
 * cast: it crosses a network boundary, and a shape mismatch (api and web deployed
 * out of step) should become a clear error, not a crash deep inside a component.
 */
import { API_TIMEOUT_MS } from "./config";
import type { Filters } from "./filters";

export type Signal = "lexical" | "semantic" | "popularity" | "recency";
export type SignalMap = Record<Signal, number>;
export type RetrieverName = "lexical" | "semantic";

export interface ScoreBreakdown {
  /** Each signal normalised to [0, 1]. */
  signals: SignalMap;
  /** weight x signal; these sum to the result's `score`. */
  contributions: SignalMap;
  /** Raw retriever scores; null = that retriever didn't return this chunk. */
  raw: { bm25: number | null; similarity: number | null };
  matchedBy: RetrieverName[];
}

export interface SearchResult {
  chunkId: string;
  repo: string;
  path: string;
  startLine: number;
  endLine: number;
  language: string;
  content: string;
  stars: number;
  pushedAt: string | null;
  score: number;
  breakdown: ScoreBreakdown;
}

export interface SearchResponse {
  query: string;
  count: number;
  /** Retrievers that were down; non-empty means results come from the other side only. */
  degraded: RetrieverName[];
  results: SearchResult[];
}

/**
 * `bad_request`: the query was rejected (400). `not_ready`: no answer from the api itself, which may only be
 * starting. `unavailable`: the api answered that both its stores are down.
 */
export type SearchErrorKind = "bad_request" | "not_ready" | "unavailable" | "unexpected";

export class SearchError extends Error {
  constructor(
    readonly kind: SearchErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "SearchError";
  }
}

const SIGNALS: readonly Signal[] = ["lexical", "semantic", "popularity", "recency"];
const RETRIEVERS: readonly RetrieverName[] = ["lexical", "semantic"];

type Obj = Record<string, unknown>;

function bad(what: string): never {
  throw new SearchError("unexpected", `unexpected response from the search api: ${what}`);
}
function obj(v: unknown, what: string): Obj {
  if (typeof v !== "object" || v === null || Array.isArray(v)) bad(`${what} is not an object`);
  return v as Obj;
}
function str(o: Obj, key: string): string {
  if (typeof o[key] !== "string") bad(`${key} is not a string`);
  return o[key] as string;
}
function num(o: Obj, key: string): number {
  const v = o[key];
  if (typeof v !== "number" || !Number.isFinite(v)) bad(`${key} is not a number`);
  return v as number;
}
function nullableNum(o: Obj, key: string): number | null {
  return o[key] === null ? null : num(o, key);
}
function names(v: unknown, what: string): RetrieverName[] {
  if (!Array.isArray(v) || !v.every((x) => RETRIEVERS.includes(x as RetrieverName))) {
    bad(`${what} is not a list of retriever names`);
  }
  return v as RetrieverName[];
}
function signalMap(v: unknown, what: string): SignalMap {
  const o = obj(v, what);
  return Object.fromEntries(SIGNALS.map((s) => [s, num(o, s)])) as SignalMap;
}

function parseResult(v: unknown): SearchResult {
  const o = obj(v, "result");
  const b = obj(o.breakdown, "breakdown");
  const raw = obj(b.raw, "breakdown.raw");
  return {
    chunkId: str(o, "chunkId"),
    repo: str(o, "repo"),
    path: str(o, "path"),
    startLine: num(o, "startLine"),
    endLine: num(o, "endLine"),
    language: str(o, "language"),
    content: str(o, "content"),
    stars: num(o, "stars"),
    pushedAt: o.pushedAt === null ? null : str(o, "pushedAt"),
    score: num(o, "score"),
    breakdown: {
      signals: signalMap(b.signals, "breakdown.signals"),
      contributions: signalMap(b.contributions, "breakdown.contributions"),
      raw: { bm25: nullableNum(raw, "bm25"), similarity: nullableNum(raw, "similarity") },
      matchedBy: names(b.matchedBy, "breakdown.matchedBy"),
    },
  };
}

export function parseSearchResponse(body: unknown): SearchResponse {
  const o = obj(body, "response");
  if (!Array.isArray(o.results)) bad("results is not a list");
  return {
    query: str(o, "query"),
    count: num(o, "count"),
    degraded: names(o.degraded, "degraded"),
    results: (o.results as unknown[]).map(parseResult),
  };
}

/**
 * Keyword search ran, yet none of the results on this page is one of its matches: they are here for
 * their meaning, which semantic search offers for any query, however odd.
 *
 * It says nothing beyond the page. A keyword match can rank just below it (ten strong meaning
 * results push it to 11th place), so the UI must not say that none exists.
 *
 * The results are not hidden below some similarity, because no cut-off separates unrelated results
 * from the right answer to a misspelled name (measured in docs/ranking-evaluation.md).
 */
export function isMeaningOnly({ degraded, results }: SearchResponse): boolean {
  return (
    results.length > 0 &&
    !degraded.includes("lexical") &&
    results.every((r) => !r.breakdown.matchedBy.includes("lexical"))
  );
}

/** Nest errors look like `{ statusCode, message: string | string[], error }`. */
function errorMessage(status: number, body: unknown): string {
  const message = (body as { message?: unknown } | null)?.message;
  if (Array.isArray(message)) return message.join("; ");
  return typeof message === "string" ? message : `HTTP ${status}`;
}

export interface SearchOptions {
  baseUrl: string;
  limit?: number;
  /** Exact-match narrowing, applied by the api before scoring. */
  filters?: Filters;
  /** Injectable so tests never touch the network. */
  fetchFn?: typeof fetch;
}

export async function fetchSearch(query: string, opts: SearchOptions): Promise<SearchResponse> {
  const { baseUrl, limit = 10, filters = {}, fetchFn = fetch } = opts;
  const url = new URL("/search", baseUrl);
  url.searchParams.set("q", query);
  url.searchParams.set("limit", String(limit));
  if (filters.language) url.searchParams.set("language", filters.language);
  if (filters.repo) url.searchParams.set("repo", filters.repo);

  let res: Response;
  try {
    // no-store: ranking results depend on live data, so Next must not cache them.
    res = await fetchFn(url, { cache: "no-store", signal: AbortSignal.timeout(API_TIMEOUT_MS) });
  } catch {
    throw new SearchError("not_ready", "Could not reach the search API.");
  }

  // The api answers in JSON, errors included. Anything else comes from something in front of it, such as a host
  // that is still starting it, whatever the status says. (`/search` itself never sends a 429, 503 or 504.)
  const notReady = () => new SearchError("not_ready", "The search API is not ready.");
  if ([429, 503, 504].includes(res.status)) throw notReady();
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw notReady();
  }

  if (res.status === 400) throw new SearchError("bad_request", errorMessage(res.status, body));
  if (res.status === 502) {
    throw new SearchError("unavailable", "The search backend is down (OpenSearch and Postgres are both unreachable).");
  }
  if (!res.ok) throw new SearchError("unexpected", `Search failed: ${errorMessage(res.status, body)}`);
  return parseSearchResponse(body);
}
