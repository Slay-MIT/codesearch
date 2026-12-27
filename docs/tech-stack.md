# Tech stack: what each part uses and why

One section per roadmap item. Each says **what** it's built with, **why** that
choice, and **what else was possible** (so the trade-off is on record).
Versions come from the manifests (`package.json`, `requirements*.txt`,
`docker-compose.yml`) as of 2026-12-06. Items marked *(planned)* aren't built;
their choices are the current plan and may change.

> **Maintenance rule:** every time a roadmap item is finished, add or update its
> section here (and the roadmap checkbox). The `/next` flow covers this.

## The big picture: why two languages?

| Part | Language | Why |
|---|---|---|
| `services/ingestion-worker` | **Python** (3.11 in CI) | The ML ecosystem (sentence-transformers, PyTorch) is Python-first. Ingestion is an offline batch job, so Python's speed doesn't matter. |
| `apps/api`, `apps/web` | **TypeScript on Node 20** | One language across the API and the UI, with shared types possible. Strong typing catches bugs at compile time, and the API handles many concurrent requests that mostly wait on I/O, which suits Node. |

The two halves never call each other. They meet only through **the data**: both
write to the same two stores, under the same `chunk_id`. That keeps the offline
job and the online API independently deployable.

## Repo-wide tooling

| Tool | Used for | Why |
|---|---|---|
| **pnpm workspaces** (pnpm 9) | Monorepo for `apps/*` | Faster than npm, and stricter: by default a package can only import dependencies it declares itself, which keeps the dependency graph honest. Alternatives: npm/yarn workspaces, Nx/Turborepo (overkill for 2 packages). |
| **TypeScript 5.9** (strict) | All api/web code | Pinned below 7: ts-jest and typescript-eslint don't support 7 yet. Revisit on upgrade. |
| **Jest 30 + ts-jest** | api tests | Mature, built-in mocking (fakes via `jest.fn`). Alternative: Vitest (faster, but NestJS tooling and its docs assume Jest). |
| **supertest** | HTTP-level api tests | Calls the Nest app in-process without opening a port. |
| **ESLint 10 + typescript-eslint** | Lint | Standard; runs in CI. |
| **pytest** (+ pytest-mock, `responses`) | Python tests | `responses` fakes the GitHub HTTP API so tests never touch the network. |
| **Docker Compose** | Local OpenSearch/Postgres/Redis | One command gives every dev and CI run the same real services. |
| **GitHub Actions** | CI | Lint, typecheck, unit, integration (real service containers), Gitleaks + CodeQL security scan. Chosen because the repo is on GitHub and it matches your day-job tooling. |

**Testing strategy (applies to every item):** logic is tested with fakes (fast,
no services); anything touching a real database has an integration test against
Docker, gated by `RUN_INTEGRATION=1`. Why: fakes can't tell you your query
actually works. Our first integration run caught a real analyzer bug that unit
tests could not.

---

## Item: Ingestion worker, fetch and chunk *(built)*
**Stack:** Python, `requests` for the GitHub REST API, `tenacity` for retries,
`pyyaml` + `python-dotenv` for config.
- **`requests` + REST, not a GitHub SDK:** we need ~3 endpoints (tree, repo
  archive, repo metadata). An SDK adds a big dependency for little. Cost: we
  handle rate limits ourselves (exit code 3 on rate-limit).
- **`tenacity`:** declarative retry/backoff for flaky network calls, instead of
  hand-written loops.
- **Chunking** (`chunker.py`): code uses 60-line windows with 10 lines of overlap
  (a function straddling a boundary still has context on both sides); markdown
  splits on blank-line sections because line windows would cut sentences.
  Alternative: AST-based chunking (one chunk per function), which is better
  semantically but needs a parser per language. A reasonable later upgrade.

## Item: Embeddings and dual-index writer *(built)*
**Stack:** `sentence-transformers` 3.3.1 (PyTorch) with `all-MiniLM-L6-v2`;
`opensearch-py` 2.8; `psycopg2-binary` 2.9 + `pgvector` extension.
- **Embedding model all-MiniLM-L6-v2:** free, runs locally (no API key, no
  per-call cost, works offline), small (~90 MB), 384 dimensions. Alternatives:
  OpenAI/Cohere embedding APIs (higher quality, but paid, network-bound, and
  your data leaves the machine); code-specific models such as CodeBERT-style
  ones (better for code, bigger). MiniLM is a general text model, so code
  quality is "good enough to demonstrate the architecture". Changing models
  means re-embedding everything and migrating the vector column.
