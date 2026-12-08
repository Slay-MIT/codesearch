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
| Cache | Redis | Query result cache, ingestion job queue |
| `infra/terraform` | Terraform → Azure (AKS) | Modular IaC, mirrors production cloud-platform patterns |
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

## Local development

```bash
docker compose -f infra/docker/docker-compose.yml up -d
pnpm install
pnpm --filter api dev
pnpm --filter web dev
```

## Status

In progress. Built: ingestion pipeline (15-repo corpus, one archive download per repo, `--dry-run`
quota check), lexical and semantic retrieval, rank fusion, `GET /search` (with graceful
degradation), `GET /ready`, and the web UI (search page with the "why it ranked here"
breakdown, language/repo filters, a browser smoke test), over a 15-repo corpus (3,914 chunks)
indexed in both stores, with CI running the unit, integration (real OpenSearch and pgvector) and
browser tests. Ranking quality is measured on labelled queries (`docs/ranking-evaluation.md`). Next:
tuning the ranking against that baseline, indexing any public repo on demand, then deployment.
Checklist and build order: `docs/roadmap.md`; current details:
`CLAUDE.md`.

## License

MIT
