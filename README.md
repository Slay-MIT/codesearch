# CodeSearch

A hybrid (lexical + semantic) search engine over open-source code and documentation,
with a custom rank-fusion layer that combines keyword relevance, semantic similarity,
repository popularity, and recency.

## Why this exists

Most "search engine" portfolio projects wrap a single vector DB call and call it a day.
CodeSearch instead treats ranking as the actual engineering problem: two independent
retrieval paths (BM25 lexical, embedding-based semantic) are fused and re-ranked by a
transparent, tunable scoring function — and every query response includes a breakdown
of *why* a result ranked where it did.

## Architecture

```
┌─────────────┐     ┌──────────────┐     ┌────────────────────┐
│  apps/web   │────▶│   apps/api   │────▶│  OpenSearch (BM25)  │
│  (Next.js)  │     │  (NestJS)    │────▶│  Postgres+pgvector  │
└─────────────┘     └──────┬───────┘     └────────────────────┘
                            │                        ▲
                            ▼                        │
                        ┌───────┐           ┌─────────────────────┐
                        │ Redis │           │ ingestion-worker     │
                        │ cache │           │ (Python) — chunks,   │
                        └───────┘           │ embeds, indexes repos│
                                             └─────────────────────┘
```

| Component | Stack | Responsibility |
|---|---|---|
| `apps/web` | Next.js, TypeScript, Tailwind | Search UI, filters, ranking-explanation badges |
| `apps/api` | Node.js, NestJS, TypeScript | Query parsing, parallel retrieval, rank fusion, caching |
| `services/ingestion-worker` | Python | Pulls repos via GitHub API, chunks code/docs, generates embeddings |
| Lexical index | OpenSearch | BM25 keyword search |
| Vector index | Postgres + pgvector | Semantic similarity search |
| Cache | Redis | Query result cache, ingestion job queue *(planned)* |
| `infra/terraform` | Terraform → Azure (AKS) | Modular IaC, mirrors production cloud-platform patterns *(planned)* |
| `.github/workflows` | GitHub Actions | lint → typecheck → unit → integration → e2e → security scan → build → deploy |

## Ranking algorithm (the differentiator)

Final score for a candidate document is a weighted fusion of:

1. **Lexical score** — BM25 relevance from OpenSearch, normalized to [0, 1]
2. **Semantic score** — cosine similarity between query embedding and document embedding
3. **Popularity signal** — log-scaled repo star count
4. **Recency decay** — exponential decay on last-commit timestamp

```
final_score = w1*lexical + w2*semantic + w3*popularity + w4*recency
```

Weights are configurable (`apps/api/src/ranking/`). How each signal is normalised, why
the weights are what they are, the alternatives rejected (RRF, min-max) and the known
limitations measured on real data: [`docs/ranking.md`](docs/ranking.md).

The two retrievers are tuned for code:

- **Keyword search knows where a name is defined.** Text is cut at every character that cannot be
  part of an identifier, so `merge_contextvars(logger)` indexes the whole name, and `RateLimiter`
  also matches "rate limiter". At index time the worker records the names each chunk *defines*
  (`def`, `class`, `func`, `function`, `type`, ...), and the query rewards that chunk, so the
  definition beats files that only call the function.
- **Semantic search reads the whole chunk.** The embedding model reads 256 word-pieces and the typical
  chunk is ~560, so each chunk is embedded as windows of whole lines and scores as its best window.

## Search quality (measured, not eyeballed)

60 labelled queries over 15 repos: exact names (`HTTPAdapter`), how-to questions ("show a progress
bar") and paraphrases ("don't block the app when the log output is slow"). 36 were used for tuning, and
24 were held out and scored once at the end. The metric is nDCG@10 (1.0 = the ideal first page), with
95% bootstrap intervals. Method, every experiment (including the ones that failed) and known weaknesses:
[`docs/ranking-evaluation.md`](docs/ranking-evaluation.md).

| nDCG@10 | before tuning | after | change [95% interval] |
|---|---|---|---|
| Tuning queries (36) | 0.546 | **0.653** | +0.107 [+0.018, +0.202] |
| **Held-out queries (24)** | 0.533 | **0.614** | **+0.081 [+0.016, +0.161]** |

Exact-name queries on the held-out set: 0.937. Both gains came from retrieval; re-weighting the fusion
formula and Reciprocal Rank Fusion were measured and did not help. A CI test fails any change that
drops the score below 0.65. Open: on held-out queries hybrid does not yet beat keyword search alone
(0.614 vs 0.628). Query-dependent weights are the next experiment.

## Local development

```bash
docker compose -f infra/docker/docker-compose.yml up -d
pnpm install
pnpm --filter api dev
pnpm --filter web dev
```

## Status

In progress. Built: ingestion pipeline (15-repo corpus, one archive download per repo, `--dry-run`
quota check, `reindex`/`reembed` tools that rebuild either store from the stored chunks), lexical and
semantic retrieval, rank fusion, `GET /search` (with graceful degradation), `GET /ready`, the web UI
(search page with the "why it ranked here" breakdown, language/repo filters, a browser smoke test),
and a ranking evaluation that drove the tuning above. CI runs unit, integration (real OpenSearch and
pgvector) and browser tests, plus Gitleaks and CodeQL. Next: Docker images, a free public deployment
(options compared in [`docs/hosting-options.md`](docs/hosting-options.md)), load-test numbers, then
indexing any public repo on demand.
Checklist and build order: `docs/roadmap.md`; current details:
`CLAUDE.md`.

## License

MIT
