import Form from "next/form";
import { type Facets, facetLabel } from "../lib/facets";
import type { Filters } from "../lib/filters";

const CONTROL =
  "rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm shadow-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/30 dark:border-zinc-700 dark:bg-zinc-900";

/**
 * A plain GET form: submitting navigates to `/?q=...&language=...&repo=...`, so every search has
 * a shareable URL and the back button works. `next/form` does that navigation on the client (no
 * full reload) and falls back to a normal form submit without JS.
 *
 * `facets` is null when the api could not list them: the filters are then hidden, and a filter
 * already in the URL is kept as a hidden field so searching again does not silently drop it.
 */
export function SearchForm({
  defaultValue,
  facets,
  filters,
}: {
  defaultValue: string;
  facets: Facets | null;
  filters: Filters;
}) {
  return (
    <Form action="/" role="search" className="space-y-3">
      <div className="flex gap-2">
        <input
          name="q"
          type="search"
          defaultValue={defaultValue}
          maxLength={200} // the api rejects longer queries
          placeholder="Search code, e.g. retry with backoff"
          aria-label="Search query"
          autoFocus
          className={`min-w-0 flex-1 px-4 py-2.5 text-base ${CONTROL}`}
        />
        <button
          type="submit"
          className="rounded-lg bg-indigo-600 px-5 py-2.5 font-medium text-white shadow-sm hover:bg-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
        >
          Search
        </button>
      </div>

      {facets ? (
        <div className="flex flex-wrap gap-2">
          <select name="language" aria-label="Language" defaultValue={filters.language ?? ""} className={CONTROL}>
            <option value="">All languages</option>
            {/* A language in the URL that the index no longer has still shows, so the form matches the results. */}
            {filters.language && !facets.languages.some((f) => f.value === filters.language) && (
              <option value={filters.language}>{filters.language}</option>
            )}
            {facets.languages.map((f) => (
              <option key={f.value} value={f.value}>
                {facetLabel(f)}
              </option>
            ))}
          </select>

          {/* An input + datalist rather than a <select>: with hundreds of repos you can type to narrow. */}
          <input
            name="repo"
            list="repo-options"
            defaultValue={filters.repo ?? ""}
            placeholder="All repos (owner/name)"
            aria-label="Repository"
            maxLength={100}
            autoComplete="off"
            className={`w-64 ${CONTROL}`}
          />
          <datalist id="repo-options">
            {facets.repos.map((f) => (
              <option key={f.value} value={f.value} label={facetLabel(f)} />
            ))}
          </datalist>
        </div>
      ) : (
        <>
          {filters.language && <input type="hidden" name="language" value={filters.language} />}
          {filters.repo && <input type="hidden" name="repo" value={filters.repo} />}
        </>
      )}
    </Form>
  );
}
