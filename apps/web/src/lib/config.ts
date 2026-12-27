/**
 * How long a page waits for the api. The filters wait as long as the search: a host may hold both requests
 * while it starts the api, and a shorter limit left the filters out of a page whose results had arrived.
 */
export const API_TIMEOUT_MS = 15_000;

/**
 * Where the api lives. Server-side only (not NEXT_PUBLIC_*): pages fetch it
 * during rendering, so the browser never needs to know or reach it.
 * Default matches `pnpm --filter api dev` (port 3001).
 */
export function apiBaseUrl(env: Record<string, string | undefined> = process.env): string {
  const value = env.API_URL?.trim() || "http://localhost:3001";
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("not http(s)");
  } catch {
    throw new Error(`API_URL must be an http(s) URL, got "${value}"`);
  }
  return value;
}
