import type { ScoreBreakdown, Signal } from "./search";

/** What each signal is called in the UI (the api's names are implementation terms). */
const LABELS: Record<Signal, string> = {
  lexical: "keyword",
  semantic: "meaning",
  popularity: "popularity",
  recency: "recency",
};

export interface SignalBadge {
  signal: Signal;
  label: string;
  /** Points this signal added to the final score (weight x signal). */
  contribution: number;
  /** Fraction of the final score this signal accounts for, in [0, 1]. Drives the bar width. */
  share: number;
  /** Hover text: the normalised signal value and, for the two retrievers, the raw score. */
  tip: string;
}

function tipFor(signal: Signal, b: ScoreBreakdown): string {
  const base = `signal ${b.signals[signal].toFixed(2)}, adds ${b.contributions[signal].toFixed(3)} to the score`;
  if (signal === "lexical") {
    return b.raw.bm25 === null ? "not matched by keyword search" : `BM25 ${b.raw.bm25.toFixed(2)}; ${base}`;
  }
  if (signal === "semantic") {
    return b.raw.similarity === null
      ? "not matched by semantic search"
      : `cosine similarity ${b.raw.similarity.toFixed(2)}; ${base}`;
  }
  return base;
}

/**
 * The "why did this rank here" badges, biggest contributor first. `share` is
 * relative to the final score (contributions sum to it), so the bars of one
 * result add up to 100% and a reader sees which signal carried it.
 */
export function signalBadges(breakdown: ScoreBreakdown, score: number): SignalBadge[] {
  const order: Signal[] = ["lexical", "semantic", "popularity", "recency"];
  return order
    .map((signal) => {
      const contribution = breakdown.contributions[signal];
      return {
        signal,
        label: LABELS[signal],
        contribution,
        share: score > 0 ? Math.min(1, Math.max(0, contribution / score)) : 0,
        tip: tipFor(signal, breakdown),
      };
    })
    .sort((a, b) => b.contribution - a.contribution); // stable: ties keep the fixed order above
}
