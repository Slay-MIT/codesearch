# Ranking: how CodeSearch orders results

Code: `apps/api/src/ranking/` (`signals.ts` normalisers, `fusion.ts` fusion).
Every result carries a score breakdown, so any ranking can be explained.

## Pipeline

```
query ─┬─ lexical  (OpenSearch BM25: code analyzer + bonus for defined names) ─ top N ─┐
       └─ semantic (pgvector cosine, all-MiniLM-L6-v2, best window per chunk) ── top N ─┴─ union by chunkId ─ score ─ sort ─ top k
```

Both stores key a chunk by the same deterministic `chunkId` (a hash of repo,
path and line range), so a chunk found by both retrievers merges into one
candidate.

## Formula

```
score = w_lex·lexical + w_sem·semantic + w_pop·popularity + w_rec·recency
```

Each signal is normalised to [0, 1]. Weights are rescaled to sum to 1, so
`score` is also in [0, 1]. The breakdown's `contributions` (weight × signal)
add up exactly to `score`.

| Signal | Raw input | Normalisation | Why |
|---|---|---|---|
| lexical | BM25 | `bm25 / max_bm25_in_query` | BM25 is unbounded and only comparable within one query. Max-scaling keeps each hit's ratio to the best one. |
| semantic | cosine similarity | clamp to [0, 1] | Cosine is already on an absolute scale. Re-normalising would discard real confidence. Negative means unrelated, so it scores 0. |
| popularity | repo stars | `log10(1+stars) / log10(1+100k)`, capped at 1 | Stars follow a power law. On a log scale 1k ≈ 0.6, 10k ≈ 0.8 and 100k+ = 1. On a linear scale one huge repo would swamp relevance. |
| recency | repo `pushed_at` | `0.5^(age_days / 365)` | Exponential half-life: smooth, with no cliff at an arbitrary age. A future time (clock skew) counts as now. |

**Missing values:**
- A chunk found by only one retriever scores 0 on the other signal. It fell
  below that retriever's cut-off, so "no better than the weakest hit" is the
  honest floor.
- Unknown stars or push time score 0, meaning no boost and never an error.

**Ties** are broken by `chunkId`, so the order is deterministic, which keeps
caching and pagination stable.

## Default weights

| lexical | semantic | popularity | recency |
|---|---|---|---|
| 0.35 | 0.45 | 0.10 | 0.10 |

Relevance (lexical + semantic) carries 80%. Popularity and recency are
**priors**: they break near-ties but can't lift an irrelevant chunk from a
famous, fresh repo above a relevant one. A unit test enforces that invariant.
Measured on 2026-12-19 against five other lexical:semantic splits, with cosine both absolute and scaled
per query, and Reciprocal Rank Fusion: none beat these values on the labelled queries, so they stay
(`docs/ranking-evaluation.md`, "Tuning log").

## Alternatives considered

- **Reciprocal Rank Fusion** (`Σ 1/(k + rank)`) is robust to score scales and
  needs no normalisation. Measured on 2026-12-19 it scored lower (−0.036 nDCG@10). It was rejected
  because it uses ranks only. That
  rules out popularity and recency as inputs, gives a breakdown nobody can
  interpret ("rank 3 lexically"), and makes cosine 0.9 and 0.3 count the same
  at equal rank.
- **Min-max normalising BM25** (`(s − min) / (max − min)`) is the textbook
  choice. It was rejected because it exaggerates gaps: hits scoring 10.0 and
  9.9 become 1 and 0. It also divides by zero when there is a single hit.

## Known limitations and open questions

**Measured since on 15 repos with labelled queries: `docs/ranking-evaluation.md`.** In short: 1 was real,
but re-weighting did not fix it; the cause was retrieval (the model read only the start of each chunk, and
keyword search favoured mentions over definitions), fixed on 2026-12-19. 2 shows almost no effect either
way, and 3 went away with the multi-repo index. **Open:** one weighting for every query. On held-out
queries keyword search alone still edges out hybrid (0.628 vs 0.614), and semantic alone wins on
paraphrases; query-dependent weights are the next experiment. The notes below are the original one-repo
observations.

Measured on the dev index (psf/requests, about 50 chunks, 4 queries, 20
candidates per retriever):

1. **Semantic is under-weighted in practice.** The top BM25 hit always
   contributes the full `w_lex` (0.35). This model's cosine on code is
   typically 0.1–0.45, so semantic rarely contributes more than about 0.19:
   roughly half its nominal weight. Example: for `timeout`, semantic's #1
   (`README.md:44`) misses the fused top 5. Candidate fixes are to
   max-normalise cosine per query, or rescale it from its empirical range.
   Either one changes behaviour, so the choice is left to the measured tuning
   item on the roadmap, using a labelled query set.
2. **Priors are a constant within one repo.** They only matter once several
   repos compete, so tune them on a multi-repo index.
3. **Changelog prose (`HISTORY.md`) dominates single-repo results.** This is a
   corpus problem, not a fusion one: it touches every topic. Possible fixes
   are a per-path prior or a larger, multi-repo index.
