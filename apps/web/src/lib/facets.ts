/**
 * The values the language/repo dropdowns offer: whatever exists in the index, from the api's
 * `GET /search/facets`. They are fetched, not hard-coded, so the UI follows the corpus as it grows.
 */
import { API_TIMEOUT_MS } from "./config";

export interface FacetValue {
  value: string;
  count: number;
}

export interface Facets {
  languages: FacetValue[];
  repos: FacetValue[];
}

function values(v: unknown): FacetValue[] | null {
  if (!Array.isArray(v)) return null;
  const out: FacetValue[] = [];
  for (const item of v) {
    if (typeof item !== "object" || item === null) return null;
    const { value, count } = item as { value?: unknown; count?: unknown };
    if (typeof value !== "string" || typeof count !== "number" || !Number.isFinite(count)) return null;
    out.push({ value, count });
  }
  return out;
}

/** Returns null (not a throw) for a bad shape: the page then just hides the filters. */
export function parseFacets(body: unknown): Facets | null {
  if (typeof body !== "object" || body === null) return null;
  const languages = values((body as { languages?: unknown }).languages);
  const repos = values((body as { repos?: unknown }).repos);
  return languages && repos ? { languages, repos } : null;
}

export interface FacetOptions {
  baseUrl: string;
  /** Injectable so tests never touch the network. */
  fetchFn?: typeof fetch;
}

/**
 * Filters are a convenience, so any failure (api down, slow, odd response) yields null and the
 * search box still works. Waiting for them delays nothing: the filter row streams in on its own.
 */
export async function fetchFacets(opts: FacetOptions): Promise<Facets | null> {
  const { baseUrl, fetchFn = fetch } = opts;
  try {
    const res = await fetchFn(new URL("/search/facets", baseUrl), {
      cache: "no-store",
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    return parseFacets(await res.json());
  } catch {
    return null;
  }
}

/** `colinhacks/zod (1,403)`: the count tells people which choices have the most to find. */
export function facetLabel(facet: FacetValue): string {
  return `${facet.value} (${facet.count.toLocaleString("en-US")})`;
}
