import Link from "next/link";
import { Suspense } from "react";
import { DegradedBanner, ErrorNotice, MeaningOnlyNotice, ResultsSkeleton } from "../components/Notices";
import { ResultCard } from "../components/ResultCard";
import { RetryWhileUnavailable } from "../components/RetryWhileUnavailable";
import { SearchForm } from "../components/SearchForm";
import { apiBaseUrl } from "../lib/config";
import { fetchFacets } from "../lib/facets";
import { type Filters, describeFilters, readFilters, searchKey } from "../lib/filters";
import { SearchError, fetchSearch, isMeaningOnly } from "../lib/search";

type Param = string | string[] | undefined;

/** Queries offered on the empty page: one exact name, one question, one mixed. */
const EXAMPLES = ["HTTPAdapter", "show a progress bar while a long task runs", "limit concurrent asynchronous tasks"];

/**
 * The whole search page is a server component: it reads `?q=&language=&repo=`, asks the api for
 * results while rendering, and streams back finished HTML. No client-side data fetching, no CORS,
 * and the api's address never reaches the browser.
 *
 * The facets (filter options) are requested without awaiting them here: the search starts at the
 * same time, and the filter row streams in on its own (see SearchForm), so optional filters
 * never hold back the results.
 */
export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ q?: Param; language?: Param; repo?: Param }>;
}) {
  const params = await searchParams;
  const q = (Array.isArray(params.q) ? params.q[0] : params.q)?.trim() ?? "";
  const filters = readFilters(params);
  const facets = fetchFacets({ baseUrl: apiBaseUrl() });

  return (
    <main className="mx-auto max-w-4xl px-4 py-8 sm:py-10">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight">
          <Link href="/" className="hover:text-indigo-700 dark:hover:text-indigo-300">
            CodeSearch
          </Link>
        </h1>
        <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
          Keyword and semantic search over open-source code, with the ranking explained.
        </p>
      </header>
      {/* key: the inputs are uncontrolled, so without it "clear filters" (or Back) would change the
          URL but leave the old filter typed in the box, and the next search would reuse it. */}
      <SearchForm key={searchKey(q, filters)} defaultValue={q} facets={facets} filters={filters} />

      <div className="mt-8 space-y-4">
        {q ? (
          // The key changes with the query or any filter, so the skeleton shows again.
          <Suspense key={searchKey(q, filters)} fallback={<ResultsSkeleton />}>
            <Results q={q} filters={filters} />
          </Suspense>
        ) : (
          <div className="text-sm text-zinc-600 dark:text-zinc-400">
            <p>
              Search by exact identifier or describe what the code does. Each result shows how keyword
              match, meaning, popularity and recency contributed to its rank.
            </p>
            <p className="mt-3 flex flex-wrap items-center gap-2">
              <span className="text-zinc-500">Try:</span>
              {EXAMPLES.map((example) => (
                <Link
                  key={example}
                  href={{ pathname: "/", query: { q: example } }}
                  className="rounded-full border border-zinc-300 px-3 py-1 text-zinc-700 hover:border-indigo-400 hover:text-indigo-700 dark:border-zinc-700 dark:text-zinc-300 dark:hover:text-indigo-300"
                >
                  {example}
                </Link>
              ))}
            </p>
          </div>
        )}
      </div>
    </main>
  );
}

async function Results({ q, filters }: { q: string; filters: Filters }) {
  let data;
  try {
    data = await fetchSearch(q, { baseUrl: apiBaseUrl(), filters });
  } catch (err) {
    if (!(err instanceof SearchError)) throw err; // a bug: let Next show its error page
    if (err.kind === "not_ready" || err.kind === "unavailable") {
      return <RetryWhileUnavailable starting={err.kind === "not_ready"} message={err.message} />;
    }
    const title = err.kind === "bad_request" ? "That query was rejected" : "Search is unavailable";
    return <ErrorNotice title={title} message={err.message} />;
  }

  const now = new Date();
  const active = describeFilters(filters);
  return (
    <>
      <DegradedBanner degraded={data.degraded} />
      <p className="text-sm text-zinc-500 dark:text-zinc-400" aria-live="polite">
        {data.count === 0 ? "No results" : `${data.count} result${data.count === 1 ? "" : "s"}`} for{" "}
        <span className="font-medium text-zinc-900 dark:text-zinc-100">{data.query}</span>
        {active.length > 0 && (
          <>
            {" "}
            ({active.join(", ")}){" "}
            <Link href={{ pathname: "/", query: { q } }} className="text-indigo-700 hover:underline dark:text-indigo-300">
              clear filters
            </Link>
          </>
        )}
      </p>
      {data.count === 0 && (
        <p className="rounded-lg border border-dashed border-zinc-300 px-4 py-6 text-center text-sm text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
          {active.length > 0
            ? "Nothing matched with these filters. Clear them, or try fewer or different words."
            : "Nothing matched. Try fewer or different words."}
        </p>
      )}
      {isMeaningOnly(data) && <MeaningOnlyNotice filtered={active.length > 0} />}
      {data.results.map((r) => (
        <ResultCard key={r.chunkId} result={r} now={now} query={data.query} />
      ))}
    </>
  );
}
