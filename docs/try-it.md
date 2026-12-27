# Run CodeSearch locally, end to end

This guide starts every piece on your machine, fills the search stores, and walks through a
checklist that exercises every feature, so you can spot anything that behaves oddly. Commands are
for Windows PowerShell; run them from the repository root unless a step says otherwise. On macOS or
Linux the commands are the same except for venv paths (`.venv-full/bin/python` instead of
`.venv-full\Scripts\python`) and environment variables (`export OPENSEARCH_INDEX=...` instead of
`$env:OPENSEARCH_INDEX = "..."`).

## What you will run

```
 browser ─▶ web (Next.js, :3000) ─▶ api (NestJS, :3001) ─┬─▶ OpenSearch (:9200)  keyword search
                                                          └─▶ Postgres (:5432)    meaning search
 ingestion worker (Python, run once) ─▶ fills both stores from GitHub
```

- **OpenSearch** holds every chunk of code for keyword (BM25) search, plus the names each chunk defines.
- **Postgres + pgvector** holds the same chunks and their embeddings (each long chunk is cut into
  windows the model reads in full).
- **The api** embeds your query, asks both stores in parallel, fuses the two lists and explains each score.
- **The web app** renders the results on the server and never talks to the stores directly.

## The short way: everything in Docker

If you only want to use CodeSearch (not change its code), Docker Desktop is all you need:

```powershell
# 1. Index the 15 bundled repositories (once; ~10 min). Also starts OpenSearch and Postgres.
docker compose -f infra/docker/docker-compose.yml --profile worker run --rm worker
# 2. Build and start the api and the web app; returns when search is ready
docker compose -f infra/docker/docker-compose.yml --profile app up -d --build --wait
```

Open <http://localhost:3000> and go to the checklist in step 5. Other worker commands:
`... --profile worker run --rm worker src.cli --repo owner/name` (re-index one repository from
`config/repos.yaml`; after adding a repository to that file, add `--build`, because the image copies the
config in at build time), `... run --rm worker src.cli --dry-run` (cost check). Stop the app with
`docker compose -f infra/docker/docker-compose.yml --profile app stop api web`; the stores keep running.

**On a machine whose data was rebuilt into `code_chunks_v2`** (see step 2 below), skip the worker
and point the api at that index first: `$env:OPENSEARCH_INDEX = "code_chunks_v2"`, then run command 2.
Compose reads the variable from your shell. The containers use ports 3000 and 3001, so stop
`pnpm dev` servers first.

The rest of this guide runs each piece from source, which is what you want when changing code.

## 0. Prerequisites (once)

| Tool | Version | Check with |
|---|---|---|
| Docker Desktop | running | `docker ps` |
| Node.js | 20.9 or newer | `node -v` |
| pnpm | 9 | `pnpm -v` |
| Python | 3.11 | `python --version` |

```powershell
pnpm install
```

## 1. Start the stores

```powershell
docker compose -f infra/docker/docker-compose.yml up -d
docker ps        # wait until codesearch-opensearch and codesearch-postgres say (healthy), ~30 s
```

This also starts Redis, which nothing uses yet. Data lives in Docker volumes, so it survives
`docker compose down` and restarts. (`down -v` deletes it.)

## 2. Fill the stores (once)

**On a new machine**, index the 15 bundled repositories. It needs no GitHub token and takes about
10 minutes on a laptop CPU, almost all of it embedding:

```powershell
cd services\ingestion-worker
python -m venv .venv-full
.venv-full\Scripts\pip install -r requirements-dev.txt     # slow once: downloads PyTorch (CPU)
.venv-full\Scripts\python -m src.cli --dry-run              # optional: files and GitHub requests, nothing written
.venv-full\Scripts\python -m src.cli                        # ends with "done: 15 repos, ..."
cd ..\..
```

To index one more public repository, first add it to `config/repos.yaml`
(`- {owner: tj, name: commander.js, languages: [js]}`), then run `--repo tj/commander.js` (add
`--max-files 20` for a quick test). `--repo` only selects from that file; an unknown name exits with
code 2 and says where to add it, so a typo never indexes the wrong repository. Each repo costs 2 GitHub requests; without a token GitHub allows 60 an hour, and
`$env:GITHUB_TOKEN` (a token with no scopes; never commit it) raises that.

**If your stores were filled before 2026-12-19** (the machine this project was built on): the
keyword index needs the new analyzer and the vectors need the new windows. Both are rebuilt from the
chunks already stored, with no GitHub calls and nothing deleted:

```powershell
cd services\ingestion-worker
.venv\Scripts\python -m src.reindex --source code_chunks --dest code_chunks_v2   # ~10 s
.venv-full\Scripts\python -m src.reembed                                         # ~6 min
cd ..\..
```

The api must then read the new index: set `$env:OPENSEARCH_INDEX = "code_chunks_v2"` in the api's
terminal (step 3) every time you open one. *This was done on 2026-12-19, so on that machine you only
need the environment variable.*

## 3. Start the api (terminal 1)

```powershell
$env:OPENSEARCH_INDEX = "code_chunks_v2"   # only if your data was rebuilt as above
pnpm --filter api dev                        # reloads on code changes; Ctrl+C to stop
```

Wait for `embedding model ready (... ms)`. Then check:

- <http://localhost:3001/health>: `{"status":"ok"}`. The process is up.
- <http://localhost:3001/ready>: `"ready":true` with three checks (opensearch, postgres,
  embedding-model). If it says 503, the report names what is missing and the api's log says why.

`pnpm --filter api build` then `node apps/api/dist/main.js` runs the production build instead.

## 4. Start the web app (terminal 2)

```powershell
pnpm --filter web dev        # http://localhost:3000
```

Open <http://localhost:3000>.

## 5. End-to-end checklist

Work through these in order. Each row says what should happen; anything else is worth noting.

| # | Do this | You should see |
|---|---|---|
| 1 | Search `HTTPAdapter` | The `class HTTPAdapter(BaseAdapter)` chunk of `psf/requests` `adapters.py` first. The URL becomes `/?q=HTTPAdapter`. |
| 2 | Search `merge_contextvars` | structlog's `contextvars.py`, where the function is defined, above its docs. |
| 3 | Search `show a progress bar while a long task runs` | `click.progressbar`, its examples, and the httpx progress-bar guide. |
| 4 | Search `don't block the app when the log output is slow` | structlog's logging best-practices page first, although it uses different words. |
| 5 | Look at the four bars on any result | keyword, meaning, popularity, recency, sized by their share of the score, biggest first. Hover one for the raw BM25 or cosine value. |
| 6 | Compare the bars for #1 and #4 | Keyword is the biggest bar on both. That is by design: BM25 is scaled so the best keyword hit of each query gets 1.0, while meaning keeps the raw cosine (a good match is 0.4 to 0.6), so it rarely fills its bar. `docs/ranking.md` explains why. |
| 7 | Click a result's file link | GitHub opens at the chunk's lines on the default branch (see known issues). |
| 7b | Search `HTTPAdapter`, then press Tab to the second result's "Show all 59 lines (HTTPAdapter on line 158)" button and press Enter (or click it) | The block expands in place and scrolls itself, not the page, to the flagged `class HTTPAdapter` line with a few lines of context above it. Focus stays on the button; the URL, query and filters do not change. "Show fewer lines" collapses it; expanding again scrolls to the match again. A result with no hidden literal match (for example a natural-language query) expands without scrolling. |
| 8 | Pick language `go`, search `middleware` | Only `.go` files. The URL gains `&language=go`. |
| 9 | Type or pick repo `go-chi/chi` | Only that repo. The suggestions show chunk counts. |
| 10 | Click "clear filters" | Filters gone, same query. |
| 11 | Press Back | The previous search and filters return (every search is a URL). |
| 12 | Search a nonsense word like `qwxzv`, then a misspelled name like `CliRuner` | Both pages say "These results were found by meaning only" above 10 results, with low scores (about 0.3, against 0.7+ for a good hit). For `CliRuner`, one of the first results still contains `CliRunner`. With a filter set, the note also suggests adjusting it. |
| 13 | `docker stop codesearch-opensearch`, search again | Results from meaning search only, with a yellow "Partial results" banner. The filters are replaced by "Filters are unavailable right now" (they come from OpenSearch); a filter already applied stays applied. <http://localhost:3001/ready> returns 503 naming opensearch. Then `docker start codesearch-opensearch`. |
| 14 | Stop the api (Ctrl+C in terminal 1), search again | "Waiting for the search service", not a crash, and the page keeps trying. Start the api again: the results appear by themselves within a few seconds, without a reload. If it stays off, the page gives up after about a minute and says "Search is unavailable". |
| 15 | <http://localhost:3001/search?q=> | 400 `q is required`. |
| 16 | <http://localhost:3001/search?q=retry&limit=3> | JSON with 3 results; each has `score` and a `breakdown` (`signals`, `contributions`, `raw`, `matchedBy`). |
| 17 | <http://localhost:3001/search/lexical?q=retry> and `/search/semantic?q=retry` | Each retriever's raw list: `bm25` scores vs cosine `similarity`. Useful when a result looks wrong. |

