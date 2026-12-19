# Hosting options: what is free, and what fits

Researched 2026-12-19 on the providers' own pricing pages (listed at the end). Free tiers change
often, so check the page again before signing up. Goal: a public demo that costs nothing, or
nothing for as long as job applications run.

## What the app needs

| Piece | Memory (estimate) | Notes |
|---|---|---|
| `apps/web` (Next.js) | ~150 MB | Server-rendered; can sleep when idle. |
| `apps/api` (NestJS) | ~400–600 MB | Holds the ONNX embedding model in memory. **Measure in the Docker bundle**: it decides whether a 512 MB free instance is enough. |
| OpenSearch | 1–1.5 GB | The heaviest piece. |
| Postgres + pgvector | ~256 MB | 3,900 chunks + ~12k window vectors: tens of MB on disk. |

## Free offers that exist today

| Provider | Free offer (as stated) | Card? | Catch | Fits |
|---|---|---|---|---|
| **Neon** | Postgres, permanent free plan, pgvector included, 1 GB storage and 100 compute-hours per project per month | No | Scales to zero after 5 min idle; not paused for inactivity | Postgres + pgvector ✔ |
| **Aiven** | OpenSearch, permanent free tier: 4 GB RAM, 20 GB disk, 1 node | No | Powered off when unused; restart in the console | OpenSearch ✔ |
| **Render** | Web services with 512 MB RAM, 750 instance-hours/month per workspace | No | Spins down after 15 min idle, ~1 min to wake; free Postgres deleted after 30 days | web ✔, api only if it fits in 512 MB |
| **Railway** | Free plan, $5 usage credit/month, does not expire | No | 0.5 GB RAM per service; sleeps after 5–10 min | web ✔, api probably not |
| **Fly.io** | $5 usage/month once a card is added | Yes | 512 MB machine fits the allowance, 1 GB does not | like Render, with a card |
| **Google Cloud** | $300 credit for 90 days; always-free e2-micro VM (US regions) | Yes | e2-micro has 1 GB: too small for the whole stack | everything on one VM for 90 days |
| **AWS** | $100 credit, up to $100 more; free plan lasts 6 months, then the account closes | — | Time-limited | everything on one VM for ~6 months |
| **Azure** | $200 credit for **30 days**; some services free for 12 months | Yes | Credit is short-lived | the planned AKS demo, for one day |
| **Oracle Cloud** | Always Free Arm VM (reported cut in 2026 from 4 CPU/24 GB to 2 CPU/12 GB) | Yes | **Not verified**: the official page refused automated access; sign-ups and capacity are often reported as difficult | everything on one VM, permanently, *if* it works |
| Hugging Face Spaces | CPU Basic is free, but Docker Spaces now need a paid plan | — | — | ✘ |
| Supabase | 500 MB database, paused after a week idle | — | — | weaker than Neon |

## Options

1. **$0, no card, stays up (recommended to try first):** Postgres on **Neon**, OpenSearch on
   **Aiven**, web and api on **Render**. It works only if the api fits in 512 MB (measure first;
   switching the model to its quantised version would shrink it but loses parity with the Python
   side, see CLAUDE.md). Cost of free: the first request after idle takes about a minute, so the
   README should say so.
2. **$0 for 90 days to 6 months, simplest:** one VM on the **Google Cloud** trial or the **AWS** free
   plan running the same `docker compose` as on the laptop. Identical to local, no code changes.
   Needs a card; set a budget alert.
3. **Free forever, one VM, uncertain:** **Oracle** Always Free Arm VM with `docker compose`. Try the
   sign-up; fall back to 1 or 2 if it fails or has no capacity.
4. **The resume piece, not the demo:** Terraform + AKS on the **Azure** $200 / 30-day credit: deploy,
   record a demo, `terraform destroy` the same day (as the roadmap already plans).

## Sources (read 2026-12-19)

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
