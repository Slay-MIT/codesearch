# Build Roadmap

Tracking progress so we can pick up cleanly across sessions.
Model per item: **S** = Sonnet (well-specified building, tests, docs), **O** = Opus (design decisions,
hard debugging), **O then S** = Opus designs it, Sonnet builds it.
Time estimates per item, the session-by-session plan and start-of-session checks: `docs/continue.md`.

- [x] Repo scaffolding (directory layout, README, docker-compose skeleton, CI skeleton)
- [x] `docker-compose.yml` fully wired (OpenSearch, Postgres+pgvector, Redis) — verified healthy, integration tests run against it
- [x] `services/ingestion-worker`: GitHub repo fetcher + chunker
- [x] `services/ingestion-worker`: embedding generation + dual-index writer
- [x] `services/ingestion-worker`: `pipeline.py` (fetch -> chunk -> embed -> write) + `cli.py` entrypoint
- [x] `services/ingestion-worker`: integration tests against live OpenSearch + pgvector (+ code-aware analyzer fix)
- [x] `services/ingestion-worker`: real end-to-end CLI run with the actual embedding model (smoke: psf/requests, 5 files → 8 chunks in both stores, BM25 + vector queries verified)
- [x] `services/ingestion-worker`: exclude `.github/` boilerplate (re-ran smoke: README/HISTORY/setup.py/docs now indexed, 48 chunks)
- [x] `services/ingestion-worker`: capture repo metadata (stars, `pushed_at`) and store it in both indices — popularity/recency ranking signals (no extra API call; existing index/table migrate in place)
- [x] `apps/api`: NestJS skeleton, health check, config module
- [x] `apps/api`: lexical retrieval client (OpenSearch) + debug endpoint `GET /search/lexical` (no stemming: `request` ≠ `requests`, see below)
- [x] `apps/api`: query embedding strategy (chose transformers.js in Node, fp32, parity-tested against the Python vectors) + semantic retrieval client (pgvector) + debug endpoint `GET /search/semantic`
- [x] `apps/api`: rank-fusion module (the core differentiator) + unit tests + `docs/ranking.md`. Pure `fuse()` in `src/ranking/`; HTTP wiring comes with `/search`
- [x] `apps/api`: `GET /search`: both retrievers in parallel (`Promise.allSettled`) → `fuse()` → per-result breakdown. Failure policy: one retriever down → the other's results + `degraded` flag; both down → 502; a bug → 500. Candidate pool per retriever = max(50, limit) so fusion can re-rank beyond `limit`.


## Next: a UI to test with, then data and quality

(Reordered 2026-12-06: the UI moved first so every later improvement can be tried
by typing queries into a real page instead of editing URLs. Merged steps are marked "bundle".)

- [x] **Web UI bundle** (Next.js + TypeScript + Tailwind) **S**. Search box, results list with ranking-explanation badges (reads `breakdown`), language/repo filters (the API already supports them), a banner when `degraded` is non-empty, and one Playwright e2e smoke test. Also warm the embedding model on API boot (fire-and-forget, ~15 min) so the first search isn't slow. Merged from: web UI + web filters + Playwright + the warm-up half of the readiness check.
  - [x] Slice 1: `apps/web` scaffold (Next 16, React 19, Tailwind 4); server-rendered search page at `/` (`?q=`), results list with GitHub deep links, "why it ranked here" bars from `breakdown`, degraded banner and error notices. 47 unit tests on the pure logic; smoke-tested against the real api and stores.
  - [x] Slice 2 (2026-12-07): language dropdown and repo box (with suggestions) filled from a new `GET /search/facets` (what actually exists in the index, not a hard-coded list); filters live in the URL; the api loads the embedding model right after it starts listening (first search after boot: 72 ms, was ~1.3 s cold); one Playwright smoke test (`pnpm --filter web e2e`) runs the production build in a real browser against a small fake api, so it needs no Docker. It caught a real bug: "clear filters" left the old repo in the box. 64 web unit tests; api now 175 unit + 25 integration. The CI job for the e2e test is in the CI bundle.
