# Put CodeSearch online for free

A public, read-only instance on four free plans. Neon, Aiven and Render say on their own pages that no
payment card is needed; Vercel's page does not say (checked 2026-12-27; free plans change, so look before
you sign up).

```
 browser ─▶ web on Vercel ─▶ api on Render ─┬─▶ OpenSearch on Aiven   keyword search
                                             └─▶ Postgres on Neon      meaning search
 your machine: the ingestion worker, run once ─▶ fills both databases
```

Why these four: the web app never sleeps on Vercel, the api fits Render's free 512 MB instance
([measured](performance.md)), and Neon and Aiven are free plans that include pgvector and OpenSearch.
Alternatives and their catches: [hosting-options.md](hosting-options.md).

Two secrets appear along the way, the two database URLs. They go into your shell and into Render's
dashboard, never into a file in this repository.

*What was checked:* the commands and the troubleshooting table were run on 2026-12-27 against local stand-ins:
OpenSearch and Postgres with TLS and passwords, and the api limited to 0.1 CPU and 512 MB. `render.yaml` passes
Render's published schema, and the Vercel install and build commands were run in a fresh clone. The providers'
own dashboards were not part of that.

## 1. Create the databases

Pick regions close to each other: every search makes the api call both databases.
[`render.yaml`](../render.yaml) places the api in Singapore; change `region` there first if your
databases are elsewhere (Render also offers `oregon`, `ohio`, `virginia` and `frankfurt`, and cannot move
a service later).

**Postgres on [Neon](https://neon.com).** Create a project and copy its connection string with connection
pooling **off** (the host must not contain `-pooler`). The api keeps its own small pool and sets a
statement timeout when it connects, which a pooler in between may refuse.

**OpenSearch on [Aiven](https://aiven.io/free-opensearch).** Create a service: OpenSearch, service tier
Free. When it is running, copy its service URI, which looks like
`https://avnadmin:PASSWORD@HOST:PORT`. Do step 2 the same day: Aiven powers a new free service off after 24
hours without use.

## 2. Fill them

From the repository root, with Docker running. This indexes the 15 bundled repositories and needs no GitHub
token. It takes about 10 minutes on a laptop with local databases; writing over the internet adds to that.

```powershell
$env:OPENSEARCH_HOST = "https://avnadmin:PASSWORD@HOST:PORT"
$env:POSTGRES_DSN    = "postgresql://USER:PASSWORD@HOST/neondb?sslmode=require"
docker compose -f infra/docker/docker-compose.yml --profile worker run --rm --build --no-deps `
  -e OPENSEARCH_HOST -e POSTGRES_DSN worker
```

`-e NAME` without a value passes the variable on from your shell, and `--no-deps` stops Compose from
starting the local databases. On macOS or Linux use `export NAME="..."` and `\` instead of the backtick.
It ends with `done: 15 repos, ...`. Running it again is safe.

## 3. Deploy the api on Render

1. In the [Render dashboard](https://dashboard.render.com): New → Blueprint, and connect this repository
   (or your fork). Render reads `render.yaml`.
2. Paste the two URLs when it asks for `OPENSEARCH_HOST` and `POSTGRES_DSN`, and apply.
3. When the service is live, open `https://YOUR-API.onrender.com/ready`. It should say `"ready":true` and
   list three passing checks. If not, see [If something is wrong](#if-something-is-wrong).

Later pushes to `main` deploy by themselves once CI is green.

## 4. Deploy the web app on Vercel

1. In [Vercel](https://vercel.com/new), import the repository and set **Root Directory** to `apps/web`.
2. Add the environment variable `API_URL` = `https://YOUR-API.onrender.com`.
3. Deploy.

Only the server reads `API_URL`; browsers never see it.

## 5. Check it

| Do this | Expect |
|---|---|
| Search `HTTPAdapter` | `psf/requests` `adapters.py` first, with the `class HTTPAdapter` line flagged |
| Search *show a progress bar while a long task runs* | progress-bar code and docs from `httpx` and `click` |
| Search `middleware` with language `go` | only `.go` files, and the filter is in the URL |
| Leave it for 20 minutes, then search | a notice that the search is starting up, then the results, without a reload |

## Keep it awake (optional)

Render switches a free service off after 15 minutes without traffic and needs about a minute to start it
again. Visitors see a notice meanwhile, and the page retries by itself. To avoid the wait, let a free
uptime monitor request `https://YOUR-API.onrender.com/search/facets` every 10 minutes. That address reaches
the api and OpenSearch (so Aiven sees activity too) but not Postgres, so Neon can still go to sleep. Do not
use `/ready` for this: it would keep Neon running all month, which its free compute hours do not cover.

## What the free plans allow

| Host | Plan | When you reach the limit |
|---|---|---|
| Render | 0.1 CPU, 512 MB, 750 hours a month per workspace (one service running all month is at most 744) | Free services stop until the next month |
| Neon | 1 GB storage, 100 compute-hours a month, sleeps after 5 idle minutes | Compute stops until the next month; no data is deleted |
| Aiven | One OpenSearch service with 4 GB RAM and 20 GB disk; powered off when unused | Power it on again in the console |
| Vercel | Hobby plan, personal and non-commercial use only | The feature stops until the usage window resets |

The indexed corpus is far below the storage limits: about 40 MB in Postgres and 6 MB in OpenSearch.

## If something is wrong

`/ready` is public, so it only names the check that fails. The reason is in the api's log on Render:

| In the log | Cause |
|---|---|
| `not ready, opensearch: index "code_chunks" returned HTTP 401` | Wrong login in `OPENSEARCH_HOST`. |
| `not ready, opensearch: index "code_chunks" returned HTTP 404` | The index does not exist: step 2 has not run against this server. |
| `not ready, postgres: password authentication failed ...` | Wrong login in `POSTGRES_DSN`. |
| `... is not a valid URL`, and the api does not start | A malformed secret. Characters such as `@ / % #` in a password must be percent-encoded (`@` is `%40`). The message names the variable and never prints its value. |
| `... unable to verify the first certificate` or `self-signed certificate ...` | The provider signs with its own CA; download its CA certificate (Aiven shows one on the service's overview page if it is needed). Worker: mount the file and set `SSL_CERT_FILE` to it. Api: add it as a Render secret file and set `NODE_EXTRA_CA_CERTS=/etc/secrets/NAME`. |
| `partial results, lexical: ...` or `semantic: ...`, and "Partial results" in the UI | One database is off or unreachable. Aiven: power the service on in its console. |
| A warning about SSL modes | From the Postgres driver, harmless: with `sslmode=require` it verifies the certificate. |

## What this setup does not do

- No rate limiting. A flood of requests makes the free instance slow for everyone. Without a payment card on
  the accounts it cannot cost money: at a limit the free service stops.
- No automatic re-indexing. Run step 2 again to refresh the corpus; removed files stay until the databases are
  rebuilt (see "Known limitations" in the [README](../README.md)).

Sources: [Render free instances](https://render.com/docs/free),
[Render Blueprints](https://render.com/docs/blueprint-spec),
[Render secret files](https://render.com/docs/docker-secrets), [Neon plans](https://neon.com/docs/introduction/plans),
[Neon pooling](https://neon.com/docs/connect/connection-pooling),
[Aiven free OpenSearch](https://aiven.io/docs/products/opensearch/concepts/opensearch-free-tier),
[Aiven certificates](https://aiven.io/docs/platform/concepts/tls-ssl-certificates),
[Vercel Hobby](https://vercel.com/docs/plans/hobby).
