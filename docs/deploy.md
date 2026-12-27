# Put CodeSearch online for free

A public, read-only instance on four free plans. Neon and Aiven say that no payment card is needed, and
Render's first-deploy tutorial says no payment is required; Vercel's pages do not say (checked 2026-12-27;
free plans change, so look before you sign up). Add no card anywhere: at a limit the service then stops
instead of billing.

```
 browser ─▶ web on Vercel ─▶ api on Render ─┬─▶ OpenSearch on Aiven   keyword search
                                             └─▶ Postgres on Neon      meaning search
 your machine: the ingestion worker, run once ─▶ fills both databases
```

Why these four: the web app never sleeps on Vercel, the api fits Render's free 512 MB instance
([measured](performance.md)), and Neon and Aiven are free plans that include pgvector and OpenSearch.
Alternatives and their catches: [hosting-options.md](hosting-options.md).

Two secrets appear along the way, the two database URLs. They go into your terminal and into Render's
dashboard, never into a file in this repository, a chat or an issue.

*What was checked:* the commands and the troubleshooting table were run on 2026-12-27 against local stand-ins:
OpenSearch and Postgres with TLS and passwords, 200 ms away from the worker, and the api limited to 0.1 CPU and
512 MB. The step 2 command was run with another index name set in the shell, and overrode it. First visits to a
sleeping api were played through in a browser. `render.yaml` and `vercel.json` pass their providers' published
schemas, and the Vercel install and build commands were run in a fresh clone. The providers' own dashboards were
not part of that: plan facts and dashboard steps come from their pages.

## 1. Create the databases

Every search makes the api call both databases, so keep all four parts close together. Start with Aiven,
because its free plan lets you choose only a region group, not a region. Then put the others near it:

| Where Aiven put the service | Neon (AWS) | `region` in `render.yaml` | `regions` in `apps/web/vercel.json` |
|---|---|---|---|
| Asia | Singapore | `singapore` (as committed) | `sin1` (as committed) |
| Europe | Frankfurt | `frankfurt` | `fra1` |
| Eastern North America | N. Virginia or Ohio | `virginia` or `ohio` | `iad1` |
| Western North America | Oregon | `oregon` | `pdx1` |

Both files say Singapore. For another place, change both and commit them to `main` before step 3: Render cannot
move a service later. If the two are far apart, every search crosses the world twice.

