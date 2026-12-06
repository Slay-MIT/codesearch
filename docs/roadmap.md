# Build Roadmap

Tracking progress so we can pick up cleanly across sessions.

- [x] Repo scaffolding (directory layout, README, docker-compose skeleton, CI skeleton)
- [ ] `docker-compose.yml` fully wired (OpenSearch, Postgres+pgvector, Redis)
- [x] `services/ingestion-worker`: GitHub repo fetcher + chunker
- [x] `services/ingestion-worker`: embedding generation + dual-index writer
- [x] `services/ingestion-worker`: `pipeline.py` (fetch -> chunk -> embed -> write) + `cli.py` entrypoint
- [ ] `services/ingestion-worker`: run the CLI end-to-end against the Docker services (needs integration test)
- [ ] `apps/api`: NestJS skeleton, health check, config module
- [ ] `apps/api`: lexical retrieval client (OpenSearch)
- [ ] `apps/api`: semantic retrieval client (pgvector)
- [ ] `apps/api`: rank-fusion module (the core differentiator) + unit tests
- [ ] `apps/api`: Redis caching layer
- [ ] `apps/web`: search UI, results list, ranking-explanation badges
- [ ] `apps/web`: filters (language, repo, stars, recency)
- [ ] Integration tests (API against real OpenSearch + pgvector in CI)
- [ ] Playwright e2e tests
- [ ] GitHub Actions: lint/typecheck/unit/integration/e2e/security-scan/build
- [ ] Terraform: networking + AKS + OpenSearch modules
- [ ] Deploy to Azure (free credit window), capture demo recording + screenshots
- [ ] `terraform destroy`, document reproduction steps in README
- [ ] k6 load test, capture p50/p95 latency numbers for resume bullet
- [ ] Final README polish (architecture diagram, benchmark numbers, GIF demo)
