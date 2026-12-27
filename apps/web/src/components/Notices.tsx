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
