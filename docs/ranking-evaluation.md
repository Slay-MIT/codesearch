# Ranking evaluation: how we measure search quality

Formula and weights: `docs/ranking.md`. Code: `apps/api/eval/`.

```powershell
pnpm --filter api eval                # score the current ranking on the dev queries (offline, seconds)
pnpm --filter api eval --split=test   # held-out queries: once, to confirm a final choice
pnpm --filter api eval --against=<old candidates.json>   # did a new capture (retriever change) help?
```

## How it works

```
queries.ts (labels) ──┐
                      ├─ eval:capture ─> candidates.json ─> eval ─> scores
live stores + model ──┘   (needs Docker)     (frozen)       (offline)
```

1. **Labels** (`queries.ts`): 60 queries. Each lists the places in the source that answer it:
   grade 2 = answers it, grade 1 = related and useful. There are 20 each of three types:
   `identifier` (`HTTPAdapter`), `howto` ("show a progress bar") and `paraphrase` ("don't block the
   app when the log output is slow", few words shared with the answer). Eight more queries have no
   answer in the corpus.
2. **Capture**: runs every query through the real retrievers and saves the top 100 hits of each.
3. **Score**: feeds the saved hits to the real `fuse()`. On 2026-12-08 the offline top 10 was
   identical to the live `SearchService` for all 68 queries.

**Why freeze the hits:** every variant is scored on exactly the same input, and CI can check quality
without stores or a model. `baseline.spec.ts` fails the unit job if the dev score drops below 0.54.
The limit: it only covers changes to *fusion*. Changing what a retriever returns (analyzer, query
shape, chunking, embedding model) needs a new capture.

**Why labels name source text, not chunk ids:** they survive re-ingestion. Capture refuses to write
anything if a label matches nothing, or matches too much.

## Metrics

| Metric | Question it answers |
|---|---|
| **nDCG@10** (the one we decide on) | How close is the first page to the ideal order? 1 = perfect. Handles several answers and two grades. |
| MRR@10 | How far down is the first real answer? 1 = top, 0.5 = second. |
| Targets retrieved | Did either retriever find it at all? Re-ranking cannot fix what was never retrieved. |

A target pays out once even if two overlapping chunks show it. Differences between two rankings come
with a 95% interval (paired bootstrap over the queries). **If it contains 0, the difference may be luck.**

## Baseline (2026-12-08, 36 dev queries, 15 repos, 3,900 chunks)

| Ranking | nDCG@10 | MRR@10 | identifier | howto | paraphrase |
|---|---|---|---|---|---|
| **production** | **0.546** | **0.620** | 0.616 | 0.579 | **0.444** |
| lexical only | 0.527 | 0.534 | **0.656** | **0.634** | 0.291 |
| semantic only | 0.379 | 0.409 | 0.388 | 0.454 | 0.296 |
| production without popularity/recency | 0.546 | 0.600 | 0.616 | 0.580 | 0.441 |

The type columns are nDCG@10. The held-out test split has not been scored.

What it says:

1. **Fusion is not yet clearly better than keyword search**: +0.019, interval [−0.066, +0.097]. It
   looks better on paraphrases and slightly worse on the other two types.
2. **Good semantic hits get buried.** For "add a timestamp to log entries" semantic has the answer at
   #1 and fusion puts it at #28. This is the under-weighting described in `docs/ranking.md`.
3. **Pages that mention a name outrank the file that defines it.** For 6 of 12 identifier queries the
   definition is at rank 5 to 9 in the keyword results.
4. **Popularity and recency change almost nothing** (−0.001 without them, interval [−0.007, +0.005]).
   These labels do not reward picking the better-known repo, so this is not evidence against them.
5. **Changelogs and zod do not dominate.** Changelogs are 4% of first-page results, and zod is 11%
   (it is 36% of the corpus). The worry came from the one-repo index.
6. **A similarity cut-off alone cannot detect "no answer".** The best cosine is 0.287 to 0.688 for real
   queries and 0.197 to 0.393 for hopeless ones, so the ranges overlap.
7. **Ceiling:** 89.8% of targets are retrieved by at least one side. The rest needs better retrieval.

## Tuning plan (decided before trying anything)

Try in this order. Each is one `Ranker` added to `report.ts`; change one thing at a time.

| # | Experiment | Aimed at | Needs a new capture |
|---|---|---|---|
| 1 | Scale cosine per query like BM25 (divide by the best hit) | finding 2 | no |
| 2 | Coarse lexical:semantic weights (70:30, 60:40, 50:50, 40:60, 30:70), on the winner of 1 | finding 2 | no |
| 3 | Reciprocal Rank Fusion, as a reference point from the literature | is the score-based formula worth it? | no |
| 4 | Keyword query also matches the file path | finding 3 | yes |
| 5 | Boost chunks that define the searched name (`class X`, `def x`, `func X`) | finding 3 | depends on design |
| 6 | "No good match" rule combining weak cosine with few matched words | finding 6 | no, but needs more no-answer queries |

**Adopt a change only if all of these hold:**
1. On dev, nDCG@10 goes up and the interval excludes 0.
2. No query type drops by more than 0.03.
3. Then, once, on the test split: the final choice is not worse than production.

If nothing passes, keep production and write that down. Between two that pass, take the simpler one.
Do not try dozens of weight values: with 36 queries, the best of many is mostly the luckiest.
After adopting one, raise `MIN_NDCG`, update the table above and `docs/ranking.md`.

## Tuning log

### 1. Fusion alone does not help (2026-12-19)

Experiments 1 to 3 of the plan, on the 2026-12-08 capture. None passes the rule:

| Ranking | nDCG@10 | vs production |
|---|---|---|
| production | 0.546 | |
| cosine scaled by the query's best (exp. 1) | 0.546 | ±0.000 [−0.053, +0.046] |
| same, best split 60:40 (exp. 2) | 0.559 | +0.013 [−0.017, +0.046] |
| Reciprocal Rank Fusion, k=60 (exp. 3) | 0.512 | −0.034 [−0.077, +0.009] |

Re-weighting cannot rescue a weak input: semantic search alone scores 0.379. So the next steps fix
the retrievers, and the weights are tuned last.

### 2. Keyword search: whole identifiers and definitions (2026-12-19)

Looking at where each labelled answer sat in each retriever's list showed the cause of finding 3:

- **The tokenizer cut at whitespace only.** In code a name is almost always glued to punctuation
  (`merge_contextvars(logger,`), so the whole name `merge_contextvars` was never indexed from code.
  It only existed where prose mentioned it, and docs beat the definition. Fix: cut at every
  character that cannot be part of an identifier, then split snake_case/camelCase as before.
  Alone this changed nothing measurable (production −0.008 [−0.041, +0.023]): now every *call*
  also matched the whole name, and files calling a function thirty times (benchmarks, examples)
  outranked its one definition.
- **The index now records the names each chunk defines** (`defines`, from `def`, `class`, `func`,
  `function`, `type`, `const x =` and similar; `services/ingestion-worker/src/symbols.py`). The
  keyword query adds an optional clause on that field. A first version matched any defined word
  and hurt paraphrases (0.444 → 0.376): "attach the same id to all logs of one **request**" boosted
  `def request(`. Requiring *every* query word to be a defined name in the chunk
  (`operator: "and"`) fixed that. This rule was chosen after seeing the dev results, so the
  held-out test split is what confirms it.

Result on a new capture (index `code_chunks_eval_v3`: same 3,900 chunks, re-analysed by
`python -m src.reindex`, no re-ingestion):

| Ranking | before | after | change [95% interval] | identifier | howto | paraphrase |
|---|---|---|---|---|---|---|
| production | 0.546 | **0.596** | +0.050 [−0.003, +0.107] | 0.616 → **0.787** | 0.579 → 0.564 | 0.444 → 0.438 |
| keyword only | 0.527 | 0.618 | **+0.091 [+0.019, +0.166]** | 0.656 → **0.893** | 0.634 → 0.635 | 0.291 → 0.325 |

Keyword search improved beyond noise. Production gained as much but its interval touches 0,
because semantic still carries 45% of the weight while scoring 0.379 alone. `MIN_NDCG` is now 0.59.

## Known weaknesses

- **Small:** 36 dev queries only detect large differences (roughly 0.08 or more).
- **No human judge yet:** Claude wrote the queries and labels, and ChatGPT reviewed the labels on
  2026-12-08 without seeing which queries our engine gets right or wrong. Each proposed change was checked
  against the source before re-scoring. Most were accepted (mainly grade 1 to 2, plus answers in other repos).
  Two were rejected: cobra guide sections that only link to the real page stay grade 1. Express got a
  worked example as its grade-2 answer instead of `app.use` internals. Two AI models can share blind spots.
- **Label noise:** the review moved production from 0.527 to 0.546 and keyword search from 0.507 to 0.527,
  and the first round of corrections had moved production by 0.03. Treat differences under 0.03 as noise.
- **Easy no-answer queries:** a text scan of the corpus found nothing that answers them, but most are far
  off-topic. Plausible developer questions these repos do not cover would be a harder test.
- **Slight tilt towards production:** targets were first chosen by searching the source. Then the top 5
  of *both* retrievers were reviewed with rank and source hidden to find missed answers. A few more were
  added after looking at production's worst queries. The later review (above) did not use our results. Labels are frozen for the tuning slice.
- **Unlabelled means wrong:** a good result nobody labelled scores 0.
- **Changelogs are never an answer** by convention, even when they mention the topic.

## Adding or changing queries

Write the query and find its answers by searching the source, *before* looking at our results. Give it at
least one grade-2 target. Put new queries in both splits. Then re-capture from the clean evaluation
corpus (a separate index and database, so dev data is never touched):

```powershell
$env:OPENSEARCH_INDEX = "code_chunks_eval_v3"
$env:POSTGRES_DSN = "postgresql://codesearch:codesearch_dev_only@localhost:5432/codesearch_eval"
pnpm --filter api eval:capture
```

After a mapping change, rebuild the index from the chunks already stored (same corpus, no GitHub):
`.venv\Scripts\python -m src.reindex --source code_chunks_eval --dest code_chunks_eval_v4` from
`services/ingestion-worker`, then capture against the new index.

To rebuild that corpus from scratch, create the database (`CREATE DATABASE codesearch_eval`) and run
`.venv-full\Scripts\python -m src.cli` from `services/ingestion-worker` with the same two variables. It
fetches each repo's latest code, so scores from a new corpus are not comparable with the table above:
re-measure production first.