- **Deterministic `chunk_id`** (hash of repo + path + line range): re-running
  ingestion overwrites instead of duplicating, and it's the join key between the
  two stores that fusion relies on.
- **Lazy imports** of torch and DB clients: unit tests never need them.
- **Two requirement tiers** (test, integration, dev): CI installs the lean set,
  so it never downloads PyTorch.

## Item: Lexical search store *(built)*: OpenSearch
- **Why OpenSearch:** it's the standard engine for BM25 keyword search, with
  custom analyzers. We need a **code-aware analyzer** that splits `RateLimiter`
  and `retry_with_backoff` into parts while keeping the original token. The
  default analyzer treats them as single words, so "rate limiter" matched nothing
  (found by an integration test).
- **OpenSearch vs Elasticsearch:** near-identical for our needs; OpenSearch is
  Apache-licensed (Elasticsearch's licence has been more restrictive).
- **Alternatives:** Postgres full-text search (simpler, one fewer system, weaker
  relevance tuning and analyzers); Meilisearch/Typesense (easier, less control).
- **Trade-off we accepted:** OpenSearch is the heaviest piece to host (JVM,
  memory). See "Hosting" below.
- **Versions:** 2.17 locally, while a host picks its own, and OpenSearch 3 replaced the class that computes
  BM25. The fusion divides every score by the query's best one, so only the ratios between scores matter. A
  test pins those ratios, and CI runs it on 2.17, 2.19 and 3.8.

## Item: Semantic search store *(built)*: Postgres + pgvector
- **Why pgvector:** vectors stored next to ordinary columns in Postgres. We can
  filter by `language`/`repo` in plain SQL, and Postgres is a tool you already
  operate. The distance operator `<=>` gives cosine distance; `1 - distance` =
  cosine similarity.
- **Alternatives:** a dedicated vector DB (Pinecone, Qdrant, Weaviate): built for
  massive scale, but one more service and often a paid SaaS. OpenSearch also has
  k-NN vector search, so one engine *could* do both. We kept them separate on
  purpose: two independent retrieval paths fused by our own ranking is the
  project's point. The cost is operating two stores.
- **No ANN index yet** (exact scan): perfectly fine at our data size, and exact
  results are easier to test. At large scale we'd add an HNSW index, which
  filters *after* the index scan and can return fewer rows under filters. Noted
  in the code.

## Item: API skeleton, health check, config *(built)*: NestJS 11
- **Why NestJS:** built-in **dependency injection** and modules. The retrievers
  are injected behind interfaces (`LexicalRetriever`, `SemanticRetriever`,
  `QueryEmbedder`), so tests swap in fakes with no network. That's the main
  reason, and it's a pattern you know from enterprise backends.
  Alternatives: Express (minimal, you build structure yourself), Fastify (faster,
  less structure). Nest runs on Express underneath.
- **Pinned to Nest 11:** Nest 12 is ESM-only, which breaks Jest on Node 20.
- **Config as a pure function of the environment** (`loadConfig`): validated at
  boot, so a bad deploy fails immediately with a clear message, not at the first
  query.
- **`/health` is liveness only.** A separate readiness check comes with `/search`.

## Item: Lexical retrieval client *(built)*
**Stack:** Node's built-in `fetch`, no OpenSearch SDK.
- **Why raw `fetch`:** we use exactly one endpoint (`_search`). The official
  client is large, and its query builder hides what's being sent. Here the query
  is a plain object we unit-test directly. Cost: we map errors ourselves
  (timeout, non-2xx become `LexicalSearchError`, which the controller turns into
  a 502).
- **Filters go in `bool.filter`:** exact, cacheable, and they don't change the
  BM25 score.
- **We never re-analyse the query client-side:** OpenSearch applies the field's
  `search_analyzer`. Doing it twice would break the camelCase splitting.

## Item: Query embedding + semantic retrieval *(built)*
**Stack:** `@huggingface/transformers` 4.3.2 (ONNX Runtime) in Node; `pg` 8.
- **The decision:** embed the query *inside the Node API*, not via a Python
  service. The query must be embedded by the **same model** as the chunks.
  Running the ONNX export in Node means one service to deploy, no PyTorch image
  on Kubernetes, and no extra network hop per query.
- **The risk, and how it was measured:** ONNX vectors could drift from PyTorch
  ones. fp32 matched exactly (cosine 1.000000); the smaller quantized q8 build
  drifted to ~0.986. So we pin fp32, and a test fails if parity drops below
  0.999.
- **Alternative:** a small FastAPI `/embed` service reusing the Python code.
  Exact parity for free, but a second service, a multi-GB image and an extra hop.
- **`pg.Pool`:** connection pooling; queries use bind parameters only (never
  string-concatenated), because filter values come from users.
- **Model loads lazily on the first query** (~1 s) and is shared by concurrent
  requests. The readiness item will warm it at startup.

## Item: Rank fusion *(built)*: plain TypeScript, no library
- **Why hand-written:** it *is* the differentiator, and a library would hide the
  design decisions. It's a pure function (no I/O, time passed in), so it's the
  easiest code in the repo to test exhaustively.
- **Weighted linear fusion, not Reciprocal Rank Fusion (RRF):** RRF only looks
  at positions, so it can't take stars/recency as inputs and gives breakdowns
  nobody can interpret. Full reasoning: `docs/ranking.md`.

## Item: `GET /search`, the fused endpoint *(built)*: NestJS service + `Promise.allSettled`
- **Why a separate `SearchService`:** the orchestration (run both retrievers,
  merge, handle failures) is logic, so it lives in an injectable class tested
  directly with fake retrievers. The controller only validates input and maps
  errors to HTTP codes.
- **`Promise.allSettled`, not `Promise.all`:** `all` rejects as soon as one
  promise fails and throws away the other result; `allSettled` waits for both and
  reports each outcome, which is what makes graceful degradation possible.
  Both calls are I/O-bound, so running them concurrently makes latency the
  slower of the two, not the sum.
- **Failure policy (a design decision):** one retriever down → return the other's
  results plus `degraded: ["semantic"]` (users still get answers, and the UI can
  say so); both down → 502; a non-retrieval error (a bug) → 500, never disguised
  as an outage. Alternative: fail the whole request if either side fails (simpler,
  but a Postgres blip would take keyword search down with it).
- **Candidate pool = max(50, limit) per retriever:** fusion can only re-rank what
  it receives. If each side returned only `limit` hits, a chunk ranked 12th by
  both could never win at `limit=10`.
- **No new dependencies.**

## Item: Readiness check `GET /ready` *(built)*: NestJS + plain TypeScript
- **Liveness vs readiness:** `/health` answers "is the process alive?" and touches
  nothing else. `/ready` answers "can it serve a search?". They are separate because
  Kubernetes reacts differently: a failed liveness probe *restarts* the pod, a failed
  readiness probe only *stops sending it traffic*. If `/health` checked Postgres, a
  database blip would restart every healthy api pod for no benefit.
- **What it checks:** the OpenSearch *index* (`GET /<index>/_count`, so a missing index
  or red cluster fails, not just "server answers"), Postgres (`SELECT 1` on the same
  pool queries use), and the embedding model. The model check runs one embedding, which
  forces the ~1.8 s load (measured) before the pod takes traffic; once warm, later probes
  skip inference. Measured earlier: a cold first query took ~1 s once and ~12 s another
  time, so keeping that off a user's request matters.
- **Design:** `ReadinessService` runs a list of `ReadinessCheck {name, run()}` in
  parallel, each under its own 5 s timeout, and reports every outcome (one failure never
  hides the others). The checks are injected, so the service is unit-tested with fakes and
  the HTTP contract is tested by overriding one provider. A timeout only stops *waiting*:
  a slow model load carries on in the background (the embedder shares one in-flight
  promise), so the probe says 503 meanwhile and 200 once it finishes.
- **Redis is deliberately not a check:** the planned cache fails open (a Redis outage
  makes queries slower, not wrong), so it must not take pods out of rotation.
- **Alternative:** one `/health?deep=true` endpoint. Rejected: the two probes have
  different consequences, and a query flag makes it easy to point the wrong probe at it.
- **No new dependencies.**
- **What a stranger sees (2026-12-27):** `/ready` is public once the api is hosted, so the response only names the
  failing check. The reason (it can contain host and user names) goes to the log, unwrapped by `errorReason`,
  because Node's `fetch` hides "certificate not trusted" or "unknown host" behind a bare "fetch failed".

## Item: Web UI, slice 1 *(built)*: Next.js 16 + React 19 + Tailwind 4
Versions checked against the npm registry on 2026-12-07 (Next 16.5.0 needs Node 20.9+; this repo runs 20.20).
- **Why Next.js with server components:** the search page is an `async` server component
  that reads `?q=`, calls the api while rendering and returns finished HTML. So there is no
  client-side data fetching, **no CORS change on the api**, and the api's address
  (`API_URL`, deliberately not `NEXT_PUBLIC_*`) never reaches the browser. Alternative: a
  Vite + React SPA, which would need CORS, a public api URL and client fetching/state code.
- **Why a plain GET form (`next/form`):** every search has a shareable URL (`/?q=...`), the
  back button works, and it still works without JavaScript. It navigates on the client when
  JS is present.
- **Why a `Suspense` boundary keyed on the query:** the form and header render instantly and
  a skeleton shows while the api works (the very first query loads the model, ~1.3 s measured).
- **Validate the response, don't cast it:** `parseSearchResponse` checks the api's JSON, so
  the two apps deploying out of step gives a clear "unexpected response" error, not a crash.
- **"Why it ranked here":** one bar per signal, sized by its share of the final score
  (contributions sum to the score, so the bars of a result add up to 100%). Raw BM25 / cosine
  values are in the tooltip. This is what the project's ranking story looks like on screen.
- **Safe by construction:** code is rendered as React text (escaped), checked with a query
  whose results contain `<`; GitHub links are built from a fixed `https://github.com/` prefix
  with encoded path segments.
- **Testing:** Jest + ts-jest on the pure logic in `src/lib` (47 tests: response validation,
  error mapping, badge math, formatting). No component tests: they would mostly restate the
  markup. The one browser test is the Playwright smoke test (slice 2).
- **Tailwind 4:** CSS-first (`@import "tailwindcss"`), plugin `@tailwindcss/postcss`; no config file.
- **Pinned:** TypeScript 5.9 like the api (7.0.2 is current but ts-jest/typescript-eslint don't
  support it). No `eslint-config-next` / React-hooks lint rules yet: only the api's rule set.
- **Alternatives rejected:** shadcn/ui or a component library (overkill for one page),
  React Query/SWR (nothing to cache or refetch client-side), Vitest (Jest is already the repo's runner).
- **New dependencies:** `next`, `react`, `react-dom`, `tailwindcss`, `@tailwindcss/postcss` plus the
  same lint/test toolchain as the api.

## Item: Web UI, slice 2 *(built)*: filters, boot warm-up, Playwright
- **Filters (web):** a language dropdown and a repo box with suggestions (`<input list>` + `<datalist>`:
  with hundreds of repos you can type to narrow, which a `<select>` cannot do). Both are in the URL
  (`/?q=retry&language=py&repo=psf/requests`), so a filtered search is a shareable link and Back works.
  The form is still a plain GET form, so there is no client-side state to keep in step with the URL.
- **Where the options come from:** a new api endpoint `GET /search/facets` (an OpenSearch `terms`
  aggregation on `language` and `repo`, `size: 0` so no hits come back). Hard-coding the 15 repos would
  have gone stale the moment on-demand indexing lands. Capped at 500 repos; a typed repo still works
  past that. If the endpoint fails, the page hides the filters instead of failing (they are a convenience).
- **Boot warm-up (api):** `main.ts` calls `warmUpEmbedder` right after `listen()`, without awaiting it.
  The api answers `/health` immediately while the model loads in the background, and a failure is only
  logged (searches then degrade to keyword-only and `/ready` says why). Measured: first search after boot
  72 ms, against about 1.3 s when the model loaded on the first query.
- **Playwright, against a fake api:** one test drives a real Chromium through the **production** build
  (`next build` + `next start`) and a 90-line fake api (`e2e/fake-api.mjs`). It checks search, the four
  "why" bars, both filters, "clear filters", the partial-results banner and the unavailable notice. A fake
  keeps it fast and deterministic and lets CI run it without Docker or a model; the real stores are
  covered by the api integration tests. Cost: the fake must keep the api's JSON shape, and the web app's
  response validation fails the test if it drifts.
- **What the test caught:** after "clear filters" the repo box still showed the old repo and the next
  search silently reused it, because uncontrolled inputs do not reset when the URL changes. Fixed by giving
  the form a `key` built from the query and filters.
- **Alternatives:** Cypress or Selenium (Playwright auto-waits and ships its browsers); component tests
  with React Testing Library (cheaper, but they would not have seen the form/URL interaction that broke).

## Item: Multi-repo corpus *(built)*: existing Python CLI + `GITHUB_TOKEN`
- **What:** 15 repos (5 Python, 2 JS, 3 TS, 5 Go) chosen from GitHub metadata so stars and push
  dates vary (see the `repos.yaml` header): popular and fresh, mid-size, obscure, and stale.
  The index used to hold one repo, so popularity and recency added a constant and could not be tested.
- **Measured before running (`--dry-run`):** 983 files = 1013 GitHub requests (2 per repo to list,
  1 per file to fetch). Unauthenticated GitHub allows 60/hour, so a token (5000/hour) is required;
  one run used about 20% of it.
- **Measured running it:** 15 repos, 981 files, **3914 chunks in 8.4 minutes** (the two-repo timing
  run predicted about 15, so it overestimated). Both stores hold the same 3914 chunks. The token
  was passed to the process as an environment variable only: never written to a file or the log.
- **Superseded the same day:** the per-file requests behind those numbers were replaced by archive
  downloads (next section), so the corpus no longer needs a token.
- **Exclude matching:** directory patterns (`test/`) match whole path segments and other patterns
  (`_test.go`) are filename suffixes, because the earlier substring match also dropped `latest/`
  and `pytest/`.
- **What the corpus shows (input for ranking evaluation):** zod is 36% of all chunks and markdown
  is 25%, so a few sources can dominate results unless ranking accounts for it.
- **Alternatives:** a bigger corpus (slower ingestion, no new information for evaluating ranking),
  or whole popular repos like fastapi/next.js (docs and examples would swamp everything).

## Item: Archive downloads *(built)*: `requests` + Python's built-in `tarfile`
- **What:** the worker downloads each repo as one `.tar.gz` (`GET /repos/{o}/{n}/tarball`) and reads
  the files from it. Cost is 2 requests per repo (metadata + archive) whatever its size: 30 for the
  corpus instead of 1013, inside the 60/hour allowed without a token. A token still raises the
  ceiling to 5000/hour, roughly 2,500 repos.
- **Measured (no token):** downloading, filtering and chunking all 15 repos took 14 s. Chunks are
  identical to the per-file version for 14 repos; zod has 15 fewer because symlinks are skipped
  instead of being indexed as copies of their targets.
- **Temp file first, then read:** embedding a repo takes far longer than downloading it. Reading
  straight from the network would keep the connection open throughout and make retries impossible.
- **Never extracted to disk:** files are read in memory one at a time, so a malicious path in an
  archive (`../../x`) cannot overwrite anything.
- **Failure handling:** a dropped download restarts from zero; an oversized (over 200 MB) or corrupt
  archive fails that repo only, not the run.
- **Trade-off:** it downloads files we then filter out (zod: 10 MB for 334 files). Bandwidth is free
  here and requests are not. Repos can also hide files from archives (`export-ignore`); none of the
  15 lost a file that way.
- **Alternatives:** `git clone --depth 1` (no API quota, but needs git in the image and writes
  untrusted files to disk); GitHub's code search API instead of our own index (10 requests a minute,
  at most 1,000 results per search, no semantic search and no control over ranking).

## Item: CI for integration + e2e *(built)*: GitHub Actions service containers + Playwright
- **api integration job:** OpenSearch and Postgres with pgvector start as service containers; the api's
  `*.integration-spec.ts` files run with `RUN_INTEGRATION=1`. The same step in `unit-tests` skips them
  (flag unset), which keeps that job fast. When it was added, CI went from 175 to 200 api tests. It is a separate job
  from the worker's integration job so the two run in parallel and one failure does not hide the other.
- **Version matrix (2026-12-27):** both integration jobs run three times: on the local versions, and on the oldest
  and the newest OpenSearch that Aiven can create, each with Postgres 18, Neon's default. Both jobs share one list
  through a YAML anchor. The alternative, moving local development to the hosted versions, means filling every
  local database again (Postgres 18 refuses to open 16's files), and would still test only one of the versions.
- **Model cache:** transformers.js stores the model inside its own package folder, so that folder is what
  gets cached. The key hashes the file that names the model and `apps/api/package.json` (which pins the
  library), so changing either one gets a fresh download. Checked: first run missed, a re-run restored it.
- **e2e job:** Playwright builds and starts the production web app and the fake api itself, so the job
  needs no services. The browser is cached by Playwright version. The OS libraries Chromium needs are *not*
  in that cache, so `install --with-deps` still runs every time; on a hit it skips only the download.
- **On failure:** CI writes an HTML report; the job uploads it with the traces for 7 days.
- **Alternatives:** adding the api's tests to the existing worker integration job (saves starting the
  containers twice, but couples two suites and serialises them); running Docker Compose inside CI (slower
  and duplicates what service containers already do).

## Item: Ranking evaluation *(built)*: plain TypeScript, no library
- **What:** 60 labelled queries, the real retrievers' hits frozen in a 0.4 MB JSON file, and a script that
  scores any fusion variant offline. Method, baseline and tuning plan: `docs/ranking-evaluation.md`.
- **Why it lives in `apps/api/eval`:** it calls the real `fuse()`, so it measures what ships. It is not part
  of the production build.
- **Why freeze the hits:** scoring takes seconds and is repeatable, so CI can fail a change that makes
  ranking worse. Checked: the offline top 10 equals the live service's for all 68 queries.
- **Why a held-out split:** tuning on every query would only show that we fitted those queries.
- **Separate stores for the corpus:** the worker now reads `OPENSEARCH_INDEX` like the api does, so the
  evaluation index sits next to the dev one and neither can disturb the other.
- **Alternatives:** `trec_eval` / `ranx` (standard tools, but Python or C, while fusion is TypeScript; the metrics
  are about 60 lines); click data from real users (better than labels, but there are no users yet); asking
  an LLM to grade every result (more labels, but they would need checking by a person too).

## Item: Ranking tuning *(built)*: OpenSearch analysis + a symbol field, pgvector windows
- **What:** two retrieval fixes, each measured on the evaluation above (`docs/ranking-evaluation.md`,
  "Tuning log"). Re-weighting the fusion formula was tried first and did nothing measurable.
- **Keyword side:** a `pattern` tokenizer (cut at every non-identifier character) replaces the
  whitespace one, and a `defines` field lists the names each chunk defines (regular expressions per
  language, `src/symbols.py`). The query adds it as an optional clause that needs every query word.
  - *Why regex, not a parser (tree-sitter):* chunks are 60-line slices that a parser rejects as broken
    code, a miss only costs a bonus, and it adds no native dependency to the worker.
  - *Why an index field, not a re-rank in the api:* OpenSearch applies it before the top-N cut, so a
    definition at keyword rank 150 can still make the list.
- **Semantic side:** each chunk is embedded as windows of whole lines that fit the model, stored one row
  per window in a `chunk_windows` table; a chunk scores as its best window (`MAX` + `GROUP BY`).
  - *Why:* all-MiniLM-L6-v2 reads 256 word-pieces and the median chunk is 558, so one vector per chunk
    described only its start.
  - *Alternatives measured:* bge-small-en-v1.5 (same size, reads 512): worse than MiniLM with windows,
    with and without windows. Smaller chunks: would change chunk ids, the keyword side and the labels'
    anchors at once, so not comparable. Reciprocal Rank Fusion: worse than the weighted formula.
- **Tools:** `python -m src.reindex` (new index from stored chunks, for analyzer changes) and
  `python -m src.reembed` (refill windows from stored chunks, for model or windowing changes). Both keep
  the corpus identical, which is what makes before/after comparisons fair, and neither calls GitHub.

---

## Item: Docker bundle *(built)*: multi-stage Dockerfiles + Compose profiles

**What:** one image per deployable piece, and one Compose file that runs the whole product.

| Image | Base | Build | Size | Memory (measured) |
|---|---|---|---|---|
| `apps/api/Dockerfile` | `node:20-bookworm-slim` | pnpm install → `tsc` → `pnpm deploy --prod` → bake the model | 618 MB | 231 MiB idle, 262 MiB after 100 searches, 279 MiB peak at 20 concurrent |
| `apps/web/Dockerfile` | `node:20-bookworm-slim` | `next build` with `output: "standalone"` → copy the traced server only | 367 MB | 30–37 MiB |
| `services/ingestion-worker/Dockerfile` | `python:3.11-slim` | CPU-only PyTorch → requirements → bake the model | 528 MB | batch job: indexed p-limit (7 files, 30 chunks) in 27 s, model load included |

`infra/docker/docker-compose.yml`: no profile = the stores only (unchanged, for `pnpm dev`);
`--profile app` adds api + web; `--profile worker` adds the worker, run on demand. CI's `docker-stack`
job builds all three and runs them end to end (index a small repo, search through the api and the web).

**Why these choices:**
- **Multi-stage builds:** compilers, dev dependencies and the package manager stay in the build stage;
  the runtime stage gets only what runs. `pnpm deploy --prod` writes a self-contained copy of the api
  with production dependencies only.
- **Bake the model into both images:** a container then starts without downloading 90 MB and needs no
  access to Hugging Face. Verified: with networking disabled, the api image embeds queries and matches
  the Python worker's vectors at cosine 1.000000 on the parity fixture.
- **Trim what Node never loads:** onnxruntime-node ships binaries for every OS (288 MB installed); the
  image keeps its own (45 MB). `onnxruntime-web` (140 MB) is transformers.js's *browser* runtime.
  `ONNXRUNTIME_NODE_INSTALL=skip` stops the install script downloading the CUDA build on Linux, which
  made the first build take over 10 minutes. Together: 824 MB → 618 MB, and the api's `node_modules`
  (model included) is 201 MB, under Vercel's 250 MB function limit.
- **Next.js standalone output, only in Docker** (`NEXT_STANDALONE=true`): the image needs no
  `pnpm install`. Local builds keep the default output, so `next start` and the Playwright test are
  unchanged, and Windows never needs symlink privileges.
- **Readiness in Compose:** the api's health check calls `/ready` (stores + model), so `docker compose
  up --wait` returns only when search works. Kubernetes would use `/health` for liveness, `/ready` for
  readiness.
- **Non-root:** the Node images run as `node`, the worker as its own user.

**Alternatives considered:**
- *Alpine base images:* smaller, but onnxruntime-node ships glibc binaries only; Debian slim avoids
  musl incompatibilities.
- *Distroless runtime images:* smaller attack surface, but no shell for debugging while the product is
  young. Worth revisiting before a production deploy.
- *Downloading the model at container start:* smaller images, but slow cold starts and a runtime
  dependency on Hugging Face.
- *One image for everything:* simpler, but the api and web scale and deploy independently, and the
  worker's PyTorch would bloat the api.

## Item: Ready for hosted stores *(built)*: `pg` pool events + plain `fetch`
- **A closed connection must not end the process.** Hosted Postgres closes idle connections (Neon sleeps after 5
  minutes). `pg.Pool` reports that as an `error` event, and in Node an `error` event nobody listens to ends the
  process. `createPool` listens and logs; the next query opens a new connection.
- **The login leaves the URL.** Hosted OpenSearch hands out `https://user:password@host`, which `fetch` refuses.
  `openSearchEndpoint` moves the login into an `Authorization` header once, so the address is safe to log.
- **Alternative:** the official OpenSearch client. It handles logins, but it is one more dependency for three
  HTTP calls.

## Item: Load test *(built)*: k6 (`grafana/k6` Docker image)
**Stack:** one JavaScript file, `infra/load/search.js`; k6 runs as a container, so there is nothing to install.
- **Why k6:** scriptable in JavaScript like the rest of the repo, percentiles built in, no project dependency.
- **Constant arrival rate, not a loop of virtual users.** With a loop, a slow server receives fewer requests and
  looks better than it is ("coordinated omission"). With a fixed rate, a slow server builds a queue, and p95 shows it.
- **A partial result counts as a failure**, otherwise an overloaded store would make searches *faster*.
- **What it found:** the model runtime starts one thread per CPU core of the *host* and lets idle threads spin. A
  container's CPU limit does not hide the host's cores, so under a limit the threads spent the allowance waiting.
  One thread per embedding: p95 599 → 17 ms at 1 CPU. Kubernetes CPU limits would have had the same effect.
- **Alternatives:** Locust (Python), JMeter (test plans in XML), `autocannon` (Node). Any of them can do this; k6
  needs one readable file.
- Numbers, method and limits: `docs/performance.md`.

## Item: Free hosting setup *(ready, not deployed)*: Render Blueprint + Vercel
**Stack:** `render.yaml`, `apps/web/vercel.json`, guide in `docs/deploy.md`.
- **Configuration as code, secrets outside.** `render.yaml` describes the service (image, region, health check, which
  paths trigger a deploy). The two database URLs are `sync: false`: Render asks for them once, the file only names them.
- **Deploy after CI:** `autoDeployTrigger: checksPass` deploys `main` only when its checks are green.
- **`/health` is the platform's health check, not `/ready`:** otherwise a sleeping database would make Render restart an
  api that is fine.
- **The web app waits for a sleeping api.** `RetryWhileUnavailable` re-runs the server render every 5 seconds for about
  a minute (`router.refresh()`), so the browser still never talks to the api.
- **`vercel.json` installs only the web package**, which keeps the api's native libraries out of the build.
- **Alternatives:** `docs/hosting-options.md` (one VM, Railway, Fly.io, the api on Vercel, Azure).

## Item: Results without a keyword match *(built)*: a sentence instead of a threshold
**Stack:** nothing new. A pure function in the web app (`isMeaningOnly`) reads `matchedBy`, which the api already returns.
- **What:** when none of the results on the page is a keyword match, the page says "These results were found by meaning
  only" and suggests the full identifier or a spelling check (and adjusting the filters, when some are set).
- **Why it speaks only of the page:** the web app sees ten results, and a keyword match can be the eleventh.
- **Why not hide weak matches:** measured, and no similarity separates nonsense from the right answer to a misspelled name
  (`docs/ranking-evaluation.md`, tuning log 5).
- **Alternatives:** a cross-encoder that judges each query and result together (a second model to load and run on a
  512 MB host; not measured); correcting the name, which is the next step (table below).

## Items still to build *(planned; choices are current plans)*

| Item | Planned stack | Why / notes |
|---|---|---|
| "Did you mean" | OpenSearch **term suggester** on `defines` | Already running, so no new service. Allowing one edit it named the right identifier for 97 of 106 misspellings, never a wrong one. |
| On-demand indexing | Redis-backed job queue, long-running Python worker (library TBD) | Lets users add any public repo. Needs limits on size and request rate. |
| Keep it fresh | Content hashes per file, scheduled job | Re-embed only what changed and delete what is gone. |
| Vector index | pgvector **HNSW** | Semantic search scans every window today (~3 per chunk): fine at 12k, slow at hundreds of thousands. An HNSW index cannot serve the `GROUP BY`: take the nearest N windows first, then group. |
| Redis cache | **Redis 7** (already in Compose), a Node client (TBD) | Repeat queries skip both stores. Cache key must include query + filters + limit + weights version. Fail open if Redis is down. |
| Infra | **Terraform → Azure AKS** | Modular infrastructure-as-code that mirrors production cloud-platform patterns. Open decision (made before writing modules): OpenSearch in-cluster vs a managed service. |

## Hosting notes that come from the stack choices
- The api holds an ONNX model in memory, so its pod memory request must be sized
  for that.
- OpenSearch is the most expensive piece. Decide in-cluster vs managed before
  writing Terraform, because it drives cost and module design.
- The README mentions a Redis job queue for ingestion. Nothing uses one yet; on-demand
  indexing (roadmap) will.
