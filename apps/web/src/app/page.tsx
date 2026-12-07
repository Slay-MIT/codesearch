import { Suspense } from "react";
import { DegradedBanner, ErrorNotice, ResultsSkeleton } from "../components/Notices";
import { ResultCard } from "../components/ResultCard";
import { SearchForm } from "../components/SearchForm";
import { apiBaseUrl } from "../lib/config";
import { SearchError, fetchSearch } from "../lib/search";

/**
 * The whole search page is a server component: it reads `?q=`, asks the api for
 * results while rendering, and sends back finished HTML. No client-side data
 * fetching, no CORS, and the api's address never reaches the browser.
 */
export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  const { q: raw } = await searchParams;
  const q = (Array.isArray(raw) ? raw[0] : raw)?.trim() ?? "";

  return (
    <main className="mx-auto max-w-4xl px-4 py-10">
      <h1 className="mb-1 text-2xl font-semibold tracking-tight">CodeSearch</h1>
      <p className="mb-6 text-sm text-zinc-500 dark:text-zinc-400">
        Keyword and semantic search over open-source code, with the ranking explained.
      </p>
      <SearchForm defaultValue={q} />

      <div className="mt-8 space-y-4">
        {q ? (
          // key={q}: a new query remounts this boundary, so the skeleton shows again.
          <Suspense key={q} fallback={<ResultsSkeleton />}>
            <Results q={q} />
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

async function Results({ q }: { q: string }) {
  let data;
  try {
    data = await fetchSearch(q, { baseUrl: apiBaseUrl() });
  } catch (err) {
    if (!(err instanceof SearchError)) throw err; // a bug: let Next show its error page
    const title = err.kind === "bad_request" ? "That query was rejected" : "Search is unavailable";
    return <ErrorNotice title={title} message={err.message} />;
  }

  const now = new Date();
  return (
    <>
      <DegradedBanner degraded={data.degraded} />
      <p className="text-sm text-zinc-500 dark:text-zinc-400">
        {data.count === 0 ? "No results" : `${data.count} result${data.count === 1 ? "" : "s"}`} for{" "}
        <span className="font-medium text-zinc-900 dark:text-zinc-100">{data.query}</span>
      </p>
      {data.results.map((r) => (
        <ResultCard key={r.chunkId} result={r} now={now} />
      ))}
    </>
  );
}
