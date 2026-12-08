import { compare, creditedGrades, ndcg, recall, reciprocalRank } from "./metrics";

const answer = { grade: 2, chunkIds: ["a1", "a2"] }; // two overlapping chunks of one function
const related = { grade: 1, chunkIds: ["r"] };
const targets = [related, answer]; // deliberately not best-first

describe("creditedGrades", () => {
  it("pays a target once, at its first chunk", () => {
    expect(creditedGrades(["x", "a2", "a1", "r"], targets)).toEqual([0, 2, 0, 1]);
  });
});

describe("ndcg", () => {
  it("is 1 for the ideal order, whatever order the labels are in", () => {
    expect(ndcg(["a1", "r", "x"], targets, 10)).toBeCloseTo(1);
  });

  it("matches a hand-computed value", () => {
    // gains: 3 at rank 2, 1 at rank 3. ideal: 3 at rank 1, 1 at rank 2.
    const dcg = 3 / Math.log2(3) + 1 / Math.log2(4);
    const ideal = 3 / Math.log2(2) + 1 / Math.log2(3);
    expect(ndcg(["x", "a1", "r"], targets, 10)).toBeCloseTo(dcg / ideal);
  });

  it("ignores everything past k and never exceeds 1 when both chunks of a target appear", () => {
    expect(ndcg(["x", "y", "a1"], targets, 2)).toBe(0);
    expect(ndcg(["a1", "a2", "r"], targets, 10)).toBeLessThan(1);
  });

  it("refuses a query without targets instead of returning NaN", () => {
    expect(() => ndcg(["a1"], [], 10)).toThrow(RangeError);
  });
});

describe("reciprocalRank", () => {
  it("counts only a real answer (grade 2), not a related result", () => {
    expect(reciprocalRank(["r", "x", "a2"], targets, 10)).toBeCloseTo(1 / 3);
    expect(reciprocalRank(["r"], targets, 10)).toBe(0);
    expect(reciprocalRank(["x", "a1"], targets, 1)).toBe(0);
  });
});

describe("recall", () => {
  it("is the share of targets present, not of chunks", () => {
    expect(recall(["a1", "x"], targets)).toBe(0.5);
    expect(recall(["a1", "a2", "r"], targets)).toBe(1);
  });
});

describe("compare", () => {
  it("is repeatable and its interval contains the observed difference", () => {
    const a = [0.1, 0.5, 0.9, 0.4];
    const b = [0.3, 0.4, 0.9, 0.8];
    const c = compare(a, b);
    expect(c).toEqual(compare(a, b));
    expect(c).toMatchObject({ better: 2, worse: 1 });
    expect(c.diff).toBeCloseTo(0.125);
    expect(c.low).toBeLessThan(c.diff);
    expect(c.high).toBeGreaterThan(c.diff);
  });

  it("excludes 0 for a consistent improvement and contains it for a mixed one", () => {
    const base = Array.from({ length: 30 }, () => 0.5);
    expect(compare(base, base.map((x, i) => x + 0.1 + (i % 3) * 0.05)).low).toBeGreaterThan(0);
    const mixed = compare(base, base.map((x, i) => x + (i % 2 ? 0.2 : -0.2)));
    expect(mixed.low).toBeLessThan(0);
    expect(mixed.high).toBeGreaterThan(0);
  });

  it("rejects runs over different queries", () => {
    expect(() => compare([1], [1, 2])).toThrow(RangeError);
  });
});
