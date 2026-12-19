# CodeSearch

[![CI](https://github.com/Slay-MIT/codesearch/actions/workflows/ci.yml/badge.svg)](https://github.com/Slay-MIT/codesearch/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**Search open-source code by name or by meaning, and see why each result ranked where it did.**

Type `HTTPAdapter` and the class definition comes first, ahead of the files that only use it.
Type *"show a progress bar while a long task runs"* and you get `click.progressbar`, its examples and
the httpx guide to download progress bars. Every result shows its working: how much of its score came from the
keyword match, from meaning, from the repository's popularity and from how recently it was updated.

## Features

- **Keyword and meaning search in one box.** Exact names go through BM25 keyword search
  (OpenSearch); questions and paraphrases go through sentence embeddings (Postgres + pgvector).
  Both run on every query and their results are fused.
- **Built for code, not prose.** The keyword index understands `snake_case` and `camelCase`,
  and knows where each name is *defined*, so definitions beat call sites. Long files
  are embedded in windows the model reads in full, so the end of a function counts as much as its start.
- **Explainable ranking.** One score from four signals (keyword, meaning, popularity, recency),
  returned per result by the API and drawn as bars in the UI.
- **Filters and shareable links.** Narrow by language and repository; every search is a URL, and each
  result links to the exact lines on GitHub.
- **Degrades instead of failing.** If one store is down you still get the other side's results,
  clearly marked as partial. `/health` and `/ready` are ready for a load balancer or Kubernetes.
- **Quality is measured, not eyeballed.** A labelled query set scores every ranking change, and CI
  blocks changes that make search worse.

## Quick start

### With Docker (nothing else to install)

```bash
# 1. Index the 15 bundled repositories into fresh stores (once; about 10 minutes on a laptop CPU)
docker compose -f infra/docker/docker-compose.yml --profile worker run --rm worker
# 2. Start the search engine
docker compose -f infra/docker/docker-compose.yml --profile app up -d --build --wait
```

Open <http://localhost:3000>. The first command builds the worker image and starts OpenSearch and
Postgres; the second builds and starts the api and the web app, and returns once search is ready.
Index another public repository with `... run --rm worker src.cli --repo owner/name`.

### From source (for development)

You need Docker Desktop (for the stores), Node.js 20.9+ with pnpm, and Python 3.11.

```bash
docker compose -f infra/docker/docker-compose.yml up -d   # OpenSearch, Postgres + pgvector
pnpm install

# Index the 15 bundled repositories (one-off; no GitHub token needed)
cd services/ingestion-worker
python -m venv .venv-full
.venv-full/Scripts/pip install -r requirements-dev.txt     # on macOS/Linux: .venv-full/bin/pip
.venv-full/Scripts/python -m src.cli
cd ../..

pnpm --filter api dev    # terminal 1: API on http://localhost:3001
pnpm --filter web dev    # terminal 2: open http://localhost:3000
```

The full walkthrough (what each step does, what to try, how to check every feature, and
troubleshooting) is in [`docs/try-it.md`](docs/try-it.md).

## How it works

```
                    ┌──────────────┐  query   ┌──────────────────────────────────────────┐
  browser ────────▶ │   apps/web   │ ───────▶ │                 apps/api                 │
                    │   Next.js    │ ◀─────── │  NestJS: embed the query, run both       │
                    └──────────────┘ results  │  retrievers in parallel, fuse, explain   │
                                              └──────┬─────────────────────────┬─────────┘
                                                     │ BM25                    │ cosine
                                                     ▼                         ▼
                                              ┌─────────────┐          ┌─────────────────┐
                                              │ OpenSearch  │          │ Postgres +      │
                                              │ code-aware  │          │ pgvector        │
                                              │ keyword idx │          │ window vectors  │
                                              └─────────────┘          └─────────────────┘
                                                     ▲                         ▲
                                                     └───────────┬─────────────┘
                                                     ┌───────────┴─────────────┐
                                    GitHub ────────▶ │ services/ingestion-     │
                                    (archive)        │ worker (Python): chunk, │
                                                     │ find definitions, embed │
                                                     └─────────────────────────┘
```

| Component | Stack | Responsibility |
|---|---|---|
| `apps/web` | Next.js 16, React 19, Tailwind | Server-rendered search page, filters, "why it ranked here" bars |
| `apps/api` | NestJS 11, TypeScript | Query validation, parallel retrieval, rank fusion, health and readiness |
| `services/ingestion-worker` | Python | Downloads each repo as one archive, chunks code and docs, extracts defined names, embeds |
| Keyword index | OpenSearch 2 | BM25 with a code-aware analyzer and a `defines` field |
| Vector store | Postgres 16 + pgvector | 384-dimension embeddings (all-MiniLM-L6-v2), several windows per chunk |
| Packaging | Docker, Compose | One image each for api (model baked in), web (standalone Next.js) and worker; Compose runs the whole stack |
| CI | GitHub Actions | Lint, typecheck, unit, integration (real OpenSearch and Postgres), browser test, the full stack from the Docker images, Gitleaks, CodeQL |

The API embeds queries in-process with the same model the worker uses (its ONNX export), so no
separate model server is needed.

## Ranking

Each candidate from either retriever gets four signals, each normalised to [0, 1]:

1. **Keyword**: BM25 relevance from OpenSearch
2. **Meaning**: cosine similarity between the query and the chunk's best-matching window
3. **Popularity**: log-scaled repository stars
4. **Recency**: exponential decay on the repository's last push

```
score = 0.35 * keyword + 0.45 * meaning + 0.10 * popularity + 0.10 * recency
```

How each signal is normalised, why the weights are what they are, and the alternatives that were
measured and rejected (Reciprocal Rank Fusion, min-max scaling): [`docs/ranking.md`](docs/ranking.md).

## Search quality

60 labelled queries over the 15 bundled repositories: exact names (`HTTPAdapter`), how-to questions
("show a progress bar") and paraphrases ("don't block the app when the log output is slow"). 36 are
used for tuning; 24 are held out and scored once. The metric is nDCG@10 (1.0 = the ideal first page),
with 95% bootstrap confidence intervals.

| nDCG@10 | before tuning | now | change [95% interval] |
|---|---|---|---|
| Tuning queries (36) | 0.546 | **0.653** | +0.107 [+0.018, +0.202] |
| **Held-out queries (24)** | 0.533 | **0.614** | **+0.081 [+0.016, +0.161]** |

Exact-name queries on the held-out set score 0.937. A CI test fails any change that drops the
tuning score below 0.65. Known weak spot: for some paraphrased questions, keyword search alone still
does slightly better than the hybrid (0.628 vs 0.614 overall on held-out queries); query-aware
weighting is on the roadmap. Method and every experiment, including the ones that failed:
[`docs/ranking-evaluation.md`](docs/ranking-evaluation.md).

## API

| Endpoint | What it returns |
|---|---|
| `GET /search?q=&language=&repo=&limit=` | Fused results, each with `score` and a `breakdown` (signals, contributions, raw scores, which retrievers matched). `degraded` lists a retriever that was down. `limit` 1–100, default 10. |
| `GET /search/facets` | Languages and repositories in the index, with chunk counts (fills the UI's filters) |
| `GET /health` | Liveness: the process is up. Never checks dependencies. |
| `GET /ready` | Readiness: OpenSearch, Postgres and the embedding model, each with a 5 s timeout. 503 with a report if any fails. |
| `GET /search/lexical`, `GET /search/semantic` | Debug views of one retriever's raw results, same parameters |

`language` is a file extension (`py`, `ts`, `go`, `md`); `repo` is `owner/name`. Invalid input
returns 400. `/search` returns 502 only when both stores are down.

## Configuration

| Variable | Used by | Default (matches the Docker Compose file) |
|---|---|---|
| `PORT` | api | `3001` |
| `OPENSEARCH_HOST` | api, worker | `http://localhost:9200` |
| `OPENSEARCH_INDEX` | api, worker | `code_chunks` |
| `POSTGRES_DSN` | api, worker | `postgresql://codesearch:codesearch_dev_only@localhost:5432/codesearch` |
| `API_URL` | web (server-side only) | `http://localhost:3001` |
| `GITHUB_TOKEN` | worker, optional | none: 60 GitHub requests an hour, and each repo costs 2 |

The defaults are for local development only. The API validates its configuration at startup and
refuses to start with a clear message if a value is malformed.

## Indexed repositories

Python: psf/requests, pallets/click, encode/httpx, hynek/structlog, kennethreitz/records.
JavaScript/TypeScript: expressjs/express, sindresorhus/p-limit, colinhacks/zod,
typestack/class-validator, typestack/class-transformer.
Go: spf13/cobra, go-chi/chi, gorilla/mux, julienschmidt/httprouter, rs/zerolog.

Add any public repository with `python -m src.cli --repo owner/name` (or list it in
`services/ingestion-worker/config/repos.yaml`). `--dry-run` shows the file count and GitHub request
cost first, without downloading anything.

## Development

```bash
pnpm lint; pnpm typecheck; pnpm test          # api + web unit tests, no services needed
RUN_INTEGRATION=1 pnpm test                   # + real OpenSearch/Postgres and the real model
pnpm --filter web e2e                         # browser test against a fake api
pnpm --filter api eval                        # ranking quality on the labelled queries, offline
cd services/ingestion-worker && python -m pytest tests -q
```

Design notes: [`docs/tech-stack.md`](docs/tech-stack.md) (every technology choice and its
alternatives), [`docs/ranking.md`](docs/ranking.md), [`docs/ranking-evaluation.md`](docs/ranking-evaluation.md),
[`docs/hosting-options.md`](docs/hosting-options.md).

## Roadmap

- Public hosted instance
- Index any public repository on demand from the UI, with job status
- Incremental re-indexing: re-embed only changed files and drop deleted code
- Approximate vector index (HNSW) for larger corpora
- Query-aware weighting (keyword-heavy for names, meaning-heavy for sentences)
- Result caching

Build order and status: [`docs/roadmap.md`](docs/roadmap.md).

## License

[MIT](LICENSE)
