# Hosting options: what is free, and what fits

**Chosen (2026-12-27): option 1 with the web app on Vercel. Step-by-step guide: [deploy.md](deploy.md).** This page
is the research behind it.

Researched 2026-12-19 on the providers' own pricing pages (listed at the end). Free tiers change
often, so check the page again before signing up. Goal: a public instance that costs nothing
for now.

## What the app needs

Measured 2026-12-19 on the Docker images (`docker stats`, 3,914 chunks / 11,677 windows):

| Piece | Memory | Image | Notes |
|---|---|---|---|
| `apps/web` (Next.js) | **30–37 MiB** | 367 MB | Standalone server; can sleep when idle. |
| `apps/api` (NestJS) | **231 MiB** idle with the model loaded, 262 MiB after 100 searches, **279 MiB peak** at 20 concurrent searches | 618 MB | **Fits a 512 MB instance** with ~230 MB to spare. Ready ~6 s after start (model baked into the image). |
| Ingestion worker | batch job, not always on | 528 MB | Runs once per index build, e.g. from a laptop or a CI job against the cloud stores. |
| OpenSearch | 1–1.5 GB (estimate) | — | The heaviest piece; 512 MB Java heap in Compose. |
| Postgres + pgvector | ~256 MB (estimate) | — | 3,900 chunks + ~12k window vectors: tens of MB on disk. |

## Free offers that exist today

| Provider | Free offer (as stated) | Card? | Catch | Fits |
|---|---|---|---|---|
| **Neon** | Postgres, permanent free plan, pgvector included, 1 GB storage and 100 compute-hours per project per month | No | Scales to zero after 5 min idle; not paused for inactivity | Postgres + pgvector ✔ |
| **Aiven** | OpenSearch, permanent free tier: 4 GB RAM, 20 GB disk, 1 node | No | Powered off when unused; restart in the console | OpenSearch ✔ |
| **Vercel** | Hobby plan is free: 1M function invocations, 4 CPU-hours of Active CPU, 360 GB-hours of memory and 100 GB transfer a month; functions get 2 GB / 1 vCPU, 300 s max | not stated | **Personal, non-commercial use only** (Terms of Service); over a limit, the feature stops until 30 days pass; a function bundle is capped at **250 MB** uncompressed; functions only, no databases | web ✔ (Next.js is Vercel's own framework); api *maybe*, see below |
| **Render** | Web services with 512 MB RAM and 0.1 CPU, 750 instance-hours/month per workspace | No | Spins down after 15 min idle, ~1 min to wake; free Postgres deleted after 30 days | web ✔, api ✔ (measured, see option 1) |
| **Railway** | Free plan, $5 usage credit/month, does not expire | No | 0.5 GB RAM per service; sleeps after 5–10 min | web ✔, api probably not |
| **Fly.io** | $5 usage/month once a card is added | Yes | 512 MB machine fits the allowance, 1 GB does not | like Render, with a card |
| **Google Cloud** | $300 credit for 90 days; always-free e2-micro VM (US regions) | Yes | e2-micro has 1 GB: too small for the whole stack | everything on one VM for 90 days |
| **AWS** | $100 credit, up to $100 more; free plan lasts 6 months, then the account closes | — | Time-limited | everything on one VM for ~6 months |
| **Azure** | $200 credit for **30 days**; some services free for 12 months | Yes | Credit is short-lived | the planned AKS demo, for one day |
| **Oracle Cloud** | Always Free Arm VM (reported cut in 2026 from 4 CPU/24 GB to 2 CPU/12 GB) | Yes | **Not verified**: the official page refused automated access; sign-ups and capacity are often reported as difficult | everything on one VM, permanently, *if* it works |
| Hugging Face Spaces | CPU Basic is free, but Docker Spaces now need a paid plan | — | — | ✘ |
| Supabase | 500 MB database, paused after a week idle | — | — | weaker than Neon |

## Options

1. **$0, no card (recommended to try first; the services sleep when unused, see [deploy.md](deploy.md)):** Postgres on **Neon**, OpenSearch on
   **Aiven**, web and api on **Render**. The api fits in 512 MB (measured: 279 MiB peak). Cost of
   free: the first request after idle takes about a minute, so the web app says so and retries by itself.
   Render's free CPU allowance is a tenth of a core. Measured locally with that limit: ready in 9.5 s, 4 searches
   a second at p95 191 ms ([performance.md](performance.md)).
2. **$0 for 90 days to 6 months, simplest:** one VM on the **Google Cloud** trial or the **AWS** free
   plan running the same `docker compose` as on the laptop. Identical to local, no code changes.
   Needs a card; set a budget alert.
3. **Free forever, one VM, uncertain:** **Oracle** Always Free Arm VM with `docker compose`. Try the
   sign-up; fall back to 1 or 2 if it fails or has no capacity.
4. **The infrastructure showcase, not the hosting:** Terraform + AKS on the **Azure** $200 / 30-day
   credit: deploy, record a demo, `terraform destroy` the same day (as the roadmap already plans).
5. **Vercel for the web app (and maybe the api), stores elsewhere:** see the next section.

## Can it all run on Vercel?

Partly, and the free part is the best one for first impressions:

- **`apps/web`: yes.** Next.js deploys to Vercel with no configuration, free on Hobby, and unlike
  Render's free tier it does not take a minute to wake up after idling.
- **`apps/api`: possibly, as an experiment.** Vercel runs a NestJS app as one function with no
  configuration, but the whole function must fit in **250 MB uncompressed**. As installed, the
  embedding runtime alone is larger: `onnxruntime-node` is 288 MB (binaries for every OS; the Linux x64
  one is 45 MB) and `onnxruntime-web` 140 MB. The Docker image shows the trimmed version fits:
  its `node_modules`, model included, is **201 MB**. Vercel would need the same trimming in its own
  build (excluding files from the function), and each cold start reloads the model (seconds). Vercel's "large
  functions" beta (up to 5 GB) would remove the size problem, but its docs do not say whether
  Hobby gets it. Free usage (4 CPU-hours a month) is plenty for a demo.
- **OpenSearch and Postgres: no.** Vercel hosts functions, not these databases. Use **Neon**
  (Postgres + pgvector) and **Aiven** (OpenSearch), as in option 1.
- **The ingestion worker: not needed there.** It is a batch job: run it once from a laptop (or a
  GitHub Actions job) against the cloud stores.
- **Licence catch:** Hobby is for personal, non-commercial use. Charging for CodeSearch, or running
  it for a business, would need a paid Vercel plan or a different host.

So the free combination is: **web on Vercel, api on Render**, **Neon** and **Aiven** for the stores:
[deploy.md](deploy.md). The api's memory (279 MiB peak) fits Render's free 512 MB instance.

## Sources (read 2026-12-19)

- https://vercel.com/docs/plans/hobby, https://vercel.com/docs/functions/limitations,
  https://vercel.com/kb/guide/ship-a-nestjs-app-on-vercel, https://vercel.com/legal/terms

- https://neon.com/pricing
- https://aiven.io/free-opensearch
- https://render.com/pricing, https://render.com/docs/free
- https://railway.com/pricing
- https://docs.fly.io/about/pricing
- https://docs.cloud.google.com/free/docs/free-cloud-features
- https://aws.amazon.com/free/
- https://azure.microsoft.com/en-us/free/
- https://huggingface.co/pricing, https://huggingface.co/docs/hub/spaces-overview
- https://supabase.com/pricing
- Oracle: https://www.oracle.com/cloud/free/ could not be read (HTTP 403). The 2026 cut is from news
  reports (InfoQ, July 2026), not from Oracle.
