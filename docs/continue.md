# Continue here: start-of-session guide

Updated 2026-12-27. Read this first in a new session, then `CLAUDE.md` and `docs/roadmap.md`.

## Paste this to start the next session

> Read `docs/continue.md`, `CLAUDE.md` and `docs/roadmap.md`. Run the "Session-start checks", report
> anything that does not match, then run `/next`. Explain every step (what, why, how it fits).

## State on 2026-12-27 (verify; don't trust)

- **Built and tested:** ingestion (archive download, chunking with exact line ranges, `defines` names, window
  embeddings, dual write); api (`/search` with fusion and degraded mode, `/search/facets`, `/health`, `/ready`);
  web UI (filters, expandable numbered previews, retry while the api starts); ranking evaluation (held-out nDCG@10
  0.533 → 0.614); Docker images + Compose; CI with 9 checks; load test (50 searches/s at p95 15 ms on 1 CPU / 512 MB);
  hosting kit (`render.yaml`, `apps/web/vercel.json`, `docs/deploy.md`); a note when the results shown were found by meaning only.
- **Tests:** api **213 unit + 28 integration**, worker **170 unit + 15 integration**, web **74 unit + 10 browser**.
- **Pull requests:** #23 to #27 are merged into `main`. `gh pr list` shows what is waiting for the owner's review.
- **Local dev stores:** keyword index `code_chunks_v2` (set `OPENSEARCH_INDEX=code_chunks_v2` for the api, also before
  `docker compose`); `chunk_windows` is filled. The old `code_chunks` index is kept, unused.

## Next steps

| # | Item | Who / model | Notes |
|---|---|---|---|
| 1 | **Deploy** | owner creates the accounts, then Sonnet | `docs/deploy.md`. Then put the URL in the README and in GitHub's "About" box. |
| 2 | "Did you mean" for misspelled names | Sonnet | Measured first: the index names the right identifier for 97 of 106 misspellings. A new feature, so ask first. |
| 3 | Rebuild the evaluation stores and re-capture | Sonnet | The Markdown line fix changed chunk ids, so `candidates.json` still holds the old chunks. Ask first: it re-ingests the corpus. Never against the dev stores. |
| 4 | Query-dependent weights | Opus | Write new held-out queries first; the current test split is spent. |
| later | Re-index with deletion, on-demand indexing, HNSW, Redis cache, the AKS showcase | mixed | `docs/roadmap.md` |

**Model key:** Sonnet for well-specified building, tests and docs; Opus for design decisions and hard debugging.

## Session-start checks (about 5 minutes)

```powershell
git status                     # a markdown formatter may have rewritten docs/try-it.md: discard with git checkout
git switch main; git pull
docker compose -f infra/docker/docker-compose.yml up -d    # needs Docker Desktop running
docker ps                      # postgres / opensearch / redis all (healthy)
pnpm install --frozen-lockfile
pnpm lint; pnpm typecheck; pnpm test
```

If `docker` or `gh` are "not recognized", the PATH is stale. Use the full paths:
`$env:LOCALAPPDATA\Programs\DockerDesktop\resources\bin\docker.exe` and `C:\Program Files\GitHub CLI\gh.exe`.

If port 3001 is taken, an old api process or container still holds it: start the api on another port
(`$env:PORT=3011`) and wait for `/health` before querying.

## How we work (standing rules, also in `CLAUDE.md`)

- `/next` builds one roadmap item end to end; `/wrap-up` ends a session.
- Work on a branch, push it and open a pull request; keep its checks green. **The owner reviews and merges.** Never
  merge, enable auto-merge, force-push, push to `main`, deploy, create a release or change repository settings
  without being asked.
- Ask before anything that costs money, deletes data, or re-ingests the whole corpus.
- Explain each step: what, why, how it fits. Record the technology choice in `docs/tech-stack.md` when an item is done.
- Tests: unit with fakes; integration against Docker gated by `RUN_INTEGRATION=1`, on a disposable database. Run the
  whole suite before claiming done.
- PowerShell 5.1: no `&&`; write multi-line commit messages to a file and use `git commit -F`.
