import { Candidate, LexicalHit, SemanticHit } from "../retrieval/types";
import { normalizeBm25, normalizeCosine, popularity, recency } from "./signals";

export type Signal = "lexical" | "semantic" | "popularity" | "recency";
export type RankingWeights = Record<Signal, number>;

/**
 * Relevance (lexical + semantic) carries 80%: popularity and recency are
 * priors that break near-ties, never a way for a famous repo's irrelevant
 * chunk to outrank a relevant one. Starting values, to be tuned by
 * measurement (docs/ranking.md).
 */
export const DEFAULT_WEIGHTS: Readonly<RankingWeights> = Object.freeze({
  lexical: 0.35,
  semantic: 0.45,
  popularity: 0.1,
  recency: 0.1,
});

const SIGNALS: readonly Signal[] = ["lexical", "semantic", "popularity", "recency"];

/**
 * Rejects negative/non-finite/all-zero weights and rescales to sum to 1, so
 * the final score is always in [0, 1] and `{2,2,1,1}` means the same as
 * `{0.33,0.33,0.17,0.17}`.
 */
export function validateWeights(w: RankingWeights): RankingWeights {
  for (const s of SIGNALS) {
    if (!Number.isFinite(w[s]) || w[s] < 0) {
      throw new RangeError(`weight "${s}" must be a finite number >= 0, got ${w[s]}`);
    }
  }
  const total = SIGNALS.reduce((sum, s) => sum + w[s], 0);
  if (total === 0) throw new RangeError("at least one weight must be > 0");
  return Object.fromEntries(SIGNALS.map((s) => [s, w[s] / total])) as RankingWeights;
}

export interface ScoreBreakdown {
  /** Each signal normalised to [0, 1]. */
  signals: RankingWeights;
  /** weight x signal; these sum to `score`. What the UI's "why" badges show. */
  contributions: RankingWeights;
  /** Raw retriever scores; null = that retriever didn't return this chunk. */
  raw: { bm25: number | null; similarity: number | null };
  matchedBy: Array<"lexical" | "semantic">;
}

export interface RankedResult extends Candidate {
  score: number;
  breakdown: ScoreBreakdown;
}

export interface FuseOptions {
  limit: number;
  /** Injected so recency is deterministic in tests. */
  now: Date;
  weights?: RankingWeights;
}

interface Merged {
  candidate: Candidate;
  bm25: number | null;
  similarity: number | null;
}

/** Union of both result lists, keyed by chunkId (identical in both stores). */
function merge(lexical: LexicalHit[], semantic: SemanticHit[]): Map<string, Merged> {
  const byId = new Map<string, Merged>();
  const entry = (c: Candidate) => {
    let m = byId.get(c.chunkId);
    if (!m) byId.set(c.chunkId, (m = { candidate: c, bm25: null, similarity: null }));
    return m;
  };
  for (const { bm25, ...candidate } of lexical) {
    const m = entry(candidate);
    m.bm25 = Math.max(m.bm25 ?? -Infinity, bm25);
  }
  for (const { similarity, ...candidate } of semantic) {
    const m = entry(candidate);
    m.similarity = Math.max(m.similarity ?? -Infinity, similarity);
  }
  return byId;
}

/**
 * Fuses lexical and semantic hits for ONE query into a single ranking:
 * score = sum over signals of weight x normalised signal. A chunk only one
 * retriever found scores 0 on the other: it fell below that retriever's
 * cutoff, so "no better than the weakest hit" is the honest floor.
 */
export function fuse(lexical: LexicalHit[], semantic: SemanticHit[], opts: FuseOptions): RankedResult[] {
  if (!Number.isInteger(opts.limit) || opts.limit < 1) {
    throw new RangeError(`limit must be a positive integer, got ${opts.limit}`);
  }
  const weights = validateWeights(opts.weights ?? DEFAULT_WEIGHTS);
  const maxBm25 = lexical.reduce((max, h) => Math.max(max, h.bm25), 0);

  const results: RankedResult[] = [];
  for (const { candidate, bm25, similarity } of merge(lexical, semantic).values()) {
    const signals: RankingWeights = {
      lexical: bm25 === null ? 0 : normalizeBm25(bm25, maxBm25),
      semantic: similarity === null ? 0 : normalizeCosine(similarity),
      popularity: popularity(candidate.stars),
      recency: recency(candidate.pushedAt, opts.now),
    };
    const contributions = Object.fromEntries(
      SIGNALS.map((s) => [s, weights[s] * signals[s]]),
    ) as RankingWeights;
    const matchedBy: ScoreBreakdown["matchedBy"] = [];
    if (bm25 !== null) matchedBy.push("lexical");
    if (similarity !== null) matchedBy.push("semantic");

    results.push({
      ...candidate,
      score: SIGNALS.reduce((sum, s) => sum + contributions[s], 0),
      breakdown: { signals, contributions, raw: { bm25, similarity }, matchedBy },
    });
  }

  // Deterministic tie-break so equal scores never reorder between runs.
  results.sort((a, b) => b.score - a.score || (a.chunkId < b.chunkId ? -1 : a.chunkId > b.chunkId ? 1 : 0));
  return results.slice(0, opts.limit);
}
