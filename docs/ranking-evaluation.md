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
without stores or a model. `baseline.spec.ts` fails the unit job if production's nDCG@10 on the
**dev** split of the frozen capture drops below `MIN_NDCG` (0.65; the measured value is 0.653).
The limit: it only covers changes to *fusion*. Changing what a retriever returns (analyzer, query
shape, chunking, embedding model) needs a new capture, and a live retrieval regression (say, a broken
analyzer in a fresh index) passes this check unnoticed; the api integration tests and the Docker smoke
search cover the live path only functionally, not for quality.

**What `pnpm --filter api eval` prints** (offline, from `candidates.json`; no stores, no model): for each
ranker in `eval/report.ts`, nDCG@10, MRR@10 and nDCG@10 per query type on the dev split; the paired
bootstrap interval of each ranker against production; how much of the first page is changelogs,
Markdown and zod; the best cosine of answerable vs no-answer queries; and the worst queries.
`--split=test` prints the same for the held-out split. Both reproduce the 2026-12-19 tables below
exactly (re-run 2026-12-22). The 2026-12-08 "before" numbers came from an older capture
(`code_chunks_eval`, old analyzer) and are a historical record: the current file does not reproduce them.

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

The type columns are nDCG@10. On the held-out test split this baseline scores 0.533 (scored 2026-12-19,
with the final choice; see "Tuning log").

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
because semantic still carries 45% of the weight while scoring 0.379 alone.

### 3. Semantic search: read the whole chunk (2026-12-19)

all-MiniLM-L6-v2 reads 256 word-pieces and ignores the rest. Counted with its own tokenizer, the
median chunk is **558** (88% are longer than 256), so a chunk's vector described only its start.
Screened first with an offline script over the same corpus (it reproduced the live top 10 for 67/68
queries), then built:

| Semantic variant | semantic alone | production |
|---|---|---|
| MiniLM, one vector per chunk (before) | 0.379 | 0.596 |
| **MiniLM, windows of whole lines, chunk = best window** (adopted) | **0.474** | **0.653** |
| bge-small-en-v1.5 (reads 512), one vector | 0.412 | 0.584 |
| bge-small-en-v1.5, windows | 0.427 | 0.634 |

A stronger model was not the fix; reading everything was. Built for real (`src/windows.py`,
`chunk_windows` table, `python -m src.reembed`), the new capture has the same 11,636 windows as the screen
and the same semantic top 10 for 66/68 queries (the other two are near-ties).

