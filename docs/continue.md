# Continue here: start-of-session guide

Written 2026-12-06 at the end of session 1. Read this first in a new chat, then
`CLAUDE.md` and `docs/roadmap.md`.

## Paste this to start the next chat

> Read `docs/continue.md`, `CLAUDE.md` and `docs/roadmap.md` in
> `D:\Coding\Projects\codesearch`. Run the "Session-start checks" from
> continue.md, report anything that doesn't match, then run `/next`.
> Reminders: explain every step in detail (what, why, how it fits, and the tech
> stack choice, recorded in `docs/tech-stack.md`); open PRs automatically.

## State at the end of session 1 (verify; don't trust)

- `main` = everything merged through PR #9. No PRs were open.
- Tests last run on current main: api **151 unit + 19 integration**, worker
  **67 unit + 11 integration**, lint and typecheck clean. CI is fully green,
  including `security-scan` (fixed in #8).
- **Built:** ingestion pipeline (fetch, chunk, embed, dual write, CLI);
  api: config, `/health`, lexical + semantic retrieval, query embedding
  (transformers.js, fp32), rank fusion (`src/ranking/`), `GET /search`
  (parallel retrieval, graceful degradation).
- **Not built:** readiness check, Redis cache, `apps/web`, Dockerfiles, api
  integration tests in CI, Playwright, Terraform, deployment.
- **Known weak spot:** ranking is untuned. Semantic is effectively
  under-weighted and the dev index is one repo whose changelog dominates
  (`docs/ranking.md` § Known limitations). Don't tune by eye: build the
  evaluation first.

## Session-start checks (about 5 minutes)

```powershell
cd D:\Coding\Projects\codesearch
git status                     # expect docs/try-it.md modified by a markdown formatter (not our content)
git checkout docs/try-it.md    # discard that formatter rewrite (decide first if you want it)
git switch main; git pull
docker compose -f infra/docker/docker-compose.yml up -d    # needs Docker Desktop running
docker ps                      # postgres / opensearch / redis all (healthy)
pnpm install --frozen-lockfile
pnpm lint; pnpm typecheck; pnpm test
```

If `docker` or `gh` are "not recognized", this machine's PATH is stale. Use the full paths:
- `C:\Users\shrey\AppData\Local\Programs\DockerDesktop\resources\bin\docker.exe`
- `C:\Program Files\GitHub CLI\gh.exe` (logged in as Slay-MIT over SSH)

Also: an old api process may still hold port 3001 (it was PID 34020 on
2026-12-06; likely gone after a reboot). For smoke tests start the api on a
different port (`$env:PORT=3011`) and wait for `/health` before querying.

Worktrees: session 1 used scratch git worktrees (separate checkouts) so the
main checkout's uncommitted edit wasn't disturbed. Clean up with
`git worktree prune` if the folders are gone.

## Remaining work: model, time, order

**Model key:** `/model sonnet` for well-specified building, tests and docs;
`/model opus` only where marked (design decisions, Terraform, hard debugging).
This matches the Pro-plan token budget in the project rules.
**Times are my estimates**, for focused work including review and CI waits.
Treat them as ±50%; infra items (Terraform, deploy) are the least predictable.

| # | Item | Model | Est. time | Notes |
|---|---|---|---|---|
| 1 | Readiness check (`/ready`; warms the embedding model) | Sonnet | 1–1.5 h | First query was ~1 s once and ~12 s another time; no user should pay it. |
| 2 | Multi-repo corpus (10–20 repos) | Sonnet | 1.5–2 h + ingest wall-clock | Needs a `GITHUB_TOKEN` (no scopes) for rate limits. Embedding on CPU may take a while: measure on 2 repos first. |
| 3a | Ranking evaluation: design the method (labelled queries, MRR / precision@k) | **Opus** | 1–1.5 h | Decide the metric, how queries are labelled, how weights get compared. |
| 3b | Ranking evaluation: run it, tune weights, update `docs/ranking.md` | Sonnet | 2–3 h | Open questions: semantic under-weighting, priors, changelog dominance, stemming. |
| 4 | Redis cache | Sonnet | 1.5–2 h | Key = query + filters + limit + weights version. Fail open if Redis is down. |
| 5 | api integration tests in CI | Sonnet | 1–1.5 h | Cache the ~90 MB model download; Postgres service needs the schema fixture. |
| 6 | Web UI (Next.js): search, results, ranking-explanation badges | Sonnet | 4–5 h | Consumes `GET /search`; badges read `breakdown`. |
| 7 | Web filters (language, repo, stars, recency) | Sonnet | 1.5–2 h | |
| 8 | Playwright e2e (one smoke test per UI) | Sonnet | 2 h | |
| 9 | Dockerfiles (api, web, worker) | Sonnet | 2 h | Bake the embedding model into the api image; size pod memory for it. |
| 10 | GitHub Actions: e2e + image-build jobs | Sonnet | 1.5–2 h | |
| 11 | Hosting decisions: OpenSearch in-cluster vs managed; how ingestion is triggered | **Opus** | ~1 h | Decide BEFORE Terraform; it drives cost and module design. Also cut or build the Redis "job queue" the README mentions. |
| 12 | Terraform: networking + AKS + OpenSearch modules | **Opus** | 6–8 h (2 sessions) | Validate with `terraform plan` locally before touching Azure. |
| 13 | Deploy to Azure, record demo + screenshots | **Opus** (debugging) | 3–5 h | Start the free-credit clock only when #12 plans cleanly. Keep this compact. |
| 14 | `terraform destroy` + reproduction steps in README | Sonnet | ~1 h | Do the same day as #13 so nothing keeps billing. |
| 15 | k6 load test (p50/p95, cold vs warm) | Sonnet | ~1.5 h | Needs the deployment (or a local stack) running. |
| 16 | Final README polish (diagram, numbers, GIF) | Sonnet | ~2 h | |

**Total: roughly 35–45 focused hours.** Opus items are about a quarter of
that, which keeps token use down.

## Suggested sessions (each about 3–4 h)

| Session | Contents | Models |
|---|---|---|
| 2 (next) | #1 readiness, #2 multi-repo corpus, #5 CI integration tests | Sonnet |
| 3 | #3a evaluation design, then #3b run + tune | Opus then Sonnet |
| 4 | #4 Redis cache, start #6 web UI | Sonnet |
| 5 | Finish #6, then #7 filters | Sonnet |
| 6 | #8 Playwright, #9 Dockerfiles, #10 Actions jobs | Sonnet |
| 7 | #11 hosting decisions, start #12 Terraform | Opus |
| 8 | Finish #12 Terraform | Opus |
| 9 | #13 deploy, #14 destroy + docs (same day) | Opus then Sonnet |
| 10 | #15 k6, #16 README polish | Sonnet |

**Resume-ready milestone:** after session 5 you have a working, tuned,
searchable demo with tests, which is already a strong portfolio piece even
before the cloud work.

## How we work (standing rules, also in `CLAUDE.md` and memory)

- `/next` builds one roadmap item end to end; `/wrap-up` ends a session.
- Explain each step in detail: what, why, how it fits. Name the tech stack used
  and why, and add it to `docs/tech-stack.md` when an item is finished.
- Open PRs automatically with `gh`. Stacked PRs: merge the parent first, then
  retarget the child to `main`. Check a PR is still open before pushing to its branch.
- Tests: unit with fakes; integration against Docker gated by `RUN_INTEGRATION=1`.
  Run the whole suite before claiming done.
- PowerShell 5.1: no `&&`; write multi-line commit messages to a file and use
  `git commit -F`.
