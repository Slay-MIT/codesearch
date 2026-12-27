# CodeSearch — project context

Hybrid (lexical + semantic) search engine over open-source code/docs, with a
custom rank-fusion layer. Architecture, ranking formula, stack: `README.md`.
Build order + checklist: `docs/roadmap.md` (check before starting, update as
items complete). Why decisions were made: `docs/session-handoff.md`.
**Tech stack + why each choice, per roadmap item: `docs/tech-stack.md`. When you
 finish a roadmap item, add/update its section there (what, why, alternatives).**

**Repo:** https://github.com/Slay-MIT/codesearch

## Current status (update this section as you go)

How to run everything locally, end to end, with a checklist of what to try: `docs/try-it.md`.
**Starting a new session? Read `docs/continue.md` first** (state, setup checks,
remaining steps with model + time for each, session plan).

`services/ingestion-worker` (Python) — 170 unit + 15 integration tests passing (2026-12-27). `chunk_markdown` numbers chunks from the source lines since 2026-12-22 (dev and
eval stores still hold the old Markdown ranges):
- `config.py`, `chunker.py`, `github_fetcher.py` (`iter_files`: content from one
  repo archive, 2 requests per repo in total; `list_files`: tree only, for `--dry-run`;
  also `get_repo_metadata`:
  stars + `pushed_at`, cached with the default-branch call; `get_rate_limit`;
  `is_excluded` for path filtering), `plan.py` (`--dry-run`: files + GitHub
  request cost vs remaining quota, no stores needed), `models.py`
  (`ChunkRecord` incl. `stars`/`pushed_at`, deterministic `chunk_id`),
  `embedder.py`, `opensearch_writer.py` (code-aware analyzer + `defines` field),
  `symbols.py` (names a chunk defines: `def`/`class`/`func`/`function`/`type`/...),
  `reindex.py` (`python -m src.reindex --source A --dest B`: rebuild an index with the
  current mapping from the chunks already stored; no GitHub, no re-embedding),
  `vector_store.py` (pgvector: chunk text in `code_chunks`, vectors in `chunk_windows`),
  `windows.py` (split a chunk into windows of whole lines the model reads in full),
  `reembed.py` (`python -m src.reembed`: refill `chunk_windows` from the stored chunks;
  no GitHub, OpenSearch untouched; needs `.venv-full`)
- `pipeline.py` — fetch→chunk→embed→write both stores; collaborators injected
- `cli.py` — `python -m src.cli [--repo OWNER/NAME] [--max-files N] [--dry-run]`;
  exit codes 0 ok / 1 repos failed / 2 bad config / 3 rate-limited (or, with
  `--dry-run`, quota too small)
- `config/repos.yaml` — 15 repos (Python/JS/TS/Go; popular, obscure, stale,
  fresh). **Ingested 2026-12-07**: both stores hold the same 3914 chunks over all
  15 repos (8.4 min; zod alone is 36%, markdown 25%: expect them to dominate until
  ranking is tuned). Re-running needs no token (30 requests) and is
  idempotent, but never deletes: 15 of those chunks are zod symlink duplicates that the
  worker no longer produces.

