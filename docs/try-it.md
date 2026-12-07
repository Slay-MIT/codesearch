# Try it yourself — how CodeSearch works and how to poke at it

## What is going on (the 60-second version)

CodeSearch lets you search other people's open-source code. There are two halves:

```
 INGESTION (Python, run by hand)               QUERY (NestJS API, always running)
 ───────────────────────────────               ──────────────────────────────────
 GitHub repo                                   you ──GET /search/lexical?q=...──▶ API
   │ list + download files                                                         │
   ▼                                                                               ▼
 chunk files (60-line windows / paragraphs)                          OpenSearch  (keyword / BM25 search)
   │                                                                 ── later: Postgres+pgvector (meaning search)
   ├─▶ embed each chunk -> 384 numbers (the "meaning")               ── later: fuse both + stars + recency
   ▼
 write each chunk to BOTH stores (same id, so re-running is safe)
   • OpenSearch  → "which chunks contain these words?"   (built, queryable now)
   • Postgres    → "which chunks mean something similar?" (stored; API side not built yet)
```

**Today you can run the whole left side and query both halves of the right side** (keyword at
`/search/lexical`, meaning at `/search/semantic`). The fusion of the two (the project's core
idea) is `GET /search`; the web UI comes after that (`docs/roadmap.md`). The fusion maths has its
own tests: `pnpm --filter api exec jest src/ranking`.

Why two stores? Keyword search is exact (finds `RateLimiter` when you type that) but blind to
meaning; semantic search finds "throttle requests" for a "rate limit" query but is fuzzy about
exact names. Fusing both, plus repo stars and recency, is the differentiator.

## One-time setup

```powershell
# 1. Start the databases (OpenSearch, Postgres+pgvector, Redis). Needs Docker Desktop running.
cd D:\Coding\Projects\codesearch
docker compose -f infra/docker/docker-compose.yml up -d
docker ps          # all three should say (healthy); OpenSearch takes ~30s

# 2. Install API dependencies
pnpm install
```

## Put some code into the index (ingestion)

Needs the full Python environment (includes the embedding model; first run downloads ~90 MB).

```powershell
cd services\ingestion-worker
python -m venv .venv-full
.venv-full\Scripts\pip install -r requirements-dev.txt     # slow once (torch)
.venv-full\Scripts\python -m src.cli --repo psf/requests --max-files 5
```
You should end with `done: 1 repos, 5 files, 48 chunks`. `--max-files` keeps it small; drop it to
index a whole repo. No GitHub token is needed: each repo costs 2 requests and GitHub allows 60 an
hour without one. To index more than about 30 repos an hour, set `$env:GITHUB_TOKEN` (a token with
**no scopes**; never commit it).

**Before indexing the whole 15-repo corpus, check what it costs** (works in the lean venv,
needs no Docker, downloads and writes nothing):

```powershell
.venv\Scripts\python -m src.cli --dry-run
```
It prints the files per repo (they drive embedding time) and compares the GitHub requests a real
run needs (30 for 15 repos) with your remaining quota. Exit code 3 means the quota is too small:
wait for the reset or set `$env:GITHUB_TOKEN`. The dry run itself also uses 2 requests per repo.
`--repo OWNER/NAME` and `--max-files N` work with `--dry-run` too.

## Run the API and open it

```powershell
cd D:\Coding\Projects\codesearch
pnpm --filter api build
node apps/api/dist/main.js          # leave running; Ctrl+C to stop
```

Open these in your browser (Firefox pretty-prints JSON):

| URL | What you should see |
|---|---|
| <http://localhost:3001/health> | `{"status":"ok",...}` — the server is up (liveness; never checks dependencies) |
| <http://localhost:3001/ready> | `{"ready":true,"checks":[opensearch, postgres, embedding-model]}`. The first call loads the model (~2 s), later calls are tens of ms. Stop Docker (or set `OPENSEARCH_HOST` to a dead port) and it returns **503** naming the failing check, while `/health` stays 200 |
| <http://localhost:3001/search/lexical?q=session%20adapter&limit=3> | 3 chunks from psf/requests, each with `bm25` score, `stars`, `pushedAt` |
| <http://localhost:3001/search/lexical?q=setup&language=py> | only `.py` files (`language` filter) |
| <http://localhost:3001/search/lexical?q=requests&repo=psf/requests> | filter by repo |
| <http://localhost:3001/search?q=how%20do%20I%20retry%20failed%20requests&limit=3> | **The real endpoint.** Fused results; each has `score` and a `breakdown` (`signals`, `contributions`, `raw`, `matchedBy`). `degraded` lists any retriever that was down |
| <http://localhost:3001/search/lexical> | 400 `q is required` (input validation) |
| <http://localhost:3001/search/semantic?q=how%20do%20I%20retry%20failed%20requests&limit=3> | nearest chunks by meaning, each with `similarity` (cosine, ~0–1). First query ~1 s (model load; the very first run also downloads ~90 MB), then tens of ms |
| <http://localhost:3001/search/semantic?q=timeout&language=py> | same filters as lexical |
| <http://localhost:3001/search/facets> | the languages and repos that exist in the index, with chunk counts, most common first (this fills the UI's dropdowns) |

