# CodeSearch

[![CI](https://github.com/Slay-MIT/codesearch/actions/workflows/ci.yml/badge.svg)](https://github.com/Slay-MIT/codesearch/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**Search open-source code by name or by meaning, and see why each result ranked where it did.**

Keyword search is precise for exact names like `HTTPAdapter` but can struggle with *"retry failed HTTP
requests"* when the code uses different words (`max_retries`, `Retry`); embedding search copes better
with the second but blurs exact names. CodeSearch runs both on every query over a fixed corpus of 15 open-source
repositories (Python, JavaScript, TypeScript, Go), fuses the two lists with a custom ranking layer, and
shows each result's score broken down into its signals.

![Three searches in the web app. HTTPAdapter: the class definition in psf/requests ranks first, with the matching line flagged and bars showing the keyword, meaning, recency and popularity shares of its score. A plain-English question: the progress-bar guide of httpx. middleware, filtered to Go: gorilla/mux](docs/images/search-demo.gif)

- **An exact name:** in the indexed corpus, `HTTPAdapter` ranks the chunk of `psf/requests`
  `adapters.py` that defines `class HTTPAdapter(BaseAdapter)` first, with the definition line flagged
  ([screenshot](docs/images/search-identifier.png)).
- **A question:** *"show a progress bar while a long task runs"* returns the httpx progress-bar guide,
  `click`'s `progressbar` implementation and its example, though none of them uses that sentence
  ([screenshot](docs/images/search-natural-language.png)).

## Features

- **Keyword and meaning search in one box.** Exact names go through BM25 keyword search
  (OpenSearch); questions and paraphrases go through sentence embeddings (Postgres + pgvector).
  Both run on every query and their results are fused.
- **Built for code, not prose.** The keyword index understands `snake_case` and `camelCase`,
  and knows where each name is *defined*, so definitions get a ranking boost over call sites (a boost,
  not a guarantee that a definition is always first). Long files
  are embedded in windows the model reads in full, so the end of a function counts as much as its start.
- **Explainable ranking.** One score from four signals (keyword, meaning, popularity, recency),
  returned per result by the API and drawn as bars in the UI. When none of the results shown is a keyword match, the page says they were found by meaning only.
- **Readable results.** Code previews carry the file's own line numbers, flag lines that contain an
  identifier from the query, and expand in place to the whole chunk (keyboard accessible, no page reload).
- **Filters and shareable links.** Narrow by language and repository; every search is a URL (Back
  works), and each result links to its lines on GitHub. Filter options load alongside the search and
  never delay the results.
- **Degrades instead of failing.** If one store is down you still get the other side's results,
  clearly marked as partial; if the api is down or still starting, the page says so and keeps trying by
  itself. `/health` is liveness, `/ready` checks every dependency.
- **Fast on small hardware.** On 1 CPU and 512 MB the api answers 50 searches a second, 95% of them within
  15 ms ([how it was measured](#performance)).
- **Quality is measured, not eyeballed.** 60 labelled queries score ranking changes offline, and a
  unit test fails if fusion quality on the frozen candidate set drops below its floor.

## Quick start

### With Docker (nothing else to install)

```bash
# 1. Index the 15 bundled repositories into fresh stores (once; about 10 minutes on a laptop CPU)
docker compose -f infra/docker/docker-compose.yml --profile worker run --rm worker
# 2. Start the search engine
docker compose -f infra/docker/docker-compose.yml --profile app up -d --build --wait
```

Open <http://localhost:3000>. The first command builds the worker image and starts OpenSearch and
Postgres; the second builds and starts the api and the web app, and returns once search is ready
(`--wait` blocks on the api's `/ready`). Stop with
`docker compose -f infra/docker/docker-compose.yml --profile app stop api web`; `docker compose ... down`
stops everything and keeps the data (only `down -v` deletes it). Ports 3000, 3001, 5432, 9200 and 6379
must be free.

### From source (for development)

You need Docker Desktop (for the stores), Node.js 20.9+ with pnpm, and Python 3.11.

```bash
docker compose -f infra/docker/docker-compose.yml up -d   # OpenSearch, Postgres + pgvector
pnpm install

# Index the 15 bundled repositories (one-off; no GitHub token needed)
cd services/ingestion-worker
python -m venv .venv-full
# macOS/Linux (PowerShell: use .venv-full\Scripts\pip and .venv-full\Scripts\python)
.venv-full/bin/pip install -r requirements-dev.txt
.venv-full/bin/python -m src.cli
cd ../..

pnpm --filter api dev    # terminal 1: API on http://localhost:3001
pnpm --filter web dev    # terminal 2: open http://localhost:3000
```

The full walkthrough (what each step does, what to try, how to check every feature, and
troubleshooting) is in [`docs/try-it.md`](docs/try-it.md).

### On free hosting

[`docs/deploy.md`](docs/deploy.md) puts a public, read-only instance online with four free plans: web on Vercel,
api on Render (from [`render.yaml`](render.yaml)), Postgres on Neon and OpenSearch on Aiven.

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
| Keyword index | OpenSearch 2 or 3 | BM25 with a code-aware analyzer and a `defines` field |
| Vector store | Postgres 16 or 18 + pgvector | 384-dimension embeddings (all-MiniLM-L6-v2), several windows per chunk |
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

60 labelled queries over the 15 bundled repositories, 20 each of exact names (`HTTPAdapter`), how-to
questions ("show a progress bar") and paraphrases ("don't block the app when the log output is slow"),
plus 8 with no answer in the corpus. 36 are used for tuning; 24 are held out and were scored once.
The metric is nDCG@10: how close the first page is to the ideal order (1.0 = ideal). It is a ranking
score, not a percentage of correct answers. Intervals are 95% paired-bootstrap intervals over queries.

Retrieval fixes (code-aware tokenizer, definition boosting, multi-window embeddings) against the
previous version of the hybrid engine:

| nDCG@10, hybrid | previous version | now | change [95% interval] |
|---|---|---|---|
| Tuning queries (36) | 0.546 | **0.653** | +0.107 [+0.018, +0.202] |
| **Held-out queries (24)** | 0.533 | **0.614** | **+0.081 [+0.016, +0.161]** |

The hybrid against each retriever alone, on the held-out queries:

| Held-out nDCG@10 | all | exact names | how-to | paraphrases |
|---|---|---|---|---|
| Hybrid (production) | 0.614 | 0.937 | 0.551 | 0.354 |
| Keyword only (BM25) | **0.628** | **0.995** | **0.582** | 0.308 |
| Semantic only | 0.500 | 0.540 | 0.490 | **0.468** |

On unseen queries the hybrid does **not** beat keyword search overall (−0.015, interval [−0.070, +0.034],
so the difference may be noise); it sits between the two retrievers on every query type, so it is never
the worst of the three, while keyword search is weakest on paraphrases and semantic search on exact names.
One fixed weighting for every query type is the limit; query-aware weighting is the next experiment.

Caveats: the queries and labels were written with AI assistance (Claude) and reviewed by a second AI
model (ChatGPT), not by independent human judges, and 24 held-out queries only detect large
differences. The scores replay a frozen capture of retriever output (`candidates.json`), so they
measure fusion; a live retrieval change needs a new capture. Method, every experiment (including the
failed ones) and all limitations: [`docs/ranking-evaluation.md`](docs/ranking-evaluation.md).

## Performance

A whole `GET /search` (embed the query, ask both stores, fuse, explain), with the api limited to 1 CPU and
512 MB like a small cloud instance. Requests arrive at a fixed rate whether or not earlier ones have finished:

| Searches per second | p50 | p95 | Failed |
|---|---|---|---|
| 20 | 13 ms | 15 ms | 0 of 201 |
| **50** | **12 ms** | **15 ms** | 0 of 500 |
| 110 (it starts to queue) | 14 ms | 216 ms | 0 of 1,101 |

Measured with k6 on one laptop, stores on the same machine, 3,914 chunks, so without internet latency. At 0.1 CPU,
what a free instance gets, it still answers 4 a second with a p95 of 191 ms. The largest gain came from a thread
setting, not from hardware: under a CPU limit the model runtime started a thread per *host* core and spent the
allowance waiting. One thread took p95 from 599 ms to 17 ms at one search a second.

Method, cold start, the limits of these numbers and how to reproduce them: [`docs/performance.md`](docs/performance.md).

## API

| Endpoint | What it returns |
|---|---|
| `GET /search?q=&language=&repo=&limit=` | Fused results, each with `score` and a `breakdown` (signals, contributions, raw scores, which retrievers matched). `degraded` lists a retriever that was down. `limit` 1–100, default 10. |
| `GET /search/facets` | Languages and repositories in the index, with chunk counts (fills the UI's filters) |
| `GET /health` | Liveness: the process is up. Never checks dependencies. |
| `GET /ready` | Readiness: OpenSearch, Postgres and the embedding model, each with a 5 s timeout. 503 if any fails, naming it; the reason goes to the api's log, because it can contain host and user names. |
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

`OPENSEARCH_HOST` can carry a login, as hosted services hand it out: `https://user:password@host:port`, with
special characters percent-encoded.

The defaults are for local development only. The API validates its configuration at startup and
refuses to start with a clear message if a value is malformed.

## Indexed repositories

Python: psf/requests, pallets/click, encode/httpx, hynek/structlog, kennethreitz/records.
JavaScript/TypeScript: expressjs/express, sindresorhus/p-limit, colinhacks/zod,
typestack/class-validator, typestack/class-transformer.
Go: spf13/cobra, go-chi/chi, gorilla/mux, julienschmidt/httprouter, rs/zerolog.

The corpus is whatever `services/ingestion-worker/config/repos.yaml` lists. `--repo owner/name` picks
from that list (it refuses unknown names, so a typo cannot index the wrong repository). To add one:

1. Add a line to `repos.yaml`, e.g. `- {owner: tj, name: commander.js, languages: [js]}`.
2. Check the cost: `python -m src.cli --repo tj/commander.js --dry-run` (from
   `services/ingestion-worker`; lists files and GitHub requests, writes nothing).
3. Index it: `python -m src.cli --repo tj/commander.js` (from source), or with Docker, rebuild the
   worker image, which copies `config/` in at build time:
   `docker compose -f infra/docker/docker-compose.yml --profile worker run --rm --build worker src.cli --repo tj/commander.js`.

Each repository costs 2 GitHub requests; without `GITHUB_TOKEN`, GitHub allows 60 an hour.

## Development

```bash
pnpm install --frozen-lockfile                # Node 20.9+, pnpm 9
pnpm lint; pnpm typecheck; pnpm test          # api + web unit tests, no services needed
pnpm --filter api eval                        # ranking quality on the labelled queries: offline, no Docker
pnpm --filter api eval --split=test           # the same on the held-out queries
pnpm --filter web exec playwright install chromium   # once
pnpm --filter web e2e                         # browser tests: production build against a fake api
RUN_INTEGRATION=1 pnpm test                   # + real OpenSearch/Postgres and the real model (stores up)

cd services/ingestion-worker
python -m venv .venv && .venv/bin/pip install -r requirements-integration.txt   # Windows: .venv\Scripts\...
.venv/bin/python -m pytest tests -q           # unit; integration tests need RUN_INTEGRATION=1
```

In PowerShell, set the flag with `$env:RUN_INTEGRATION="1"`. The browser tests use a fake api: they
check the UI, not retrieval quality.

**Run integration tests against a disposable database.** They use the stores named by `OPENSEARCH_HOST`
and `POSTGRES_DSN`. Rows are written under unique repository names and deleted afterwards, the
OpenSearch tests use a uniquely named scratch index that is dropped, and one worker test uses a
throwaway Postgres schema that is dropped. But the Postgres tests also run the worker's idempotent
schema setup against the configured database's shared `code_chunks` and `chunk_windows` tables:
`CREATE EXTENSION/TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS` and
`ALTER COLUMN embedding DROP NOT NULL`. Nothing is dropped, but those statements do alter your real tables
if they are in that database, so do not point the tests at data you care about:

```bash
docker exec codesearch-postgres psql -U codesearch -d postgres -c "CREATE DATABASE codesearch_it"
export POSTGRES_DSN=postgresql://codesearch:codesearch_dev_only@localhost:5432/codesearch_it   # PowerShell: $env:POSTGRES_DSN="..."
RUN_INTEGRATION=1 pnpm --filter api test        # and the worker's tests/integration, same variables
docker exec codesearch-postgres psql -U codesearch -d postgres -c "DROP DATABASE codesearch_it"
```

(Run this way on 2026-12-22: 6 api and 15 worker Postgres integration tests passed, the tables were
created empty, and the dev database was not touched.)

Design notes: [`docs/tech-stack.md`](docs/tech-stack.md) (every technology choice and its
alternatives), [`docs/ranking.md`](docs/ranking.md), [`docs/ranking-evaluation.md`](docs/ranking-evaluation.md),
[`docs/hosting-options.md`](docs/hosting-options.md), [`docs/performance.md`](docs/performance.md).

## Known limitations

- **Fixed corpus.** Repositories are added through `repos.yaml` and a worker run, not from the UI.
- **Re-indexing never deletes.** Chunk ids come from repository, path and line range, so a file that
  shrinks, moves or disappears upstream leaves its old chunks searchable until the stores are rebuilt.
- **The two stores are written separately.** If the OpenSearch write fails after the Postgres one, a
  chunk can exist on one side only until the next successful run (it is then found by one retriever).
- **GitHub links follow the default branch.** The index does not record the commit it read, so links
  use `blob/HEAD` and lines can drift if the file changed since indexing.
- **Readiness is all-or-nothing.** `/ready` fails if either store is down, although `/search` still
  serves partial results; behind readiness-based routing the fallback is not reachable.
- **Exact vector search.** pgvector scans every window (fine at ~12k windows); an approximate index
  (HNSW) would need measuring against exact results first.
- **Results depend slightly on `limit`**, because scores are normalised within the candidate pool
  (`max(limit, 50)` per retriever).
- **Nonsense still gets results.** Semantic search returns the closest chunks for any free-text query. The page says
  when none of the results shown is a keyword match, but does not hide them: a similarity cut-off would also hide right
  answers to misspelled names ([measured](docs/ranking-evaluation.md)). The note describes only the results on the page;
  a keyword match can rank below them.
- **No stemming:** `request` and `requests` are different keywords; semantic search usually covers it.
- **Markdown line ranges** were fixed on 2026-12-22. Stores indexed before that keep the old ranges
  (sometimes a few lines off; the UI then shows Markdown previews without line numbers) until rebuilt
  into fresh stores.

## Roadmap

- Public hosted instance (read-only, over the bundled corpus); the setup is ready in [`docs/deploy.md`](docs/deploy.md)
- Incremental re-indexing that also removes deleted code, with the indexed commit stored per chunk
- Query-aware weighting (keyword-heavy for names, meaning-heavy for sentences), measured on new
  held-out queries
- Approximate vector index (HNSW), evaluated against exact search

Build order and status: [`docs/roadmap.md`](docs/roadmap.md).

## License

[MIT](LICENSE)