**OpenSearch on [Aiven](https://aiven.io/free-opensearch).** Create a service: OpenSearch, service tier
Free. CodeSearch is tested with OpenSearch 2.17, which Aiven has upgraded to 2.19: choose 2.19 if the form
offers a version. Version 3 has not been tried with it. When it is running, copy its service URI, which looks like
`https://avnadmin:PASSWORD@HOST:PORT`. Go straight on to step 2: Aiven can power off a new free service
that stays empty within hours.

**Postgres on [Neon](https://neon.com).** Create a project in the matching AWS region and copy its
connection string with connection pooling **off** (the host must not contain `-pooler`). The api keeps its
own small pool and sets a statement timeout when it connects, which a pooler in between may refuse.

There is nothing to set up inside either database: step 2 creates the index, the tables and the pgvector
extension.

## 2. Fill them

From the repository root, with Docker running. This indexes the 15 bundled repositories and needs no GitHub
token. It takes about 10 minutes on a laptop and uploads about 100 MB. Distance adds little, because the worker
writes in batches.

```powershell
# Read-Host keeps the two URLs, passwords included, out of your command history.
$env:OPENSEARCH_HOST = Read-Host "Paste the Aiven service URI"
$env:POSTGRES_DSN    = Read-Host "Paste the Neon connection string"
docker compose -f infra/docker/docker-compose.yml --profile worker run --rm --build --no-deps `
  -e OPENSEARCH_HOST -e POSTGRES_DSN -e OPENSEARCH_INDEX=code_chunks worker
```

`-e NAME` without a value passes the variable on from your shell, and `--no-deps` stops Compose from
starting the local databases. On macOS or Linux use `read -rs NAME && export NAME` and `\` instead of the
backtick. It ends with `done: 15 repos, ...`. Then remove the two variables, so that nothing else you run in
that terminal (tests, a local api) reaches the hosted databases:

```powershell
Remove-Item Env:OPENSEARCH_HOST, Env:POSTGRES_DSN
```

**If it stops halfway,** run the same command again: it starts over and overwrites what it wrote. A dropped
connection looks like a long Python error that ends in `connection already closed`. To load only the missing
repositories, add `src.cli --repo OWNER/NAME` after `worker` (repeat `--repo` for more); the log names each one
that finished. GitHub allows two full runs an hour without a token.

**Keep `-e OPENSEARCH_INDEX=code_chunks`.** Compose otherwise takes the index name from your shell or from
`infra/docker/.env`, where a local setup may name another one; the worker would then fill one index while
the api reads another. The api gets the same name from `render.yaml`.

**Running it again is safe, but it is not a refresh.** It adds new chunks and rewrites those with the same
repository, path and line range. It never deletes: chunks of files that shrank, moved or disappeared stay
searchable, next to their new versions. For a clean rebuild, create a second, empty database in Neon, pick
a new index name, run the command with both, then change `OPENSEARCH_INDEX` in `render.yaml` and
`POSTGRES_DSN` in Render's dashboard. The old data stays until you delete it.

## 3. Deploy the api on Render

1. In the [Render dashboard](https://dashboard.render.com): New → Blueprint, and connect this repository
   (or your fork). Render reads `render.yaml`.
2. Paste the two URLs when it asks for `OPENSEARCH_HOST` and `POSTGRES_DSN`, and apply. Render asks only
   when the Blueprint is created; change them later in the service's Environment page. `OPENSEARCH_INDEX`
   comes from `render.yaml`: change it there, not in the dashboard.
3. When the service is live, open `https://YOUR-API.onrender.com/ready`. It should say `"ready":true` and
   list three passing checks. If not, see [If something is wrong](#if-something-is-wrong).

Later pushes to `main` deploy by themselves once CI is green.

## 4. Deploy the web app on Vercel

1. In [Vercel](https://vercel.com/new), import the repository and set **Root Directory** to `apps/web`.
2. Add the environment variable `API_URL` = `https://YOUR-API.onrender.com`.
3. Deploy.

Only the server reads `API_URL`; browsers never see it. The region comes from `apps/web/vercel.json` (step 1),
which overrides the one in the project's settings.

## 5. Check it

| Do this | Expect |
|---|---|
| Search `HTTPAdapter` | `psf/requests` `adapters.py` first, with the `class HTTPAdapter` line flagged |
| Search *show a progress bar while a long task runs* | progress-bar code and docs from `httpx` and `click` |
| Search `middleware` with language `go` | only `.go` files, and the filter is in the URL |
| Leave it for 20 minutes, then search | a line that the service may be starting up, or "Waiting for the search service", then the results, without a reload |

## Sleeping services

All three back ends rest when nobody uses them. **Do not set up pings or an uptime monitor to prevent it:**
no provider's terms that were read allow that expressly (checked 2026-12-27).

- **Render** stops a free service after 15 minutes without traffic and needs about a minute to start it.
  Visitors see a notice meanwhile, and the page retries by itself.
- **Neon** pauses after 5 idle minutes and wakes on the next query, in under a second.
- **Aiven** powers off a free service without continued activity (it does not say how long, and sends a
  notice first). It does not come back by itself: power it on in the console. Until then searches return
  results found by meaning only, under a "Partial results" banner.

**Before you share the link,** check in Aiven's console that the service is running, then open the site and
search once.

## What the free plans allow

| Host | Plan | When you reach the limit |
|---|---|---|
| Render | 0.1 CPU, 512 MB, 750 hours a month per workspace (one service running all month is at most 744). Not meant for production; Render may suspend a free service that sends unusually much traffic out, database calls included | Free services stop until the next month |
| Neon | 1 GB storage, 100 compute-hours a month, 5 GB of outgoing data | Compute stops until the next month; no data is deleted |
| Aiven | One free OpenSearch service per organization: 4 GB RAM, 20 GB disk, no SLA | Powered off when unused. Aiven may delete a service that stays off for 180 days |
| Vercel | Hobby plan, personal and non-commercial use only; 100 GB of data transfer and 1 million function calls a month | The feature stops until the usage window resets; Vercel can pause the team |

Neon's regions page also says free projects inactive for 90 days may be deleted. The sentence stands under
a notice about its Azure regions, so how far it reaches is unclear. Use an AWS region; if a database is ever
deleted, step 2 fills a new one.

The indexed corpus is far below the storage limits: about 40 MB in Postgres and 6 MB in OpenSearch.

## If something is wrong

`/ready` is public, so it only names the check that fails. The reason is in the api's log on Render:

| In the log | Cause |
|---|---|
| `not ready, opensearch: index "code_chunks" returned HTTP 401` | Wrong login in `OPENSEARCH_HOST`. |
| `not ready, opensearch: index "code_chunks" returned HTTP 404` | The index does not exist: step 2 has not run against this server, or it ran with another `OPENSEARCH_INDEX`. |
| `not ready, postgres: password authentication failed ...` | Wrong login in `POSTGRES_DSN`. |
| `... is not a valid URL`, and the api does not start | A malformed secret. Characters such as `@ / % #` in a password must be percent-encoded (`@` is `%40`). The message names the variable and never prints its value. |
| `... unable to verify the first certificate` or `self-signed certificate ...` | The provider signs with its own CA; download its CA certificate (Aiven shows one on the service's overview page if it is needed). Worker: mount the file and set `SSL_CERT_FILE` to it. Api: add it as a Render secret file and set `NODE_EXTRA_CA_CERTS=/etc/secrets/NAME`. |
| `partial results, lexical: ...` or `semantic: ...`, and "Partial results" in the UI | One database is off or unreachable. Aiven: power the service on in its console. |
| A warning about SSL modes | From the Postgres driver, harmless: with `sslmode=require` it verifies the certificate. |

## What this setup does not do

- No rate limiting in the api. A flood of requests makes the free instance slow for everyone, and can use up
  a month's allowance. Without a payment card on the accounts it cannot cost money. Vercel's firewall can
  limit traffic to the web app; the api's own address stays open.
- No load testing of the hosted instance: Vercel and Aiven forbid it without permission. Measure locally
  ([performance.md](performance.md)).
- No automatic re-indexing, and running step 2 again is not a refresh (see step 2 and "Known limitations" in
  the [README](../README.md)).

## Roll back or shut down

- **Api:** Render can roll a free service back to an earlier deploy, but keeps a free build for only 7 days
  (the live one stays). A rollback switches automatic deploys off; switch them on again afterwards.
- **Web:** the Hobby plan can roll back to the immediately previous deployment only.
- **Data:** nothing in the databases is irreplaceable; step 2 fills an empty one again.
- **Shut down:** suspend or delete the Render service and the Vercel project, then delete the Neon project
  and the Aiven service. Deleting them also ends the two database passwords.

Sources: [Render free instances](https://render.com/docs/free),
[Render Blueprints](https://render.com/docs/blueprint-spec),
[Render secret files](https://render.com/docs/docker-secrets), [Neon plans](https://neon.com/docs/introduction/plans),
[Neon pooling](https://neon.com/docs/connect/connection-pooling),
[Neon regions](https://neon.com/docs/introduction/regions),
[Aiven version end of life](https://aiven.io/docs/platform/reference/eol-for-major-versions),
[Aiven terms](https://aiven.io/terms),
[Render rollbacks](https://render.com/docs/rollbacks),
[Vercel function regions](https://vercel.com/docs/functions/configuring-functions/region),
[`regions` in vercel.json](https://vercel.com/docs/project-configuration/vercel-json),
[Vercel rollback](https://vercel.com/docs/instant-rollback),
[Aiven free OpenSearch](https://aiven.io/docs/products/opensearch/concepts/opensearch-free-tier),
[Aiven certificates](https://aiven.io/docs/platform/concepts/tls-ssl-certificates),
[Vercel Hobby](https://vercel.com/docs/plans/hobby).