`apps/api` (NestJS 11) — 213 unit + 28 integration tests passing: validated
config (`APP_CONFIG`, fails fast at boot), `GET /health` (liveness only),
`GET /ready` (`health/`: OpenSearch index + Postgres + embedding-model warm-up,
per-check 5 s timeout, 503 naming the failing check, the reason only in the log; Redis deliberately excluded),
`common/error-reason.ts` (an error in words, with `fetch`'s hidden `cause`),
`retrieval/` (ports in `types.ts`; `opensearch-http.ts` = the only place that talks to OpenSearch (login from the
URL into a header, one error path); `pg-pool.ts` = the only place that creates a Postgres pool (survives closed idle
connections); `OpenSearchLexicalRetriever`, native `fetch`, no SDK; `TransformersQueryEmbedder`, which runs the ONNX model in-process
and loads it on the first query; `PgvectorSemanticRetriever`, `pg` Pool, cosine), `search/`
(DEBUG endpoints `GET /search/lexical` (raw BM25) and `GET /search/semantic`
(cosine `similarity`); `GET /search/facets` = the languages and repos in the index, for
the UI's dropdowns; shared param validation; any `RetrievalError` → 502; `main.ts` warms
the embedding model right after `listen()`, fire-and-forget),
`ranking/` (pure `fuse(lexical, semantic, {limit, now, weights})`: union by
chunkId, 4 normalised signals, weighted sum, per-result breakdown;
`docs/ranking.md` explains every choice), and `GET /search` (`SearchService`:
retrievers in parallel via `allSettled`, `fuse`, `degraded` flag if one side is
down, 502 only if both are). `eval/` measures ranking quality offline: labelled queries, a frozen
capture of both retrievers' hits (`candidates.json`), and a floor in the unit tests (`MIN_NDCG` 0.65).
Tuned 2026-12-19 (`docs/ranking-evaluation.md`, "Tuning log"): nDCG@10 dev 0.546 -> 0.653, held-out test
0.533 -> 0.614, both beyond noise; the fusion weights are unchanged, the gains are retrieval fixes. The test
split is now spent: further tuning needs new held-out queries.

`apps/web` (Next 16, React 19, Tailwind 4) — 82 unit tests (Jest, pure logic only) + 11
Playwright tests (smoke walkthrough; expanding long results; results don't wait for slow facets; a page
opened while the api starts explains the wait, recovers by itself, and gives up after 12 more attempts; the meaning-only notice). Client components: `CodePreview` (expand/collapse, no fetching) and
`RetryWhileUnavailable` (`router.refresh()` every 5 s, 12 times, when the api does not answer);
facets are passed as a promise and the filter row streams in under its own Suspense: server-rendered search page at `/` (`?q=&language=&repo=`) that calls
the api's `GET /search` and `GET /search/facets` during rendering via `API_URL` (default
`http://localhost:3001`; server-side only). `src/lib/` = response validation, error mapping,
badge math, formatting, filters, facets, `isMeaningOnly`; `src/components/` = form with filters, result card,
"why it ranked here" bars, notices (degraded, waiting, error, meaning only). `e2e/` = the Playwright test and a fake api.
The web UI bundle is done.

CI (`.github/workflows/ci.yml`) runs: lint + typecheck, unit tests, worker unit tests, worker
integration tests, **api integration tests** (all 241 api tests, real OpenSearch + pgvector, model
cached), **Playwright e2e** (browser cached, report uploaded on failure), **docker-stack** (builds the
three images, the worker image indexes p-limit into empty stores, then the api and web images must
answer a search), and Gitleaks + CodeQL.

Docker (built 2026-12-19): `apps/api/Dockerfile` (model baked in, 618 MB, **231 MiB idle / 279 MiB
peak** at 20 concurrent searches), `apps/web/Dockerfile` (Next standalone, 367 MB, ~35 MiB),
`services/ingestion-worker/Dockerfile` (CPU PyTorch, model baked in; entrypoint `python -m`, default
`src.cli`). `infra/docker/docker-compose.yml`: no profile = stores only; `--profile app` = api + web;
`--profile worker` = the worker, run on demand.

Performance (2026-12-27, `docs/performance.md`, script `infra/load/search.js`): at 1 CPU / 512 MB, 50 searches/s with
p50 12 ms and p95 15 ms; it queues at about 110/s. At 0.1 CPU: 4/s at p95 191 ms, ready in 9.5 s.

Hosting kit (2026-12-27, **not deployed yet**): `render.yaml` (api on Render free), `apps/web/vercel.json`,
`docs/deploy.md` (Neon + Aiven + Render + Vercel). Rehearsed locally against stores with TLS and passwords.

