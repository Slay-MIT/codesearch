import type { ReactNode } from "react";
import type { RetrieverName } from "../lib/search";

const SIDE: Record<RetrieverName, string> = {
  lexical: "keyword (OpenSearch)",
  semantic: "semantic (pgvector)",
};

/** One retriever was down: the results are real, but only from the other side. */
export function DegradedBanner({ degraded }: { degraded: RetrieverName[] }) {
  if (degraded.length === 0) return null;
  return (
    <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200">
      Partial results: {degraded.map((d) => SIDE[d]).join(" and ")} search is unavailable, so these
      were ranked using the other side only.
    </div>
  );
}

/**
 * None of the results shown was found by keyword (see isMeaningOnly). The wording stays about the
 * results shown: a keyword match can rank just below them, so "there is none" would be a guess.
 */
export function MeaningOnlyNotice({ filtered }: { filtered: boolean }) {
  const tip = filtered
    ? "Try the full identifier, check the spelling, or adjust your filters."
    : "Try the full identifier or check the spelling.";
  return (
    <div role="status" className="rounded-lg border border-zinc-300 bg-zinc-50 px-4 py-3 text-sm text-zinc-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
      <p className="font-medium text-zinc-900 dark:text-zinc-100">These results were found by meaning only</p>
      <p className="mt-0.5">No keyword matches appear in the results shown. {tip}</p>
    </div>
  );
}

export function ErrorNotice({ title, message, children }: { title: string; message: string; children?: ReactNode }) {
  return (
    <div role="alert" className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-200">
      <p className="font-medium">{title}</p>
      <p className="mt-0.5">{message}</p>
      {children}
    </div>
  );
}

/** The api has not answered yet, which is normal after idle time on a small host: a status, not an error. */
export function WaitingNotice({ message }: { message: string }) {
  return (
    <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200">
      <p className="font-medium">Waiting for the search service</p>
      <p className="mt-0.5">
        {message} It may be starting up after being idle, which can take a minute. This page keeps trying.
      </p>
    </div>
  );
}

export function ResultsSkeleton() {
  return (
    <div aria-busy="true" aria-label="Searching" className="space-y-4">
      <p className="invisible animate-appear-late text-sm text-zinc-500 dark:text-zinc-400">
        Still searching. The search service may be starting up after being idle, which can take a minute.
      </p>
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-44 animate-pulse rounded-xl border border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900" />
      ))}
    </div>
  );
}
