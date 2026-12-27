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
 * Nothing on the page matched by keyword (see isMeaningOnly). "Exact" is the claim that holds even
 * for half a name: `CliRun` finds `CliRunner`, which contains the typed letters but is no match.
 */
export function MeaningOnlyNotice({ filtered }: { filtered: boolean }) {
  const tip = filtered
    ? "Type it in full, check the spelling, or clear the filters."
    : "Type it in full and check the spelling.";
  return (
    <div role="status" className="rounded-lg border border-zinc-300 bg-zinc-50 px-4 py-3 text-sm text-zinc-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
      <p className="font-medium text-zinc-900 dark:text-zinc-100">No exact match in the code</p>
      <p className="mt-0.5">
        These are the closest results by meaning, and they may be unrelated. Looking for a name? {tip}
      </p>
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

export function ResultsSkeleton() {
  return (
    <div aria-busy="true" aria-label="Searching" className="space-y-4">
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-44 animate-pulse rounded-xl border border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900" />
      ))}
    </div>
  );
}
