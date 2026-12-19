# Continue here: start-of-session guide

Written 2026-12-06, updated 2026-12-19 after the ranking tuning. Read this first in a new chat,
then `CLAUDE.md` and `docs/roadmap.md`.

## Paste this to start the next chat

> Read `docs/continue.md`, `CLAUDE.md` and `docs/roadmap.md` in
> `D:\Coding\Projects\codesearch`. Run the "Session-start checks" from
> continue.md, report anything that doesn't match, then run `/next`.
> Reminders: explain every step in detail (what, why, how it fits, and the tech
> stack choice, recorded in `docs/tech-stack.md`); open PRs automatically.

## State on 2026-12-19 (verify; don't trust)

- `main` = everything merged through the ranking-tuning PR (branch `feat/ranking-tuning`).
- Tests: api **192 unit + 27 integration**, worker **153 unit + 15 integration**, web **64** + 1
  Playwright test; lint and typecheck clean; CI green.
- **Built:** ingestion (archive download, chunk, `defines` names, window embeddings, dual write, CLI,
  `src.reindex`, `src.reembed`); api (`/search` with fusion and degraded mode, `/search/facets`,
  `/health`, `/ready`, in-process embedding model); web UI with filters; ranking evaluation and tuning
  (nDCG@10 dev 0.546 → 0.653, held-out 0.533 → 0.614).
- **Local dev stores are stale** until rebuilt once (no GitHub; commands in `CLAUDE.md` → dev commands):
  `src.reindex` into `code_chunks_v2` and set `OPENSEARCH_INDEX=code_chunks_v2`, then `src.reembed`.
  Until then semantic search returns nothing locally. The evaluation stores are already rebuilt
  (`code_chunks_eval_v3`, `codesearch_eval` with `chunk_windows`).
- **Not built:** Docker images, public deploy (free options: `docs/hosting-options.md`), k6 numbers,
  README polish; later: markdown line-number fix, query-dependent weights, Redis, on-demand indexing.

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
| 1–4 (done) | Web UI, corpus, CI, ranking evaluation + tuning | | done | **Search-quality milestone reached 2026-12-19.** |
| 5 | **Docker bundle**: Dockerfiles, full-stack Compose, image-build CI; measure api memory | Sonnet | 2.5–3.5 h | The memory number decides the hosting option. |
| 6 | **Free public deploy** (`docs/hosting-options.md`) | **Opus** then Sonnet | 2–4 h | The user creates accounts; secrets never committed. |
| 7 | k6 load test (p50/p95, cold vs warm) | Sonnet | ~1.5 h | |
| 8 | README polish (diagram, numbers, GIF) | Sonnet | ~2 h | |
| later | Markdown line numbers; query-dependent weights (new held-out queries first); Redis; on-demand indexing; HNSW; Azure/AKS one-day showcase | mixed | 20+ h | See `docs/roadmap.md`. |

## Decisions for you (cost/quality trade-offs; none applied)

I only merged steps where nothing is lost. These would save more, but each costs
something, so they're your call:

1. **Stop at the milestone (items 1–4b) plus README polish, and treat cloud as phase 2.**
   About 14–19 h total and a strong, complete, tested project; no Azure deploy or
   load-test numbers in the README. Decide after the milestone.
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
