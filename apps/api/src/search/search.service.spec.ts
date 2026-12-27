import { Logger } from "@nestjs/common";
import { LexicalHit, LexicalSearchError, SemanticHit, SemanticSearchError } from "../retrieval/types";
import { MIN_CANDIDATES, SearchService } from "./search.service";

const NOW = new Date("2026-12-06T00:00:00Z");
const BASE = {
  repo: "o/r", path: "a.py", language: "py", startLine: 1, endLine: 5,
  content: "x", stars: 0, pushedAt: null as string | null,
};
const lex = (chunkId: string, bm25: number): LexicalHit => ({ ...BASE, chunkId, bm25 });
const sem = (chunkId: string, similarity: number): SemanticHit => ({ ...BASE, chunkId, similarity });

function setup(lexHits: LexicalHit[] = [], semHits: SemanticHit[] = []) {
  const lexical = { search: jest.fn(async () => lexHits) };
  const semantic = { search: jest.fn(async () => semHits) };
  return { lexical, semantic, service: new SearchService(lexical, semantic) };
}

describe("SearchService", () => {
  it("fuses both retrievers' hits and reports no degradation", async () => {
    const { service } = setup([lex("a", 10), lex("b", 4)], [sem("a", 0.8), sem("c", 0.5)]);
    const res = await service.search("q", {}, 10, NOW);

    expect(res.query).toBe("q");
    expect(res.degraded).toEqual([]);
    expect(res.count).toBe(3);
    expect(res.results[0].chunkId).toBe("a"); // both retrievers agree on it
    expect(res.results[0].breakdown.matchedBy).toEqual(["lexical", "semantic"]);
  });

  it("passes the query and filters to both retrievers unchanged", async () => {
    const { service, lexical, semantic } = setup();
    await service.search("rate limiter", { language: "py", repo: "o/r" }, 5, NOW);
    expect(lexical.search).toHaveBeenCalledWith("rate limiter", { language: "py", repo: "o/r" }, MIN_CANDIDATES);
    expect(semantic.search).toHaveBeenCalledWith("rate limiter", { language: "py", repo: "o/r" }, MIN_CANDIDATES);
  });

  it("starts both retrievers before either finishes (parallel, not sequential)", async () => {
    const started: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const lexical = { search: jest.fn(async () => { started.push("lexical"); await gate; return []; }) };
    const semantic = { search: jest.fn(async () => { started.push("semantic"); await gate; return []; }) };

    const pending = new SearchService(lexical, semantic).search("q", {}, 5, NOW);
    await Promise.resolve(); // let the synchronous starts run; neither has been released yet
    expect(started.sort()).toEqual(["lexical", "semantic"]);
    release();
    await pending;
  });

  it.each([
    [1, MIN_CANDIDATES], // small limit still fetches a wide pool
    [50, 50],
    [80, 80], // a large limit widens the pool
    [100, 100],
  ])("limit %i fetches %i candidates per retriever", async (limit, candidates) => {
    const { service, lexical, semantic } = setup();
    await service.search("q", {}, limit, NOW);
    expect(lexical.search).toHaveBeenCalledWith("q", {}, candidates);
    expect(semantic.search).toHaveBeenCalledWith("q", {}, candidates);
  });

  it("re-ranks beyond `limit`: a chunk ranked 2nd by both beats ones ranked 1st by only one", async () => {
    // At limit=1, per-retriever truncation would have returned x or y; fusion over the wider pool picks z.
    const { service } = setup([lex("x", 10), lex("z", 9)], [sem("y", 0.9), sem("z", 0.85)]);
    const res = await service.search("q", {}, 1, NOW);
    expect(res.results.map((r) => r.chunkId)).toEqual(["z"]);
  });

  it("can return a page without the keyword match that exists just below it", async () => {
    // Ten strong meaning-only hits outscore the one keyword hit. So "no keyword match on this page"
    // never means "no keyword match": the web app's notice must not claim more than the page shows.
    const meaning = Array.from({ length: 10 }, (_, i) => sem(`s${i}`, 0.9 - i * 0.01));
    const { service } = setup([lex("exact", 5)], meaning);
    const keywordOnPage = async (limit: number) =>
      (await service.search("q", {}, limit, NOW)).results.filter((r) => r.breakdown.matchedBy.includes("lexical"));

    expect(await keywordOnPage(10)).toEqual([]);
    expect((await keywordOnPage(11)).map((r) => r.chunkId)).toEqual(["exact"]);
  });

  describe("graceful degradation", () => {
    let warn: jest.SpyInstance;
    beforeEach(() => {
      warn = jest.spyOn(Logger.prototype, "warn").mockImplementation();
    });
    afterEach(() => warn.mockRestore());

    it("returns lexical-only results, flagged, when semantic is down", async () => {
      const { service, semantic } = setup([lex("a", 5)], []);
      semantic.search.mockRejectedValue(new SemanticSearchError("pgvector down"));
      const res = await service.search("q", {}, 10, NOW);
      expect(res.degraded).toEqual(["semantic"]);
      expect(warn).toHaveBeenCalledWith("partial results, semantic: pgvector down"); // the reason is not lost
      expect(res.results.map((r) => r.chunkId)).toEqual(["a"]);
      expect(res.results[0].breakdown.matchedBy).toEqual(["lexical"]);
    });

    it("returns semantic-only results, flagged, when lexical is down", async () => {
      const { service, lexical } = setup([], [sem("a", 0.7)]);
      lexical.search.mockRejectedValue(new LexicalSearchError("opensearch down"));
      const res = await service.search("q", {}, 10, NOW);
      expect(res.degraded).toEqual(["lexical"]);
      expect(res.results.map((r) => r.chunkId)).toEqual(["a"]);
    });

    it("fails with a RetrievalError naming both causes when BOTH are down", async () => {
      const { service, lexical, semantic } = setup();
      lexical.search.mockRejectedValue(new LexicalSearchError("os down"));
      semantic.search.mockRejectedValue(new SemanticSearchError("pg down"));
      await expect(service.search("q", {}, 10, NOW)).rejects.toThrow(/all retrievers failed.*lexical: os down.*semantic: pg down/);
    });

    it("does NOT mask a bug as degradation: a non-retrieval error propagates", async () => {
      const { service, semantic } = setup([lex("a", 5)], []);
      semantic.search.mockRejectedValue(new TypeError("undefined is not a function"));
      await expect(service.search("q", {}, 10, NOW)).rejects.toThrow(TypeError);
    });

    it("a healthy-but-empty retriever is not 'degraded'", async () => {
      const { service } = setup([lex("a", 5)], []);
      expect((await service.search("q", {}, 10, NOW)).degraded).toEqual([]);
    });
  });

  it("returns an empty, non-degraded response when nothing matches", async () => {
    const { service } = setup();
    expect(await service.search("zzz", {}, 10, NOW)).toEqual({ query: "zzz", count: 0, degraded: [], results: [] });
  });
});
