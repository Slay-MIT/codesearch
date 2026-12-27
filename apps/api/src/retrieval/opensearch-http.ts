import { errorReason } from "../common/error-reason";
import { RetrievalError } from "./types";

const REQUEST_TIMEOUT_MS = 5000;

/**
 * `OPENSEARCH_HOST` split into an address and its login.
 *
 * Hosted OpenSearch gives you one URL with the login inside it
 * (`https://user:password@host:port`). `fetch` refuses such URLs, and the address
 * appears in error messages and logs, so the login moves into an Authorization
 * header here, once. Everything that talks to OpenSearch goes through this.
 */
export interface OpenSearchEndpoint {
  /** No login and no trailing slash: safe to log. */
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
}

export function openSearchEndpoint(host: string): OpenSearchEndpoint {
  const url = new URL(host);
  const headers: Record<string, string> = {};
  if (url.username || url.password) {
    // A URL carries its login percent-encoded; the header needs the real characters.
    const login = `${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`;
    headers.authorization = `Basic ${Buffer.from(login).toString("base64")}`;
    url.username = "";
    url.password = "";
  }
  return { url: url.href.replace(/\/$/, ""), headers };
}

/**
 * Runs one `_search` and returns the parsed body. Whatever stops a complete answer
 * from arriving (refused connection, error status, timeout) rejects with `Failure`,
 * so callers see "OpenSearch is down" and not a bug.
 *
 * Reading the body belongs inside the `try`: the timeout keeps running after the
 * headers arrive, so a slow answer is aborted in the middle of `res.json()`.
 */
export async function postSearch<T>(
  endpoint: OpenSearchEndpoint,
  index: string,
  body: object,
  fetchFn: typeof fetch,
  Failure: new (message: string) => RetrievalError,
): Promise<T> {
  let failure: string;
  try {
    const res = await fetchFn(`${endpoint.url}/${encodeURIComponent(index)}/_search`, {
      method: "POST",
      headers: { ...endpoint.headers, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (res.ok) return (await res.json()) as T;
    const detail = (await res.text().catch(() => "")).slice(0, 200);
    failure = `OpenSearch returned ${res.status}: ${detail}`;
  } catch (err) {
    failure = `OpenSearch unreachable at ${endpoint.url}: ${errorReason(err)}`;
  }
  throw new Failure(failure);
}