Things worth trying, and what they teach:
- Search `RateLimiter`, then `rate limiter`: same hits — the code-aware analyzer splits
  camelCase/snake_case. (The default analyzer would find nothing for the second.)
- Search `request` vs `requests`: different counts. There is no stemming; that's a known
  limitation, and exactly the gap the semantic half will cover.
- Look at `bm25`: higher = better match *within this one query*; it is not a 0–1 score, which
  is why fusion has to normalise it.
- Search the same question on `/search/lexical` and `/search/semantic`. Semantic finds
  paraphrases with no shared words, but on psf/requests it loves `HISTORY.md` (changelog prose
  talks about everything). Neither side alone is good, which is the case for fusion.

## Open the web UI

With the api running as above (port 3001), in a second terminal:

```powershell
cd D:\Coding\Projects\codesearch
pnpm --filter web dev               # http://localhost:3000 ; Ctrl+C to stop
```

Type a query and press Enter. What to look at:
- The URL becomes `/?q=your+query`: every search is a shareable link, and Back works.
- Each result shows its repo and file (a link to the exact lines on GitHub), the fused
  `score`, stars, how long ago the repo was pushed, and which retrievers matched it.
- **The four bars are the point of the project:** keyword, meaning, popularity, recency, each
  sized by its share of the final score, biggest first. Hover a bar for the raw BM25 / cosine value.
- Search `RateLimiter` (an exact identifier) and then `how do I retry failed requests` (a concept):
  watch the keyword bar dominate the first and the meaning bar the second.
- **Filters:** pick a language, type or pick a repo (the suggestions show chunk counts), press Search. The
  URL gains `&language=ts&repo=...`; "clear filters" removes them. Try `RateLimiter` with language `go`
  versus `ts`. If the api is down the filters disappear, but the search box still works.
- Stop the api and search again: you get a clear "Search is unavailable" notice, not a crash.
  If only one store is down you get the other side's results plus a yellow "Partial results" banner.
- When the api starts it loads the embedding model in the background ("embedding model ready (… ms)"
  in its log), so your first search does not wait for it.
- The web app finds the api at `API_URL` (default `http://localhost:3001`):
  `$env:API_URL="http://localhost:3011"; pnpm --filter web dev` to point it elsewhere.

## Run the browser test

```powershell
pnpm --filter web exec playwright install chromium   # once; ~170 MB into your user cache
pnpm --filter web e2e                                # needs no Docker and none of your servers
```

It builds the web app, starts a fake api on port 3101 and the app on 3100, and drives a real Chromium
through search, filters and the two failure states. After a failure, `pnpm --filter web exec playwright
show-trace <the trace.zip it names>` replays it.

## Look at the data directly

- OpenSearch: <http://localhost:9200/code_chunks/_count> and
  <http://localhost:9200/code_chunks/_search?q=content:session&size=1&pretty>
- Postgres: `docker exec -it codesearch-postgres psql -U codesearch -c "select repo, path, stars, pushed_at from code_chunks limit 5;"`

## Run the tests

```powershell
# API: unit + endpoint tests (no databases needed)
pnpm lint; pnpm typecheck; pnpm test

# API + Python "integration" tests = the real OpenSearch/Postgres from Docker,
# plus the real embedding model (checks it matches the Python vectors)
$env:RUN_INTEGRATION="1"
pnpm test
cd services\ingestion-worker; .venv\Scripts\python -m pytest tests -q   # lean venv, no torch
```
Unit tests use fakes (fast, run anywhere, e.g. in CI); integration tests use the real
services and clean up after themselves, so they're safe to run against your dev data.

## Troubleshooting

- `pnpm` / `python` / `docker` "not recognized": the folder is missing from your *User* PATH
  (see `D:\Coding\.claude\CLAUDE.md`), or VS Code needs a full quit + relaunch to pick up PATH changes.
- API won't start with `EADDRINUSE`: something is already on port 3001 — stop the old server
  (`Get-NetTCPConnection -LocalPort 3001` shows the pid; `Stop-Process -Id <pid>`).
- API returns 502 "OpenSearch unreachable": the containers aren't up (`docker ps`).
- Empty results: nothing ingested yet, or the word isn't in the indexed chunks.
