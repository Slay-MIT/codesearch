import Link from "next/link";
import { Suspense } from "react";
import { DegradedBanner, ErrorNotice, ResultsSkeleton } from "../components/Notices";
import { ResultCard } from "../components/ResultCard";
import { SearchForm } from "../components/SearchForm";
import { apiBaseUrl } from "../lib/config";
import { fetchFacets } from "../lib/facets";
import { type Filters, describeFilters, readFilters, searchKey } from "../lib/filters";
import { SearchError, fetchSearch } from "../lib/search";

type Param = string | string[] | undefined;

/**
 * The whole search page is a server component: it reads `?q=&language=&repo=`, asks the api for
 * results while rendering, and sends back finished HTML. No client-side data fetching, no CORS,
 * and the api's address never reaches the browser.
 */
export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ q?: Param; language?: Param; repo?: Param }>;
}) {
  const params = await searchParams;
  const q = (Array.isArray(params.q) ? params.q[0] : params.q)?.trim() ?? "";
  const filters = readFilters(params);
  const facets = await fetchFacets({ baseUrl: apiBaseUrl() });

  return (
    <main className="mx-auto max-w-4xl px-4 py-10">
      <h1 className="mb-1 text-2xl font-semibold tracking-tight">CodeSearch</h1>
      <p className="mb-6 text-sm text-zinc-500 dark:text-zinc-400">
        Keyword and semantic search over open-source code, with the ranking explained.
      </p>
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
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            Try a concept (&ldquo;retry failed requests&rdquo;) or an exact identifier
            (&ldquo;RateLimiter&rdquo;). Each result shows how keyword match, meaning,
            popularity and recency contributed to its rank.
          </p>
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
    const title = err.kind === "bad_request" ? "That query was rejected" : "Search is unavailable";
    return <ErrorNotice title={title} message={err.message} />;
  }

  const now = new Date();
  const active = describeFilters(filters);
  return (
    <>
      <DegradedBanner degraded={data.degraded} />
      <p className="text-sm text-zinc-500 dark:text-zinc-400">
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
      {data.results.map((r) => (
        <ResultCard key={r.chunkId} result={r} now={now} />
      ))}
    </>
  );
}