### Known issues (no need to report these)

- **Markdown line numbers** were wrong by a few lines in stores indexed before 2026-12-22 (the chunker
  counted one blank line between paragraphs). The chunker is fixed; existing stores keep the old ranges
  until rebuilt. Index into **fresh** stores (a new `OPENSEARCH_INDEX` and database): re-ingesting into the
  old ones adds the corrected Markdown chunks next to the old ones, because chunk ids include the line
  range and nothing is deleted. Previews whose text does not line up with their range are shown without
  line numbers rather than with wrong ones.
- **GitHub links point at the default branch** (`blob/HEAD`), not the commit that was indexed, which is
  not stored. If the file changed upstream, the highlighted lines may have moved.
- **No stemming:** `request` and `requests` are different words to keyword search. Meaning search
  usually covers the gap.
- **Nonsense still fills a page.** Meaning search always returns the closest chunks, however far they
  are. The page says they were found by meaning only instead of hiding them: a minimum similarity was measured, and it would also hide
  right answers to misspelled names (`docs/ranking-evaluation.md`, tuning log 5).
- **Paraphrased questions are the weakest query type.** Ranking quality is measured on 60 labelled
  queries (`docs/ranking-evaluation.md`); paraphrases score lowest.
- **zod and Markdown are over-represented:** zod alone is about a third of the chunks, and docs a
  quarter, so they appear often for broad queries.
- **Nothing is deleted on re-index:** code removed from a repository stays searchable until a
  full rebuild.
- **The corpus is fixed** to the repositories you indexed; adding one from the UI is on the roadmap.

### When something looks wrong

Note the query, the filters (or just copy the URL), what you expected and what you got. Then open
the same query on `/search/lexical` and `/search/semantic`: if the right chunk is missing from both,
retrieval missed it; if it is in one of them but ranks low after fusion, it is a ranking problem. Both
are useful to know.

## Run the tests

```powershell
pnpm lint; pnpm typecheck; pnpm test                 # api + web unit tests, no services needed
$env:RUN_INTEGRATION="1"; pnpm test                  # + real OpenSearch/Postgres and the real model
Remove-Item Env:RUN_INTEGRATION
pnpm --filter web exec playwright install chromium   # once, ~170 MB
pnpm --filter web e2e                                # browser test: real Chromium, fake api, no Docker
pnpm --filter api eval                               # ranking quality on the labelled queries
cd services\ingestion-worker; .venv\Scripts\python -m pytest tests -q   # lean venv, no PyTorch
```

The lean worker venv (`.venv`, no PyTorch) comes from
`python -m venv .venv; .venv\Scripts\pip install -r requirements-integration.txt`.
Integration tests write under unique repo names, scratch index names and a throwaway schema, and clean up,
**but** they also run the worker's idempotent schema setup (`CREATE ... IF NOT EXISTS`, `ADD COLUMN IF NOT
EXISTS`, `ALTER COLUMN embedding DROP NOT NULL`) on the shared `code_chunks`/`chunk_windows` tables of the
database in `POSTGRES_DSN`. Use a disposable database for them: create one with
`docker exec codesearch-postgres psql -U codesearch -d postgres -c "CREATE DATABASE codesearch_it"`, set
`$env:POSTGRES_DSN = "postgresql://codesearch:codesearch_dev_only@localhost:5432/codesearch_it"` for the
test run, and drop it afterwards (`DROP DATABASE codesearch_it`).

## Look at the data directly

- OpenSearch: <http://localhost:9200/_cat/indices?v> lists the indexes and their chunk counts.
- Postgres:
  `docker exec -it codesearch-postgres psql -U codesearch -c "select repo, count(*) from code_chunks group by repo order by 2 desc;"`

## Troubleshooting

| Symptom | Fix |
|---|---|
| `pnpm`, `python` or `docker` "not recognized" | The folder is missing from your user PATH, or VS Code needs a full restart to see a PATH change. |
| api exits with `EADDRINUSE` | Something already uses port 3001: `Get-NetTCPConnection -LocalPort 3001` shows the process id, `Stop-Process -Id <id>` stops it. |
| `/ready` is 503 for opensearch | Containers not up (`docker ps`), or the index does not exist yet (step 2), or `OPENSEARCH_INDEX` points at the wrong index. |
| Results come only from keyword search | The vectors are missing (`/search/semantic` returns nothing): run `src.reembed` (step 2). |
| Search works but filters are empty | The api cannot read facets from OpenSearch; check `/ready`. |
| The first search after starting the api is slow | The model loads in the background at start-up; wait for `embedding model ready`. |
