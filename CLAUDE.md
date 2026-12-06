# CodeSearch — project context

Hybrid (lexical + semantic) search engine over open-source code/docs, with a
custom rank-fusion layer. Full architecture, ranking formula, and stack table
are in `README.md` — read that first. Build sequence and current checklist
are in `docs/roadmap.md` — check it before starting work and update it as
items complete. Full narrative of how this project's scope was decided
(including rejected alternatives) is in `docs/session-handoff.md`.

**Repo:** https://github.com/Slay-MIT/codesearch

## Current status (update this section as you go)

Built and passing (60 unit tests, see `services/ingestion-worker/tests/`):
- `src/config.py` — loads `config/repos.yaml` + env-based service config
- `src/chunker.py` — code (line-window) and markdown (paragraph-packed) chunking
- `src/github_fetcher.py` — lists/fetches repo files via GitHub API, filtered
  before download
- `src/embedder.py` — sentence-transformers wrapper (lazy import; tests fake
  the module so no torch/network needed to run them)
- `src/opensearch_writer.py` — bulk-index action building + index mapping
- `src/vector_store.py` — pgvector schema + upsert SQL building
- `src/models.py` — shared `ChunkRecord`, deterministic `chunk_id`
- `src/pipeline.py` — `IngestionPipeline`: fetch→chunk→embed→write to both
  stores; all collaborators injected (tests use fakes). Rate limit aborts the
  run; missing repo/file is skipped and counted.
- `src/cli.py` — `python -m src.cli [--repo OWNER/NAME] [--max-files N]`;
  exit codes: 0 ok, 1 some repos failed, 2 bad config/args, 3 rate-limited.

**Not yet built:** `apps/api` (NestJS — retrieval + rank fusion),
`apps/web` (Next.js — search UI), Terraform modules, real integration tests
against the Docker services (the CLI has never been run against live
OpenSearch/Postgres — only unit-tested with fakes).

## Local dev commands

```powershell
docker compose -f infra/docker/docker-compose.yml up -d   # OpenSearch, Postgres+pgvector, Redis
cd services/ingestion-worker
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements-dev.txt    # full deps, including torch — slow first install
pip install -r requirements-test.txt   # lean deps — what CI actually uses
python -m pytest tests/ -v
```

## Rules specific to this project

- The `opensearch-py`, `psycopg2`, and `sentence-transformers` imports in
  `src/*.py` are deliberately lazy (inside `__init__`/functions, not at
  module top) — keep this pattern for new modules in this service, so unit
  tests never need torch/a live DB to run.
- `requirements-test.txt` must stay a strict subset of `requirements-dev.txt`
  and only include what current tests actually need — don't bloat it with
  deps for code that doesn't exist yet.
- Chunk IDs are deterministic (hash of repo+path+line-range, not content) so
  re-ingestion is idempotent. Don't change `ChunkRecord.chunk_id` without
  updating both writers and the roadmap note about it.
- CI (`.github/workflows/ci.yml`): `pnpm install` is intentionally not
  `--frozen-lockfile` yet — switch it back once `apps/api`/`apps/web` exist
  and a real `pnpm-lock.yaml` is committed.
