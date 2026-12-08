import { evaluate, findQuery, PRODUCTION, summarize, weighted } from "./evaluate";
import { hits, loadPool } from "./pool";
import { NO_ANSWER_QUERIES, QUERIES } from "./queries";

/**
 * Just under the measured dev score (0.527 on 2026-12-08). The pool is frozen, so this only
 * moves when fusion changes. Raise it when tuning improves the score; lowering it means
 * accepting worse results, so say why in docs/ranking-evaluation.md.
 */
const MIN_NDCG = 0.52;

const pool = loadPool();

describe("ranking quality on the captured pool", () => {
  it("production ranking does not drop below the recorded baseline", () => {
    expect(summarize(evaluate(pool, QUERIES, "dev", PRODUCTION)).ndcg).toBeGreaterThanOrEqual(MIN_NDCG);
  });

  it("notices a clearly worse ranking", () => {
    const starsOnly = weighted({ lexical: 0, semantic: 0, popularity: 1, recency: 0 });
    expect(summarize(evaluate(pool, QUERIES, "dev", starsOnly)).ndcg).toBeLessThan(MIN_NDCG / 2);
  });
});

describe("captured pool", () => {
  it("was captured from the current labels (else: pnpm --filter api eval:capture)", () => {
    const expected = [
      ...QUERIES.map((q) => [q.query, q.targets.map((t) => t.grade)]),
      ...NO_ANSWER_QUERIES.map((query) => [query, []]),
    ];
    expect(pool.queries.map((p) => [p.query, p.targets.map((t) => t.grade)])).toEqual(expected);
  });

  it("gives every scored query an answer to find (grade 2) and no duplicate queries", () => {
    expect(QUERIES.filter((q) => !q.targets.some((t) => t.grade === 2))).toEqual([]);
    expect(new Set(pool.queries.map((p) => p.query)).size).toBe(pool.queries.length);
  });

  it("refuses to pretend it holds more candidates, or queries, than were captured", () => {
    expect(() => hits(pool, pool.queries[0], pool.depth + 1)).toThrow(RangeError);
    expect(() => findQuery(pool, "never captured")).toThrow(/eval:capture/);
  });
});
