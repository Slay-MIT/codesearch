/**
 * The search page's filters live in the URL (`/?q=retry&language=py&repo=psf/requests`),
 * so a filtered search is a shareable link and Back works. This module is the one place that
 * turns raw query-string values into the filters the api accepts.
 */

export interface Filters {
  language?: string;
  repo?: string;
}

/** What Next's `searchParams` gives for one key: absent, one value, or a repeated key. */
type Param = string | string[] | undefined;

function first(value: Param): string | undefined {
  const v = (Array.isArray(value) ? value[0] : value)?.trim();
  return v ? v : undefined; // "" (an unselected dropdown) means no filter
}

export function readFilters(params: { language?: Param; repo?: Param }): Filters {
  const filters: Filters = {};
  const language = first(params.language);
  const repo = first(params.repo);
  if (language) filters.language = language;
  if (repo) filters.repo = repo;
  return filters;
}

/** Stable key for "this exact search", so React Suspense shows the skeleton again when any part changes. */
export function searchKey(q: string, filters: Filters): string {
  return JSON.stringify([q, filters.language ?? "", filters.repo ?? ""]);
}

/** `["language ts", "repo psf/requests"]`, for the results line. Empty when unfiltered. */
export function describeFilters(filters: Filters): string[] {
  const parts: string[] = [];
  if (filters.language) parts.push(`language ${filters.language}`);
  if (filters.repo) parts.push(`repo ${filters.repo}`);
  return parts;
}
