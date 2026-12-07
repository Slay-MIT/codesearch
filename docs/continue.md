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

Reordered 2026-12-06: the **web UI comes first** so every later change (corpus,
tuning) can be tried by typing queries into a page instead of editing URLs, and
steps that touch the same files were merged into "bundles" (no scope was dropped).

**Model key:** Sonnet for well-specified building, tests and docs; Opus only where
marked (design decisions, Terraform, hard debugging). Claude cannot change the model of the
session it runs in (only `/model` can), so in an Opus session it hands Sonnet items to a
Sonnet subagent and reviews the result.
**Times are my estimates**, for focused work including review and CI waits,
good to about ±50%; infra items are the least predictable.

| # | Item | Model | Est. time | Notes |
|---|---|---|---|---|
| 1 (slice 1 done, slice 2 next) | **Web UI bundle**: Next.js search page, results + ranking badges, language/repo filters, degraded banner, one Playwright smoke test, plus model warm-up on API boot | Sonnet | 6–8 h (2 sessions) | Merges old UI + filters + Playwright + the warm-up half of readiness. The API already supports the filters. |
| 2 (done) | Multi-repo corpus (15 repos), then archive downloads | Sonnet | done | 2 GitHub requests per repo; no token needed at this size. |
| 3 | **CI bundle**: api integration tests + UI e2e job in one `ci.yml` pass | Sonnet | 1.5–2 h | Cache the ~90 MB model; Postgres service needs the schema fixture. |
| 4a | Ranking evaluation: design the method (labelled queries, MRR / precision@k) | **Opus** | 1–1.5 h | |
| 4b | Ranking evaluation: run, tune weights, update `docs/ranking.md` | Sonnet | 2–3 h | Semantic under-weighting, priors, changelog dominance, stemming. |
| | **Resume-ready milestone** (items 1–4b) | | **12–16.5 h** | A working, tuned, tested, searchable demo. |
| 5 | Redis cache | Sonnet | 1.5–2 h | Key = query + filters + limit + weights version. Fail open. |
| 5a | On-demand indexing: design (job states, retries, abuse limits) | **Opus** | 1–1.5 h | Added 2026-12-07. Gives the README's Redis job queue a purpose. |
| 5b | On-demand indexing: build (api endpoint, queue, worker loop, UI status) | Sonnet | 5–7 h (2 sessions) | |
| 5c | Keep it fresh: changed files only, delete removed chunks | Sonnet | 2–3 h | |
| 5d | Vector index (HNSW) with latency + recall measurement | Sonnet | 1.5–2 h | Check recall with filters on. |
| 6 | **Docker bundle**: Dockerfiles + `/ready` (already built) + image-build CI job | Sonnet | 2.5–3.5 h | Bake the model into the api image. |
| 7 | Hosting decisions (OpenSearch in-cluster vs managed; how the worker scales) | **Opus** | ~1 h | Before Terraform. |
| 8 | Terraform: networking + AKS + OpenSearch | **Opus** | 6–8 h (2 sessions) | Validate with `terraform plan` before touching Azure. |
| 9 | **Deploy bundle**: deploy, record demo, `terraform destroy` same day, reproduction docs | **Opus** (debugging), Sonnet (docs) | 4–6 h | Start the free-credit clock only once #8 plans cleanly. |
| 10 | k6 load test (p50/p95, cold vs warm) | Sonnet | ~1.5 h | |
| 11 | README polish (diagram, numbers, GIF) | Sonnet | ~2 h | |

**Total as estimated on 2026-12-06: roughly 30–40 focused hours; items 5a–5d add about 10–13.** The merges save about 5 h by
avoiding repeated setup and context switches. They don't make the project cheap:
the remaining time is real building and the cloud work.

## Suggested sessions (each about 3–4 h; written before 5a–5d were added, which go between 5 and 6)

| Session | Contents | Models |
|---|---|---|
| 2 (next) | #1 web UI, part 1: scaffold, search box, results list, ranking badges | Sonnet |
| 3 | #1 part 2: filters, degraded banner, warm-up, Playwright; then #2 corpus | Sonnet |
| 4 | #3 CI bundle, then #4a evaluation design | Sonnet then Opus |
| 5 | #4b run + tune, then #5 Redis | Sonnet |
| 6 | #6 Docker bundle | Sonnet |
| 7 | #7 hosting decisions, start #8 Terraform | Opus |
| 8 | Finish #8 Terraform | Opus |
| 9 | #9 deploy bundle | Opus then Sonnet |
| 10 | #10 k6, #11 README polish | Sonnet |

## Decisions for you (cost/quality trade-offs; none applied)

I only merged steps where nothing is lost. These would save more, but each costs
something, so they're your call:

1. **Stop at the milestone (items 1–4b) plus README polish, and treat cloud as phase 2.**
   About 14–19 h total and a strong, complete, tested project; no Azure deploy or
   load-test numbers on the resume. Decide after the milestone.
2. **Leaner Terraform** (one root module, in-cluster stores instead of separate
   networking/OpenSearch modules): saves about 2–3 h, but weakens the "modular IaC
   mirroring production" story that is the point of the cloud half.
3. **Drop the Redis cache** (saves 1.5–2 h): the README architecture and the
   p50/p95 story use it, so the README would need editing. Mild quality loss.
4. **Stars/recency filters** are a stretch item (they need new API and query support),
   not part of the UI bundle.

**On the timeline:** the full scope (30–40 h) fits a week only at roughly 5–6 h
a day, and 2–3 projects at this depth in one week is not realistic. Your own
project rules say depth over breadth (fewer projects, each production-grade).
My suggestion: finish CodeSearch to the milestone first; give the other projects
a deliberately smaller scope rather than trimming this one's quality.
## How we work (standing rules, also in `CLAUDE.md` and memory)

- `/next` builds one roadmap item end to end; `/wrap-up` ends a session.
- Explain each step in detail: what, why, how it fits. Name the tech stack used
  and why, and add it to `docs/tech-stack.md` when an item is finished.
- Open PRs automatically with `gh`, and merge them once CI is green (user, 2026-12-07). Stop and
  report after each roadmap item, and ask before anything risky: cost, secrets, deleting data,
  rewriting `main`. Stacked PRs: merge the parent first, then
  retarget the child to `main`. Check a PR is still open before pushing to its branch.
- Tests: unit with fakes; integration against Docker gated by `RUN_INTEGRATION=1`.
  Run the whole suite before claiming done.
- PowerShell 5.1: no `&&`; write multi-line commit messages to a file and use
  `git commit -F`.