**Not yet built:** the live deployment (needs the owner's accounts); on-demand indexing, re-index with deletion,
vector index; Redis cache; Terraform.

## Local dev commands

```powershell
docker compose -f infra/docker/docker-compose.yml up -d   # OpenSearch, Postgres+pgvector, Redis

# ingestion-worker (from services/ingestion-worker)
python -m venv .venv; .venv\Scripts\Activate.ps1
pip install -r requirements-integration.txt   # lean: no torch (what CI uses)
python -m pytest tests/ -v                      # unit; integration tests skip
$env:RUN_INTEGRATION="1"; python -m pytest tests/integration -v   # needs Docker up
# Real ingestion needs torch: separate venv so the lean one stays lean
python -m venv .venv-full; .venv-full\Scripts\pip install -r requirements-dev.txt
.venv-full\Scripts\python -m src.cli --repo psf/requests --max-files 5
# Stores filled before 2026-12-19 need a one-off rebuild (no GitHub; old data kept): the new analyzer
# and `defines` need a new index, semantic search needs `chunk_windows`
.venv\Scripts\python -m src.reindex --source code_chunks --dest code_chunks_v2   # then OPENSEARCH_INDEX=code_chunks_v2
.venv-full\Scripts\python -m src.reembed                                         # ~6 min for ~4k chunks on a laptop CPU
# Done on the dev machine 2026-12-19: dev index code_chunks_v2 (3914 chunks; set OPENSEARCH_INDEX for the api),
# chunk_windows filled (11,677 windows). The old code_chunks index is kept, unused.

# api (from repo root)
pnpm install --frozen-lockfile
pnpm lint; pnpm typecheck; pnpm test
$env:RUN_INTEGRATION="1"; pnpm test   # + live OpenSearch/pgvector + real model parity (~90 MB download once)
pnpm --filter api build; node apps/api/dist/main.js   # GET localhost:3001/health
pnpm --filter api eval     # ranking quality on the dev queries, offline (no Docker)

# web (needs the api running; API_URL overrides its address)
pnpm --filter api dev      # terminal 1: localhost:3001
pnpm --filter web dev      # terminal 2: localhost:3000
pnpm --filter web build; pnpm --filter web start   # production build on :3000
pnpm --filter web exec playwright install chromium   # once (~170 MB, user cache)
pnpm --filter web e2e      # browser smoke test: builds the web app, starts a fake api, no Docker

# Docker (from repo root). On the dev machine set $env:OPENSEARCH_INDEX="code_chunks_v2" first.
docker compose -f infra/docker/docker-compose.yml --profile app up -d --build --wait   # api :3001, web :3000
docker compose -f infra/docker/docker-compose.yml --profile worker run --rm worker src.cli --repo owner/name
docker compose -f infra/docker/docker-compose.yml --profile app rm -sf api web          # stop the app, keep stores
docker stats --no-stream                                                                 # memory per container

# load test (app running; nothing else busy on the machine). Details: docs/performance.md
docker update --cpus 1 --memory 512m --memory-swap 512m codesearch-api
docker run --rm --network codesearch_default -v "${PWD}/infra/load:/load:ro" grafana/k6 run --quiet /load/search.js
```

## Rules specific to this project

- README and docs present CodeSearch as a usable product (features, quick start, API, configuration,
  roadmap as product direction). No portfolio, resume or recruiter framing in anything committed.
  Every claim in the README must be checked against the running stack or a test.
- Docker images: build contexts are the repo root (api, web; `.dockerignore` keeps out everything but
  manifests and the two apps) and `services/ingestion-worker` (its own `.dockerignore`). A new
  workspace package means a new `COPY <pkg>/package.json` in **both** Node Dockerfiles (frozen-lockfile
  checks all manifests). Keep `ONNXRUNTIME_NODE_INSTALL=skip` (else Linux installs download the CUDA
  build). The api image deletes packages Node never loads (`onnxruntime-web`, musl libvips) and other
  OSes' ONNX binaries. `infra/docker/check-embedding-parity.js` proves the image still embeds offline
  and matches the Python vectors (CI's docker-stack job runs it; the command is in the file's header).
  `NEXT_STANDALONE=true` only in the web Dockerfile; local builds keep the default output.
- `opensearch-py`, `psycopg2`, `sentence-transformers` imports in `src/*.py`
  stay lazy (inside `__init__`/functions) so unit tests never need torch/a DB.
- Requirements layering: `requirements-test.txt` (unit, lean) ⊂
  `requirements-integration.txt` (+ DB clients) ⊂ `requirements-dev.txt`
  (+ torch). Only add what current tests actually need.
- `exclude_path_fragments` in `repos.yaml`: a pattern ending in `/` is a directory
  name matched as a whole path segment (`test/` skips `pkg/test/x.py`, not
  `latest/x.py`); any other pattern is a filename suffix (`_test.go`). Never revert to
  substring matching, and test a new pattern against real paths before trusting it.
- Fetch repo content through the archive (`iter_files`), never one request per file, and
  never extract an archive to disk (untrusted paths). New file filters go in `_is_wanted` so
  `--dry-run` and real runs stay in step.
- Chunk IDs are deterministic (hash of repo+path+line-range, not content) so
  re-ingestion is idempotent. Don't change `ChunkRecord.chunk_id` without
  updating both writers.
- OpenSearch `content` uses a code analyzer: a `pattern` tokenizer cuts at every
  non-identifier character (so `merge_contextvars(` yields the whole name), then
  snake_case/camelCase are split with the original kept. Never go back to a whitespace
  tokenizer: whole names then only existed in prose. The api's query side must use the same
  `search_analyzer`. `defines` (whole names only, from `src/symbols.py`) is matched as an
  optional `should` with `operator: "and"`, so it boosts definitions and stays silent for prose. Adding *new fields* migrates in place (`ensure_index`
  calls `put_mapping`; pgvector `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`);
  changing an analyzer, a field's type or `derived_fields` needs `python -m src.reindex`
  into a new index, then `OPENSEARCH_INDEX` pointed at it (the source is never touched).
- Ranking signals (`stars`, `pushed_at`) are repo-level, stamped on every chunk
  and refreshed on re-ingest. Unknown values degrade to 0 / NULL, never errors.
  Normalisation (log-scaling stars, recency decay) belongs in `apps/api` fusion,
  not in the stores.
- Each chunk is embedded as **windows** of whole lines that fit the model (256 word-pieces;
  a typical chunk is ~560, so one vector per chunk only described its start). Vectors live in
  `chunk_windows` (one row per window), and the api scores a chunk by its best window (MAX).
  The old `code_chunks.embedding` column is no longer written or read; the schema keeps old data
  and only drops its NOT NULL. Changing windowing or the model: `python -m src.reembed`, then
  re-capture. bge-small-en-v1.5 was measured and did not beat MiniLM with windows.
- Embedding dim (384, all-MiniLM-L6-v2) is fixed in `embedder.EMBEDDING_DIM`
  and the pgvector column; changing the model means a schema migration. The
  api embeds queries with the same model's ONNX export (`Xenova/all-MiniLM-L6-v2`)
  in **fp32**. Don't switch it to q8/quantised: measured cosine vs the Python
  vectors drops from 1.000 to ~0.986. Changing either side means regenerating
  `apps/api/test/fixtures/query-embeddings.json` with
  `scripts/make_query_parity_fixture.py` (needs `.venv-full`).
- Any api test that runs onnxruntime must opt into
  `@jest-environment ./test/onnx-environment.ts` (Jest's per-file realm breaks
  onnxruntime's typed-array checks).
- `apps/api/test/fixtures/code_chunks.schema.sql` is a copy of the worker's
  `SCHEMA_SQL`, drift-guarded like the index mapping.
- api pins: NestJS 11 (12 is ESM-only → breaks Jest on Node 20), TypeScript
  5.9 (7.x unsupported by ts-jest/typescript-eslint). Revisit when upgrading Node.
  The api's tsconfig uses `module`/`moduleResolution` `node16` (not `node`, which TypeScript 6,
  the version VS Code ships, rejects as deprecated; `ignoreDeprecations: "6.0"` breaks TS 5.9) and
  `isolatedModules` (ts-jest requires it with `node16`). So an *interface* used in a decorated
  constructor (`@Inject(TOKEN) x: SomeRetriever`) must be imported with `type`; classes stay normal.
- Integration tests use unique index/repo names and clean up, so they're safe
  against local dev databases. api integration specs are `test/*.integration-spec.ts`,
  gated by `RUN_INTEGRATION=1` like the Python ones.
- The api's integration tests build a scratch index from
  `apps/api/test/fixtures/code_chunks.index.json`, a copy of the Python
  `index_mapping()`. `tests/test_mapping_fixture.py` fails if they drift —
  regenerate the fixture (command in that test's docstring) after any mapping change.
- The api never re-analyses queries: OpenSearch applies the field's
  `search_analyzer`. Don't add client-side tokenising or lowercasing.
- `apps/web`: pages stay server components that call the api with `API_URL`
  (server-side). Don't add a `NEXT_PUBLIC_` api URL or client-side fetching without a
  reason: it brings CORS back and exposes the api address. Validate the api's JSON
  (`parseSearchResponse`), never cast it. Next 16 needs Node >= 20.9; TypeScript stays at 5.9
  like the api. `next-env.d.ts` and `.next/` are generated and git-ignored.
- `fetchSearch`: only the api's JSON counts as its answer. A timeout, a page or a status from the host in front of it
  means "not ready", and the page keeps trying: never show such a status to a visitor as an error. The text for a slow
  search appears through CSS, because React does not hydrate a server-rendered Suspense fallback.
- `apps/web` filters and the Playwright test: filters live in the URL and the form is
  `key`ed on them (uncontrolled inputs do not reset by themselves: "clear filters" once left
  the old repo typed in). The e2e test runs against `e2e/fake-api.mjs`, which must keep the
  api's JSON shape (`parseSearchResponse` rejects drift); the real stack is covered by the
  api integration tests and a manual smoke run. Language values are file extensions (`ts`, `md`).
- **What the public sees.** `/search` and `/ready` are open to anyone once hosted: responses carry a generic message or
  the name of the failing check, never upstream error text (it can hold host names, user names and logins).
  Log the reason with `errorReason`. Config errors name the variable, never its value.
- OpenSearch calls go through `opensearch-http.ts` and Postgres pools through `createPool`: a bare `new Pool()` without
  an `error` listener ends the process when the server closes an idle connection.
- `EMBEDDING_THREADS` stays 1. onnxruntime sizes its pool from the host's cores and spins, which burns a container's CPU
  limit (p95 599 ms instead of 17 ms). Changing it needs a new load test *with* a CPU limit; a laptop without one
  shows the opposite.
- Load-test numbers: run k6 with nothing else busy, repeat, and publish only what the runs agree on. The warm-up may
  not be faster than the first step (it once overloaded the old build and left a queue).
- Hosting: `render.yaml` deploys on changes under its `buildFilter.paths`; a new package the api needs must be added
  there too. Its health check is `/health`, never `/ready`. Secrets are `sync: false`, never values.
  `OPENSEARCH_INDEX` is named twice on purpose, in `render.yaml` and in the guide's worker command: keep them equal
  (Compose would otherwise take the local index name from the shell). The region is named twice too, in `render.yaml` and
  `apps/web/vercel.json`: move both together. Never add keep-alive pings.
- Known limitation: no stemming (`request` ≠ `requests`); tracked in the roadmap.
- Ranking (`src/ranking/`) stays pure: no I/O, and time is passed in as `now`.
  Any change to a normaliser or weight must update `docs/ranking.md`, and must
  be backed by a measurement, not by a few queries judged by eye: `pnpm --filter api eval` and the
  decision rule in `docs/ranking-evaluation.md`. Tune on `dev` only; run `--split=test` once, at the end.
  Changing a retriever, the chunker or the labels needs `eval:capture` against the separate eval stores
  (`OPENSEARCH_INDEX=code_chunks_eval_v3`, database `codesearch_eval`), never the dev ones.
  `code_chunks_eval` (old analyzer) is kept so the 2026-12-08 capture can be reproduced.
- Never hide results below a similarity. Measured 2026-12-27: nonsense and the right answers to misspelled names have the
  same scores (`docs/ranking-evaluation.md`, tuning log 5). The page says they were found by meaning only
  (`isMeaningOnly`). That sees only the returned page, so no wording may claim anything about the corpus ("no exact
  match", "nothing found"): a keyword match can rank below the cut. The preview's button names the whole identifier
  (`CliRunner` for `CliRunn`).
- CI: the repo's default `GITHUB_TOKEN` is read-only. The `security-scan` job
  declares its own `permissions` (incl. `security-events: write`) so CodeQL can
  upload results; keep permissions per-job, never repo-wide. CodeQL "default
  setup" must stay off (it conflicts with the workflow-based scan).
- Git/PRs: the owner reviews and merges. Never merge, enable auto-merge, force-push, push to `main`, deploy, release
  or change repository settings without being asked. PRs are stacked (base = parent branch) and GitHub merges them into
  their *base*, not `main`. Merge parents first and retarget the child to `main`.
  Check a PR is still open before pushing more commits to its branch (two doc
  commits once landed on a branch after it had merged and never reached `main`).
  A branch that had merged its sibling branches can show as conflicting on GitHub once those are in `main`, although
  nothing conflicts: merge `origin/main` into it, check that the tree did not change, push, and wait for CI again.
  `gh` lives at `C:\Program Files\GitHub CLI\gh.exe` (call by full path if PATH is stale).
- Windows/PowerShell 5.1: pass multi-line commit messages via `git commit -F <file>`;
  double quotes inside a here-string are mangled when passed to native commands.