- [x] `services/ingestion-worker`: build a **multi-repo corpus** (10–20 varied repos: Python, TS, Go; popular + obscure + stale + fresh) **S**. *Learned:* the dev index is one repo, so popularity/recency add a constant and can't be tested, and its changelog dominates every query. Needs a `GITHUB_TOKEN` (no scopes). Measure embedding time on 2 repos first.
  - [x] Slice 1: `repos.yaml` is now 15 repos (5 Python, 2 JS, 3 TS, 5 Go) with varied stars/recency; exclude matching fixed (directory names match whole path segments, other patterns are filename suffixes, so `test/` no longer drops `latest/`); `--dry-run` reports files and GitHub requests per repo against the remaining quota. Measured: **983 files = 1013 requests**, so it needs a token (60/hour unauthenticated) and uses ~20% of 5000/hour. No caching needed at this size.
  - [x] Slice 2 (2026-12-07): real ingestion with a `GITHUB_TOKEN`: **15 repos, 981 files, 3914 chunks, 8.4 min**, exit 0, no errors (2 files skipped as empty). OpenSearch and pgvector hold the same 3914 chunks over the same 15 repos. Chunks per repo: zod 1403, click 472, httpx 299, structlog 282, class-validator 228, zerolog 220, cobra 205, express 194, requests 183, chi 179, class-transformer 100, mux 63, httprouter 38, p-limit 30, records 18. By language: ts 1374, md 983, py 804, go 551, js 145, tsx 57. **For the ranking evaluation:** zod is 36% of the corpus and markdown is 25%, so expect both to dominate results until tuned.
- [x] `services/ingestion-worker`: **archive downloads** **S**. Each repo is fetched as one archive (`GET /repos/{o}/{n}/tarball`) instead of one request per file: **2 requests per repo, so the 15-repo corpus costs 30 instead of 1013 and no longer needs a `GITHUB_TOKEN`**. Verified without a token against the indexed corpus: 14 of 15 repos give identical chunks; zod gives 15 fewer because two symlinks (`README.md`, `CLAUDE.md`) are no longer indexed as duplicates of their targets. Those 15 stay in the dev index until it is rebuilt or pruning exists (see "Grow the corpus").
- [x] **CI bundle** **S** (2026-12-08). Two new CI jobs. `api-integration-tests` runs the api's integration specs against OpenSearch and pgvector service containers (CI now runs all **200** api tests, it ran 175 before) and caches the ~90 MB model. `e2e-tests` runs the Playwright test (browser cached; HTML report uploaded on failure). Verified on the PR: both caches missed on the first run and hit on a re-run. The Postgres schema needed no extra step, because the specs apply the committed fixture themselves. Also fixed the root `test:e2e` script, which pointed at a script that did not exist.
- [x] **Ranking evaluation + tuning** **O then S**. Method, baseline, experiments and decision rule: `docs/ranking-evaluation.md`. *Search-quality milestone after this item.*
  - [x] Slice 1 (2026-12-08, Opus): 60 labelled queries (36 dev, 24 held-out test) plus 8 with no answer, a frozen capture of both retrievers' hits, offline scoring (`pnpm --filter api eval`), and a quality floor in the unit tests. Measured on a clean corpus in separate stores (3,900 chunks). Labels then reviewed by ChatGPT and checked against the source. Baseline nDCG@10 **0.546**, against 0.527 for keyword search alone: not a clear win yet. No ranking change was made.
  - [x] Slice 2 (2026-12-19, Opus): **dev 0.546 → 0.653, held-out test 0.533 → 0.614**, both with intervals above 0. Re-weighting and RRF did nothing, so the work moved to the retrievers, found by checking where each answer sat in each list. Keyword: the tokenizer cut at whitespace only (whole names never indexed from code), and a new `defines` field rewards the chunk that defines the searched name. Semantic: the model read only the first 256 of a median 558 word-pieces, so chunks are embedded as windows and score as their best one (bge-small was screened and lost). New tools: `src.reindex`, `src.reembed`. Weights unchanged. The test split is now spent.

## Next: fast path to a public demo

(Reordered 2026-12-19: the goal is a public, usable instance quickly. Hosting must cost nothing for now:
free options were researched in `docs/hosting-options.md`.)

- [x] **Docker bundle** **S**. Dockerfiles for api (model baked in, 618 MB), web (Next standalone, 367 MB) and worker (CPU PyTorch, model baked in) + Compose profiles (`app`, `worker`) + CI job `docker-stack` that runs the whole stack from the images (worker indexes a repo, api and web answer a search, api image embeds offline at parity). **Measured api memory: 231 MiB idle, 279 MiB peak at 20 concurrent searches**: a 512 MB free instance is enough. Details: `docs/tech-stack.md`.
- [ ] **Free public deploy** **O then S**. Web on Vercel, api on Render, Postgres on Neon, OpenSearch on Aiven.
  - [x] Make the api ready for hosted stores (2026-12-27): a login inside `OPENSEARCH_HOST`, survives connections the database closes, no database details in public responses, one embedding thread so 0.1 CPU is enough, a page that retries while a sleeping api starts.
  - [x] Deploy kit (2026-12-27): `render.yaml`, `apps/web/vercel.json` and the guide `docs/deploy.md`, rehearsed locally against stores with TLS and passwords and an api limited to 0.1 CPU / 512 MB.
  - [x] Rehearse the guide from start to finish (2026-12-27), which fixed what a first visitor would have met: a dead end when the host answers for a sleeping api with an error status, 15 seconds of unexplained grey boxes, and results without filters.
  - [ ] Create the four accounts, fill the stores and deploy, following `docs/deploy.md` (needs the repository owner; never commit the secrets). Then add the URL to the README and to the GitHub "About" box.
