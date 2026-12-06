import { normalizeBm25, normalizeCosine, popularity, recency, STARS_SATURATION } from "./signals";

describe("normalizeBm25", () => {
  it("gives the top hit 1 and keeps the others' ratio to it", () => {
    expect(normalizeBm25(10, 10)).toBe(1);
    expect(normalizeBm25(5, 10)).toBe(0.5);
  });

  it("keeps near-equal hits near-equal (the reason it's not min-max)", () => {
    // min-max would map 10.0 / 9.9 to 1 / 0.
    expect(normalizeBm25(9.9, 10)).toBeCloseTo(0.99);
  });

  it.each([
    ["zero max", 0, 0],
    ["NaN score", NaN, 10],
    ["NaN max", 5, NaN],
    ["negative score", -1, 10],
  ])("returns 0 for %s", (_, score, max) => {
    expect(normalizeBm25(score, max)).toBe(0);
  });

  it("clamps a score above the max to 1", () => {
    expect(normalizeBm25(12, 10)).toBe(1);
  });
});

describe("normalizeCosine", () => {
  it.each([
    [0.83, 0.83],
    [-0.2, 0], // anti-correlated = unrelated, not "negative relevance"
    [1.0000001, 1], // float noise above 1
    [NaN, 0],
  ])("%s -> %s", (input, expected) => {
    expect(normalizeCosine(input)).toBeCloseTo(expected);
  });
});

describe("popularity (log-scaled stars)", () => {
  it.each([
    [0, 0],
    [-5, 0],
    [1_000, 0.6],
    [10_000, 0.8],
    [STARS_SATURATION, 1],
    [5_000_000, 1], // saturates, never above 1
  ])("%s stars -> ~%s", (stars, expected) => {
    expect(popularity(stars)).toBeCloseTo(expected, 2);
  });

  it("is monotonic but compresses: 10x the stars is far less than 10x the signal", () => {
    expect(popularity(50_000)).toBeGreaterThan(popularity(5_000));
    expect(popularity(50_000) / popularity(5_000)).toBeLessThan(1.4);
  });
});

describe("recency (exponential half-life)", () => {
  const now = new Date("2026-12-06T00:00:00Z");
  const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();

  it.each([
    [0, 1],
    [365, 0.5],
    [730, 0.25],
  ])("pushed %s days ago -> %s", (days, expected) => {
    expect(recency(daysAgo(days), now)).toBeCloseTo(expected, 6);
  });

  it("treats a future push time (clock skew) as now", () => {
    expect(recency(daysAgo(-3), now)).toBe(1);
  });

  it.each([[null], [""], ["not a date"]])("degrades unknown push time %j to 0", (v) => {
    expect(recency(v, now)).toBe(0);
  });

  it("accepts both ISO forms the retrievers return (Python isoformat vs JS toISOString)", () => {
    expect(recency("2025-12-06T00:00:00+00:00", now)).toBeCloseTo(0.5, 6);
    expect(recency("2025-12-06T00:00:00.000Z", now)).toBeCloseTo(0.5, 6);
  });
});
