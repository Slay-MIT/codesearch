import { LexicalHit, SemanticHit } from "../retrieval/types";
import { DEFAULT_WEIGHTS, fuse, RankedResult, validateWeights } from "./fusion";

const NOW = new Date("2026-12-06T00:00:00Z");
const BASE = {
  repo: "o/r", path: "a.py", language: "py", startLine: 1, endLine: 5,
  content: "x", stars: 0, pushedAt: null as string | null,
};
const lex = (chunkId: string, bm25: number, extra: Partial<LexicalHit> = {}): LexicalHit => ({
  ...BASE, chunkId, bm25, ...extra,
});
const sem = (chunkId: string, similarity: number, extra: Partial<SemanticHit> = {}): SemanticHit => ({
  ...BASE, chunkId, similarity, ...extra,
});
const ids = (rs: RankedResult[]) => rs.map((r) => r.chunkId);
const run = (l: LexicalHit[], s: SemanticHit[], limit = 10, weights = DEFAULT_WEIGHTS) =>
  fuse(l, s, { limit, now: NOW, weights });

describe("validateWeights", () => {
  it("defaults sum to 1", () => {
    const total = Object.values(DEFAULT_WEIGHTS).reduce((a, b) => a + b, 0);
    expect(total).toBeCloseTo(1, 10);
  });

  it("rescales to sum to 1 so the final score stays in [0, 1]", () => {
    expect(validateWeights({ lexical: 2, semantic: 2, popularity: 1, recency: 0 })).toEqual({
      lexical: 0.4, semantic: 0.4, popularity: 0.2, recency: 0,
    });
  });

  it.each([
    ["negative", { lexical: -1, semantic: 1, popularity: 0, recency: 0 }, /lexical.*>= 0/],
    ["NaN", { lexical: 1, semantic: NaN, popularity: 0, recency: 0 }, /semantic/],
    ["Infinity", { lexical: 1, semantic: 1, popularity: Infinity, recency: 0 }, /popularity/],
    ["all zero", { lexical: 0, semantic: 0, popularity: 0, recency: 0 }, /at least one/],
  ])("rejects %s weights", (_, w, msg) => {
    expect(() => validateWeights(w)).toThrow(msg);
  });
});

