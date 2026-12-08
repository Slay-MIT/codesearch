/** Pure ranking metrics. What each one means and why it was chosen: docs/ranking-evaluation.md. */

/** One thing the searcher should find. Several chunks can show it, because chunks overlap. */
export interface ResolvedTarget {
  grade: number;
  chunkIds: string[];
}

/** nDCG gain: a grade-2 answer is worth three grade-1 results. */
const gain = (grade: number) => 2 ** grade - 1;
const discount = (rank: number) => 1 / Math.log2(rank + 2); // rank is 0-based

/**
 * The grade earned at each rank. A target pays out once, at its first chunk: two
 * overlapping chunks of the same function are one find, not two.
 */
export function creditedGrades(ranking: string[], targets: ResolvedTarget[]): number[] {
  const found = new Set<ResolvedTarget>();
  return ranking.map((id) => {
    const hit = targets.find((t) => !found.has(t) && t.chunkIds.includes(id));
    if (!hit) return 0;
    found.add(hit);
    return hit.grade;
  });
}

/** 1 = every target at the top, best first. 0 = no target in the top k. */
export function ndcg(ranking: string[], targets: ResolvedTarget[], k: number): number {
  const dcg = (grades: number[]) => grades.slice(0, k).reduce((sum, g, i) => sum + gain(g) * discount(i), 0);
  const ideal = dcg(targets.map((t) => t.grade).sort((a, b) => b - a));
  if (ideal === 0) throw new RangeError("a scored query needs at least one target");
  return dcg(creditedGrades(ranking, targets)) / ideal;
}

/** 1/rank of the first result that ANSWERS the query (grade 2), 0 if none is in the top k. */
export function reciprocalRank(ranking: string[], targets: ResolvedTarget[], k: number): number {
  const i = creditedGrades(ranking.slice(0, k), targets).findIndex((g) => g === 2);
  return i === -1 ? 0 : 1 / (i + 1);
}

/** Share of the targets present anywhere in `ids`: the ceiling on what re-ranking can fix. */
export function recall(ids: string[], targets: ResolvedTarget[]): number {
  const have = new Set(ids);
  return targets.filter((t) => t.chunkIds.some((id) => have.has(id))).length / targets.length;
}

export const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;

/** Small seeded generator (mulberry32), so the interval below is the same on every run. */
function seededRandom(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

export interface Comparison {
  diff: number;
  /** 95% interval of the mean difference. If it contains 0, the queries cannot tell the two apart. */
  low: number;
  high: number;
  better: number;
  worse: number;
}

/**
 * Compares two systems on the SAME queries (`a[i]` and `b[i]` are query i). Paired
 * bootstrap: resample the per-query differences and see how much their mean moves.
 */
export function compare(a: number[], b: number[], rounds = 10_000, seed = 1): Comparison {
  if (a.length !== b.length || a.length === 0) throw new RangeError("need the same, non-empty queries");
  const diffs = b.map((x, i) => x - a[i]);
  const random = seededRandom(seed);
  const means = Array.from({ length: rounds }, () =>
    mean(diffs.map(() => diffs[Math.floor(random() * diffs.length)])),
  ).sort((x, y) => x - y);
  return {
    diff: mean(diffs),
    low: means[Math.floor(rounds * 0.025)],
    high: means[Math.ceil(rounds * 0.975) - 1],
    better: diffs.filter((d) => d > 1e-9).length,
    worse: diffs.filter((d) => d < -1e-9).length,
  };
}
