/**
 * Per-signal normalisers: each maps a raw value to [0, 1] so fusion weights
 * are comparable. Pure functions (time is passed in) so they're unit-testable.
 * Rationale for each choice: docs/ranking.md.
 */

/** Stars at which popularity saturates to 1.0 (psf/requests has ~55k). */
export const STARS_SATURATION = 100_000;
/** A repo pushed this many days ago gets half the recency of one pushed today. */
export const RECENCY_HALF_LIFE_DAYS = 365;
const MS_PER_DAY = 86_400_000;

/**
 * BM25 is only comparable within one query, so scale by the query's best
 * score: the top hit gets 1 and the rest keep their *ratio* to it.
 * (Not min-max: hits scoring 10.0 and 9.9 would become 1 and 0.)
 */
export function normalizeBm25(score: number, maxScore: number): number {
  if (!(maxScore > 0) || !(score > 0)) return 0;
  return Math.min(score / maxScore, 1);
}

/** Cosine similarity is already absolute; just clamp to [0, 1] (negatives = unrelated). */
export function normalizeCosine(similarity: number): number {
  if (!Number.isFinite(similarity)) return 0;
  return Math.min(Math.max(similarity, 0), 1);
}

/**
 * Stars are power-law distributed, so use log scale: 1k -> ~0.60, 10k -> ~0.80,
 * 100k+ -> 1. A linear scale would let one huge repo swamp relevance.
 */
export function popularity(stars: number): number {
  if (!(stars > 0)) return 0;
  return Math.min(Math.log10(1 + stars) / Math.log10(1 + STARS_SATURATION), 1);
}

/**
 * Exponential decay with a half-life: smooth, no cliff at an arbitrary age.
 * Unknown (null/unparseable) push time -> 0, i.e. no boost, never an error.
 * A future timestamp (clock skew) counts as "now".
 */
export function recency(pushedAt: string | null, now: Date): number {
  if (!pushedAt) return 0;
  const pushed = Date.parse(pushedAt);
  if (Number.isNaN(pushed)) return 0;
  const ageDays = Math.max(0, (now.getTime() - pushed) / MS_PER_DAY);
  return Math.pow(0.5, ageDays / RECENCY_HALF_LIFE_DAYS);
}
