/**
 * Candidate rankings for the tuning experiments (docs/ranking-evaluation.md, "Tuning plan").
 * Each one only reorders the frozen hits, so it is scored on exactly the same input as production.
 */
import { DEFAULT_WEIGHTS, fuse, RankedResult, RankingWeights } from "../src/ranking/fusion";
import { LexicalHit, SemanticHit } from "../src/retrieval/types";
import { K, Ranker } from "./evaluate";

/**
 * Experiment 1: divide each cosine by the query's best one, as BM25 already is, so the top
 * semantic hit counts as much as the top keyword hit. Done here by rescaling the input,
 * so the real `fuse()` still does the scoring.
 */
export const relativeCosine =
  (weights: RankingWeights = DEFAULT_WEIGHTS): Ranker =>
  (lexical, semantic, now) => {
    const best = semantic.reduce((max, h) => Math.max(max, h.similarity), 0);
    const scaled = best > 0 ? semantic.map((h) => ({ ...h, similarity: h.similarity / best })) : semantic;
    return fuse(lexical, scaled, { limit: K, now, weights });
  };

/** Lexical:semantic split of the 80% relevance share; priors keep their 10% each. */
export const split = (lexicalShare: number): RankingWeights => ({
  lexical: 0.8 * lexicalShare,
  semantic: 0.8 * (1 - lexicalShare),
  popularity: 0.1,
  recency: 0.1,
});

/**
 * Experiment 3: Reciprocal Rank Fusion (Cormack et al., 2009), score = sum of 1/(k + rank).
 * Ranks only, no scores. A reference point: is score-based fusion worth its complexity?
 */
export const reciprocalRankFusion =
  (k = 60): Ranker =>
  (lexical: LexicalHit[], semantic: SemanticHit[]) => {
    const byId = new Map<string, { hit: LexicalHit | SemanticHit; score: number }>();
    const add = (list: Array<LexicalHit | SemanticHit>) =>
      list.forEach((hit, rank) => {
        const entry = byId.get(hit.chunkId) ?? { hit, score: 0 };
        entry.score += 1 / (k + rank + 1);
        byId.set(hit.chunkId, entry);
      });
    add(lexical);
    add(semantic);
    const zero = { lexical: 0, semantic: 0, popularity: 0, recency: 0 };
    return [...byId.values()]
      .sort((a, b) => b.score - a.score || (a.hit.chunkId < b.hit.chunkId ? -1 : 1))
      .slice(0, K)
      .map(({ hit, score }): RankedResult => ({
        ...hit,
        score,
        breakdown: { signals: zero, contributions: zero, raw: { bm25: null, similarity: null }, matchedBy: [] },
      }));
  };