describe("fuse", () => {
  it("returns [] when both retrievers found nothing", () => {
    expect(run([], [])).toEqual([]);
  });

  it("merges a chunk found by both retrievers into ONE result with both raw scores", () => {
    const [r, ...rest] = run([lex("a", 8)], [sem("a", 0.7)]);
    expect(rest).toEqual([]);
    expect(r.breakdown.matchedBy).toEqual(["lexical", "semantic"]);
    expect(r.breakdown.raw).toEqual({ bm25: 8, similarity: 0.7 });
    expect(r.breakdown.signals.lexical).toBe(1); // the only (so the top) BM25 hit
    expect(r.breakdown.signals.semantic).toBeCloseTo(0.7);
  });

  it("scores the missing side 0 for a chunk only one retriever found", () => {
    const rs = run([lex("only-lex", 5)], [sem("only-sem", 0.6)]);
    const byId = Object.fromEntries(rs.map((r) => [r.chunkId, r]));
    expect(byId["only-lex"].breakdown).toMatchObject({
      matchedBy: ["lexical"], raw: { bm25: 5, similarity: null }, signals: { semantic: 0 },
    });
    expect(byId["only-sem"].breakdown).toMatchObject({
      matchedBy: ["semantic"], raw: { bm25: null, similarity: 0.6 }, signals: { lexical: 0 },
    });
  });

  it("works with one side empty (no division by a zero max BM25)", () => {
    const rs = run([], [sem("a", 0.9), sem("b", 0.4)]);
    expect(ids(rs)).toEqual(["a", "b"]);
    rs.forEach((r) => expect(Number.isFinite(r.score)).toBe(true));
  });

  it("normalises BM25 per query by the top score", () => {
    const rs = run([lex("a", 10), lex("b", 5)], []);
    expect(rs.map((r) => r.breakdown.signals.lexical)).toEqual([1, 0.5]);
  });

  it("rewards agreement: a chunk both retrievers like beats one only a single retriever likes", () => {
    const rs = run([lex("both", 9), lex("lex-only", 10)], [sem("both", 0.7), sem("sem-only", 0.75)]);
    expect(rs[0].chunkId).toBe("both");
  });

  it("invariants: score in [0, 1] and contributions sum exactly to score", () => {
    const rs = run(
      [lex("a", 12, { stars: 900_000, pushedAt: NOW.toISOString() }), lex("b", 3)],
      [sem("a", 1), sem("c", -0.3, { stars: 50, pushedAt: "2001-01-01T00:00:00Z" })],
    );
    for (const r of rs) {
      expect(r.score).toBeGreaterThanOrEqual(0);
      expect(r.score).toBeLessThanOrEqual(1 + 1e-12);
      const sum = Object.values(r.breakdown.contributions).reduce((x, y) => x + y, 0);
      expect(sum).toBeCloseTo(r.score, 12);
    }
    expect(rs[0].score).toBeCloseTo(1, 12); // perfect on every signal
  });

  it("priors cannot lift an irrelevant chunk from a famous, fresh repo above a relevant one", () => {
    const rs = run(
      [lex("relevant", 10), lex("famous", 1, { stars: 5_000_000, pushedAt: NOW.toISOString() })],
      [sem("relevant", 0.8), sem("famous", 0.1, { stars: 5_000_000, pushedAt: NOW.toISOString() })],
    );
    expect(ids(rs)).toEqual(["relevant", "famous"]);
  });

  it("but priors DO break a near-tie in relevance", () => {
    const rs = run(
      [lex("obscure", 10), lex("popular", 10, { stars: 40_000 })],
      [sem("obscure", 0.6), sem("popular", 0.6, { stars: 40_000 })],
    );
    expect(ids(rs)).toEqual(["popular", "obscure"]);
  });

  it("recency prefers the fresher repo when all else is equal", () => {
    const rs = run([], [
      sem("stale", 0.5, { pushedAt: "2020-01-01T00:00:00Z" }),
      sem("fresh", 0.5, { pushedAt: "2026-11-01T00:00:00Z" }),
    ]);
    expect(ids(rs)).toEqual(["fresh", "stale"]);
  });

  it("breaks exact ties by chunkId so the order is deterministic", () => {
    expect(ids(run([], [sem("c", 0.5), sem("a", 0.5), sem("b", 0.5)]))).toEqual(["a", "b", "c"]);
  });

  it("applies the limit after ranking the whole union", () => {
    // "z" would be cut if we truncated an input list first; it wins overall.
    const rs = run([lex("x", 4), lex("y", 3), lex("z", 10)], [sem("z", 0.9)], 1);
    expect(ids(rs)).toEqual(["z"]);
  });

  it.each([0, -1, 1.5, NaN])("rejects limit %s", (limit) => {
    expect(() => run([], [], limit)).toThrow(RangeError);
  });

  it("honours custom weights (semantic-only ranks purely by similarity)", () => {
    const rs = run([lex("a", 10)], [sem("a", 0.2), sem("b", 0.9)], 10, {
      lexical: 0, semantic: 1, popularity: 0, recency: 0,
    });
    expect(ids(rs)).toEqual(["b", "a"]);
    expect(rs[0].score).toBeCloseTo(0.9);
  });

  it("keeps the best score if a retriever returns the same chunk twice", () => {
    const [r] = run([lex("a", 3), lex("a", 7)], [sem("a", 0.2), sem("a", 0.6)]);
    expect(r.breakdown.raw).toEqual({ bm25: 7, similarity: 0.6 });
  });

  it("returns candidate fields without the retriever-specific score keys", () => {
    const [r] = run([lex("a", 5, { path: "src/x.py", stars: 12 })], []);
    expect(r).toMatchObject({ chunkId: "a", path: "src/x.py", stars: 12 });
    expect(r).not.toHaveProperty("bm25");
    expect(r).not.toHaveProperty("similarity");
  });
});
