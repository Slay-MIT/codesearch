import { signalBadges } from "./badges";
import type { ScoreBreakdown } from "./search";

const breakdown = (over: Partial<ScoreBreakdown> = {}): ScoreBreakdown => ({
  signals: { lexical: 1, semantic: 0.5, popularity: 0.2, recency: 0.9 },
  contributions: { lexical: 0.35, semantic: 0.225, popularity: 0.02, recency: 0.09 },
  raw: { bm25: 12.4, similarity: 0.5 },
  matchedBy: ["lexical", "semantic"],
  ...over,
});

describe("signalBadges", () => {
  it("lists the biggest contributor first, with friendly labels", () => {
    const badges = signalBadges(breakdown(), 0.685);
    expect(badges.map((b) => b.signal)).toEqual(["lexical", "semantic", "recency", "popularity"]);
    expect(badges.map((b) => b.label)).toEqual(["keyword", "meaning", "recency", "popularity"]);
  });

  it("shares add up to 1 when contributions sum to the score", () => {
    const b = breakdown();
    const score = Object.values(b.contributions).reduce((a, c) => a + c, 0);
    const total = signalBadges(b, score).reduce((a, x) => a + x.share, 0);
    expect(total).toBeCloseTo(1, 10);
  });

  it("keeps the fixed order for ties", () => {
    const flat = breakdown({ contributions: { lexical: 0.1, semantic: 0.1, popularity: 0.1, recency: 0.1 } });
    expect(signalBadges(flat, 0.4).map((b) => b.signal)).toEqual(["lexical", "semantic", "popularity", "recency"]);
  });

  it("gives every share 0 for a zero score instead of dividing by zero", () => {
    const zero = breakdown({ contributions: { lexical: 0, semantic: 0, popularity: 0, recency: 0 } });
    expect(signalBadges(zero, 0).every((b) => b.share === 0)).toBe(true);
  });

  it("clamps a share into [0, 1] if rounding pushes a contribution above the score", () => {
    expect(signalBadges(breakdown(), 0.2).every((b) => b.share >= 0 && b.share <= 1)).toBe(true);
  });

  it("shows the raw retriever score in the tip, or says it didn't match", () => {
    const [lex, sem] = signalBadges(breakdown(), 0.685);
    expect(lex.tip).toContain("BM25 12.40");
    expect(sem.tip).toContain("cosine similarity 0.50");

    const lexOnly = signalBadges(breakdown({ raw: { bm25: 3, similarity: null } }), 0.685);
    expect(lexOnly.find((b) => b.signal === "semantic")?.tip).toBe("not matched by semantic search");
    const semOnly = signalBadges(breakdown({ raw: { bm25: null, similarity: 0.4 } }), 0.685);
    expect(semOnly.find((b) => b.signal === "lexical")?.tip).toBe("not matched by keyword search");
  });
});
