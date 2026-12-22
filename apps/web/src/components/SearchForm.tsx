import Form from "next/form";
import { Suspense } from "react";
import { type Facets, facetLabel } from "../lib/facets";
import { type Filters, describeFilters } from "../lib/filters";

const CONTROL =
  "rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm shadow-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/30 dark:border-zinc-700 dark:bg-zinc-900";

/**
 * A plain GET form: submitting navigates to `/?q=...&language=...&repo=...`, so every search has
 * a shareable URL and the back button works. `next/form` does that navigation on the client (no
 * full reload) and falls back to a normal form submit without JS.
 *
 * `facets` is a promise: the search box renders at once and the filter row streams in when the
 * facets arrive. Until then, or if the api could not list them (null), a filter already in the
 * URL is kept as a hidden field, so searching again does not silently drop it.
 */
export function SearchForm({
  defaultValue,
  facets,
  filters,
}: {
  defaultValue: string;
  facets: Promise<Facets | null>;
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

      <Suspense fallback={<KeptFilters filters={filters} />}>
        <FilterControls facets={facets} filters={filters} />
      </Suspense>
    </Form>
  );
}

/** Hidden copies of the active filters: used while the facets load, and if they never arrive. */
function KeptFilters({ filters, unavailable = false }: { filters: Filters; unavailable?: boolean }) {
  const active = describeFilters(filters);
  return (
    <>
      {filters.language && <input type="hidden" name="language" value={filters.language} />}
      {filters.repo && <input type="hidden" name="repo" value={filters.repo} />}
      {unavailable && (
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          Filters are unavailable right now{active.length > 0 ? `; still applying ${active.join(", ")}` : ""}.
        </p>
      )}
    </>
  );
}

async function FilterControls({ facets: pending, filters }: { facets: Promise<Facets | null>; filters: Filters }) {
  const facets = await pending;
  if (!facets) return <KeptFilters filters={filters} unavailable />;

  return (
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
        className={`w-full sm:w-64 ${CONTROL}`}
      />
      <datalist id="repo-options">
        {facets.repos.map((f) => (
          <option key={f.value} value={f.value} label={facetLabel(f)} />
        ))}
      </datalist>
    </div>
  );
}