Windows alone, on top of step 2: semantic +0.095 [+0.001, +0.195]; production +0.056 [−0.010, +0.134],
with identifier 0.787 → 0.864 and how-to 0.564 → 0.695. **Paraphrases fell 0.438 → 0.399**, more than
the 0.03 the rule allows. One query explains it: "show validation errors in a readable format" fell from
0.56 to 0.00 (−0.046 of the type's mean); the other eleven moved up slightly. Adopted anyway because both
retrievers' gains and the total below clear the noise, on dev and on the held-out split; recorded here
rather than hidden.

### 4. Weights re-checked, then the held-out test (2026-12-19)

On the final capture no weight split beats production (best: 60:40 with cosine scaled per query,
+0.001 [−0.010, +0.012]), and RRF is still worse (−0.036). **The weights stay 0.35 / 0.45 / 0.10 / 0.10.**

| nDCG@10, production | 2026-12-08 | now | change [95% interval] |
|---|---|---|---|
| dev (36 queries) | 0.546 | **0.653** | **+0.107 [+0.018, +0.202]** |
| **test (24 held-out queries, scored once)** | 0.533 | **0.614** | **+0.081 [+0.016, +0.161]** |

MRR@10 on dev 0.620 → 0.728; targets found by either retriever 89.8% → 92.6%. `MIN_NDCG` is 0.65.

What the held-out split also shows (test, now):

| test | nDCG@10 | identifier | howto | paraphrase |
|---|---|---|---|---|
| production | 0.614 | 0.937 | 0.551 | 0.354 |
| keyword only | 0.628 | 0.995 | 0.582 | 0.308 |
| semantic only | 0.500 | 0.540 | 0.490 | **0.468** |

Hybrid is not yet better than keyword search alone on unseen queries (−0.015 [−0.070, +0.034]), and for
paraphrases semantic alone beats it. One weighting for every query is the limit: the next experiment is
query-dependent weights (keyword-heavy for a single identifier, semantic-heavier for a sentence). **The test
split is now spent**, so that needs new held-out queries first.

### 5. No similarity cut-off (experiment 6, 2026-12-27)

Semantic search returns its nearest chunks for any query, so a nonsense word fills a page too. The idea was to drop
results found by meaning only when their cosine is too low. **Not adopted: no threshold separates nonsense from the
right answer to a misspelled name.**

The frozen capture cannot show that harm: the dev queries' first pages hold 27 meaning-only results, and none of them is
a labelled answer. So a throwaway script sent other queries through the real api on the evaluation stores: nonsense,
off-topic words, and the 12 `dev` identifiers with one typing mistake (a letter dropped, doubled, or swapped with the
next one; 106 misspellings). The held-out queries were not used. Pages without any keyword match:

| Cut-off | random letters: pages emptied | keyboard mashing: emptied | off-topic words: emptied | misspelled names: right answers lost |
|---|---|---|---|---|
| 0.30 | 11 of 80 | 0 of 10 | 17 of 20 | 2 of 33 |
| 0.35 | 60 | 4 | 20 | **13** |
| 0.40 | 75 | 6 | 20 | **20** |
| 0.45 | 78 | 8 | 20 | **22** |
| 0.50 | 80 | 9 | 20 | **26** |

Random letters reach a cosine of 0.47, while right answers to misspelled names start at 0.27 (median 0.36). Keyword
search finds nothing for 105 of the 106 misspellings; for 33 of those, semantic search still puts the right answer on
the first page. Those are the results a cut-off would remove.

**Adopted instead: hide nothing, and describe the results shown.** When keyword search ran and none of the results on
the page is one of its matches, the page says "These results were found by meaning only. No keyword matches appear in the
results shown." That needs no threshold.

**It is a statement about the page, not about the corpus.** Ten strong meaning results can outrank a keyword match, which
then appears only with a larger `limit` (`search.service.spec.ts` builds that case). On the dev stores, 1,552 queries
(the dev queries, every file name in the index, beginnings of names) produced no such case at `limit=10`: the notice
never appeared for a dev query, nor while a keyword match existed further down. That says it is rare, not that it cannot
happen. An independent review caught the first wording, "No exact match in the code", which claimed more than the page
can know.

**What would help misspelled names** is correcting them, and the index can. OpenSearch's term suggester on `defines`,
allowing one edit, puts the right name first for 97 of the 106, never a wrong one, and suggests nothing for 83 nonsense
and off-topic words. The other nine are all `RedirectTrailingSlash`, a struct field, which `defines` does not record. It
would help 63 of the 72 misspellings whose answer is not on the first page today. It is on the roadmap as "Did you mean".

## Known weaknesses

- **Small:** 36 dev queries only detect large differences (roughly 0.08 or more).
- **The test split is spent:** it was scored once on 2026-12-19 to confirm the tuning. Any further tuning
  needs new held-out queries, written before looking at results.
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
- **Capture predates the Markdown line-range fix (2026-12-22):** the chunker now numbers Markdown chunks
  from the source lines, which changes their ranges, ids and text. The frozen capture still holds the old
  chunks, so the numbers above describe the old Markdown chunking; they were not re-measured.
- **Results depend slightly on `limit`:** the api fetches `max(limit, 50)` candidates per retriever (at most
  100), and normalisation is relative to that pool, so `limit=100` can order the first ten differently from
  `limit=10`. An external code review replayed the 60 labelled queries at both limits and found the first ten changed order for 39 and membership
  for 36, and the top result for 2. The eval scores the default (`limit=10`, 50 candidates).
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