- [x] **Load test** **S** (2026-12-27). k6 script `infra/load/search.js`; at 1 CPU / 512 MB the api serves 50 searches/s at p50 12 ms, p95 15 ms, and queues at about 110/s. It also found that the model's thread pool ignored the container's CPU limit: p95 599 → 17 ms with one thread. Method and limits: `docs/performance.md`.
- [x] **README polish** **S** (2026-12-27). Demo GIF, performance section, hosting guide.

## Then: quality

- [x] `services/ingestion-worker`: **fix markdown line numbers** (2026-12-22). `chunk_markdown` now finds paragraphs in the original line list (LF/CRLF, any run of blank or whitespace-only lines) and a chunk's text is exactly its source lines; 12 regression tests. **Still to do:** line numbers are part of the chunk id, so existing stores keep the old Markdown ranges until rebuilt into fresh stores, and the evaluation capture (`candidates.json`) still holds the old chunks: re-capture against rebuilt eval stores before quoting new numbers.
- [ ] **Query-dependent weights** **O**. On held-out queries keyword search alone (0.628) still edges out hybrid (0.614), and semantic alone wins on paraphrases. Try keyword-heavy weights for a single identifier and semantic-heavier ones for a sentence. Write new held-out queries first: the test split was used on 2026-12-19.
- [x] **Relevance cut-off for meaning-only matches** **S** (2026-12-27). Measured and rejected: a minimum similarity that
  empties most nonsense pages (0.35: 60 of 80) also hides right answers to misspelled names (13 of 33). Nothing is
  hidden; when none of the results shown is a keyword match, the page says they were found by meaning only.
  Details: `docs/ranking-evaluation.md`, tuning log 5.
- [ ] **"Did you mean" for misspelled names** **S**. When keyword search returns nothing at all, ask OpenSearch's term suggester for
  the nearest name in `defines` and offer it as a link. Measured before building: the right name for 97 of 106
  misspellings, never a wrong one, and nothing for 83 nonsense and off-topic words. Needs a field in the `/search`
  response and the name's original spelling (the index compares in lower case).
- [ ] `apps/api`: Redis caching layer **S**. Key = query + filters + limit + weights version; short TTL; fail open if Redis is down.

## Grow the corpus: index any public repo on demand

(Added 2026-12-07; moved after the public demo on 2026-12-19. A fixed repo list is too small for a lasting product. Storage is not the limit:
15 repos take 18 MB across both stores, so 1,000 similar repos would be roughly 1.2 GB before the
vector index. Embedding time is: about 9 hours for 1,000 repos on a laptop CPU. Comes after the
ranking evaluation, which needs a corpus that does not change, and before Docker/Terraform, because
the queue and worker change what gets deployed.)

- [ ] **On-demand indexing** **O then S**. A user enters `owner/repo`; the api queues a job in Redis, a long-running worker indexes it, and the UI shows its status until it is searchable. Design first: job states, retries, duplicate requests for the same repo, and abuse limits (requests per client, files and chunks per repo, *decompressed* archive size; today only the 200 MB download is capped).
- [ ] **Keep it fresh** **S**. Scheduled re-index that embeds only changed files (compare content hashes) and deletes chunks of files that changed, shrank or disappeared, in both stores. Today nothing is ever deleted, so removed code stays searchable.
- [ ] **Vector index** **S**. Add an HNSW index in pgvector; today every semantic query compares against every window (~3 per chunk). An HNSW index cannot serve the `GROUP BY` over windows: take the nearest N windows first, then group. Measure latency and recall against the exact scan, including with language/repo filters (an approximate index can return too few rows when a filter is selective).

## Later: the Azure/AKS showcase

(Optional. Azure's free credit is $200 for 30 days, so this is a one-day demo, not hosting.)

- [ ] Decide OpenSearch hosting (in-cluster vs managed) and how the ingestion worker runs (always-on Deployment vs scaled from the queue length). Decide **before** Terraform; it drives cost and module design **O**
- [ ] Terraform: networking + AKS + OpenSearch modules **O**. Validate with `terraform plan` before touching Azure.
- [ ] **Deploy bundle**: deploy to Azure (start the free-credit clock only when Terraform plans cleanly), capture demo recording + screenshots, then `terraform destroy` the same day and document reproduction steps in the README **O** for debugging, **S** for docs

## Stretch (only if time)

- [ ] Stars / recency filters: needs new filter support in both retrievers (OpenSearch `range`, SQL `WHERE`) plus UI controls **S**