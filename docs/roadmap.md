# Build Roadmap

Tracking progress so we can pick up cleanly across sessions.
Suggested model per item: **S** = Sonnet (routine), **O** = Opus (design-heavy).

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

## Next: make it a real search engine (API + data)

- [x] `apps/api`: `GET /search`: both retrievers in parallel (`Promise.allSettled`) → `fuse()` → per-result breakdown. Failure policy: one retriever down → the other's results + `degraded` flag; both down → 502; a bug → 500. Candidate pool per retriever = max(50, limit) so fusion can re-rank beyond `limit`.
- [ ] `apps/api`: readiness check **S**. `/health` stays liveness-only; `/ready` checks OpenSearch + Postgres and **warms the embedding model**, so no user eats the ~1 s first-query model load.
- [ ] `services/ingestion-worker`: build a **multi-repo corpus** (10–20 varied repos: Python, TS, Go; popular + obscure + stale + fresh) **S**. *Learned:* the dev index is one repo, so popularity/recency add a constant and can't be tested, and its changelog dominates every query. Ranking can't be judged until this exists.
  - [x] Slice 1: `repos.yaml` is now 15 repos (5 Python, 2 JS, 3 TS, 5 Go) with varied stars/recency; exclude matching fixed (directory names match whole path segments, other patterns are filename suffixes, so `test/` no longer drops `latest/`); `--dry-run` reports files and GitHub requests per repo against the remaining quota. Measured: **983 files = 1013 requests**, so it needs a token (60/hour unauthenticated) and uses ~20% of 5000/hour. No caching needed at this size.
  - [ ] Slice 2: set `GITHUB_TOKEN`, run the real ingestion (needs Docker up and `.venv-full`), check both stores, then tick this item. Record per-repo chunk counts here.
- [ ] Ranking evaluation + tuning **O** for the method, **S** to run. Build a small labelled query set on the multi-repo corpus, measure (e.g. precision@k / MRR) **before** changing anything. Open questions (`docs/ranking.md` § Known limitations): semantic is effectively under-weighted (cosine ~0.1–0.45 vs max-normalised BM25); are popularity/recency priors helping or hurting; changelog dominance (path/doc-type prior?); stemming for prose vs leaving it to semantic.
- [ ] `apps/api`: Redis caching layer **S**. Cache key must include query + filters + limit (and the weights version, so retuning invalidates it). Short TTL; fail open if Redis is down.

## Make it usable

- [ ] `apps/web`: search UI, results list, ranking-explanation badges **S**
- [ ] `apps/web`: filters (language, repo, stars, recency) **S**
- [ ] Integration tests (API against real OpenSearch + pgvector in CI) **S**. The specs exist and pass locally but CI doesn't run them. Needs the CI job to cache the ~90 MB model download, and the Postgres service needs the schema (use the committed schema fixture).
- [ ] Playwright e2e tests **S**

## Ship it

- [ ] **Dockerfiles** for api, web and ingestion-worker **S** (missing from the old plan, and AKS can't run anything without images). Bake the embedding model into the api image so pods don't download 90 MB at startup; size the pod memory request for the in-process ONNX model.
- [ ] GitHub Actions: e2e + image build jobs (lint/typecheck/unit/integration/security-scan exist) **S**
- [ ] Decide OpenSearch hosting (in-cluster vs managed) and ingestion trigger (Kubernetes Job/CronJob vs manual CLI). The README mentions a Redis "ingestion job queue", but nothing uses one, so cut it from the README or build it. Decide this **before** Terraform, because it drives cost and module design **O**
- [ ] Terraform: networking + AKS + OpenSearch modules **O**
- [ ] Deploy to Azure (free credit window), capture demo recording + screenshots
- [ ] `terraform destroy`, document reproduction steps in README
- [ ] k6 load test, capture p50/p95 latency numbers for resume bullet **S** (measure cold and warm separately, since the model load skews the first query)
- [ ] Final README polish (architecture diagram, benchmark numbers, GIF demo) **S**
