import { DEFAULT_WEIGHTS, fuse, RankedResult, RankingWeights } from "../src/ranking/fusion";
import { LexicalHit, SemanticHit } from "../src/retrieval/types";
import { MIN_CANDIDATES } from "../src/search/search.service";
import { mean, ndcg, recall, reciprocalRank } from "./metrics";
import { hits, Pool, PoolQuery } from "./pool";
import { LabelledQuery, QueryType, Split } from "./queries";

/** Results judged per query: one page, what a user actually looks at. */
export const K = 10;

/** A ranking to measure: the two retrievers' hits in, the first page out. */
export type Ranker = (lexical: LexicalHit[], semantic: SemanticHit[], now: Date) => RankedResult[];

export const weighted =
  (weights: RankingWeights): Ranker =>
  (lexical, semantic, now) =>
    fuse(lexical, semantic, { limit: K, now, weights });

/** What `GET /search` does today. */
export const PRODUCTION: Ranker = weighted(DEFAULT_WEIGHTS);

export interface QueryScore {
  query: string;
  type: QueryType;
  ndcg: number;
  rr: number;
  /** Targets that either retriever returned at all. */
  recall: number;
  results: RankedResult[];
}

export function findQuery(pool: Pool, query: string): PoolQuery {
  const found = pool.queries.find((p) => p.query === query);
  if (!found) throw new Error(`"${query}" is not in the captured pool: run \`pnpm --filter api eval:capture\``);
  return found;
}

export function evaluate(
  pool: Pool,
  queries: readonly LabelledQuery[],
  split: Split,
  ranker: Ranker,
  depth = MIN_CANDIDATES,
): QueryScore[] {
  const now = new Date(pool.capturedAt);
  return queries
    .filter((q) => q.split === split)
    .map(({ query, type }) => {
      const captured = findQuery(pool, query);
      const { lexical, semantic } = hits(pool, captured, depth);
      const results = ranker(lexical, semantic, now);
      const ids = results.map((r) => r.chunkId);
      return {
        query,
        type,
        ndcg: ndcg(ids, captured.targets, K),
        rr: reciprocalRank(ids, captured.targets, K),
        recall: recall([...lexical, ...semantic].map((h) => h.chunkId), captured.targets),
        results,
      };
    });
}

export function summarize(scores: QueryScore[]) {
  const ofType = (t: QueryType) => mean(scores.filter((s) => s.type === t).map((s) => s.ndcg));
  return {
    ndcg: mean(scores.map((s) => s.ndcg)),
    mrr: mean(scores.map((s) => s.rr)),
    identifier: ofType("identifier"),
    howto: ofType("howto"),
    paraphrase: ofType("paraphrase"),
    recall: mean(scores.map((s) => s.recall)),
  };
}
