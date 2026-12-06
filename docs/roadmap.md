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
- [ ] Ranking evaluation + tuning: small labelled query set (multi-repo index) → measure before changing anything. Open questions (see `docs/ranking.md` § Known limitations): semantic is effectively under-weighted (cosine ~0.1–0.45 vs max-normalised BM25); priors untested across repos; changelog dominance (path prior?); stemming for prose vs leaving it to semantic **O** for the method, **S** to run
- [ ] `apps/api`: `/search` endpoint with per-result score breakdown + readiness check **S**
- [ ] `apps/api`: Redis caching layer **S**
- [ ] `apps/web`: search UI, results list, ranking-explanation badges **S**
- [ ] `apps/web`: filters (language, repo, stars, recency) **S**
- [ ] Integration tests (API against real OpenSearch + pgvector in CI) **S**
- [ ] Playwright e2e tests **S**
- [ ] GitHub Actions: e2e + build jobs (lint/typecheck/unit/integration/security-scan exist) **S**
- [ ] Terraform: networking + AKS + OpenSearch modules **O**
- [ ] Deploy to Azure (free credit window), capture demo recording + screenshots
- [ ] `terraform destroy`, document reproduction steps in README
- [ ] k6 load test, capture p50/p95 latency numbers for resume bullet **S**
- [ ] Final README polish (architecture diagram, benchmark numbers, GIF demo) **S**
