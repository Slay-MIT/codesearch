# Session handoff — how CodeSearch came to be

Written so a fresh Claude Code session (or future-you) has the *why*, not
just the *what*. Keep this updated at major decision points; it's a
narrative log, not a status tracker (that's `roadmap.md`'s job).

## Context

Applying for Full Stack Engineer roles, targeting SDE-2 level at large tech
companies, aiming to read as SDE-3 in code quality and system design. Current
resume projects (college-era: weather chatbot, news app, CNN classifier) are
generic and don't reflect the real production experience (Shell: AKS,
Terraform, GitHub Actions, AIOps/self-healing CI/CD). Decision: build 2-3
deep, production-grade projects rather than many shallow ones.

## How the project list was chosen

Rejected ideas, and why:
- **AI Support Copilot SaaS** — fine, but generic SaaS shape; didn't stand
  out enough; dropped in favor of more technically distinctive picks.
- **AI PR Review Bot** — too close to a literal restatement of the Shell job
  itself ("cover version" of existing resume bullet) rather than a distinct
  artifact.
- Researched what actually moves the needle for SDE2/3-level resumes
  (distributed job queues, search engines with ranking, real-time
  collaboration/CRDTs, LLM-serving infra patterns) rather than guessing.

**Chosen, in build order:**
1. **CodeSearch** (this repo) — hybrid search engine, custom ranking —
   because "search with ranking" is an explicitly strong resume pattern, and
   doing it over *code* (vs. generic news/articles) ties it to a devtools
   angle and this candidate's actual domain.
2. **Legacy Code Migration Tool** — sandboxed codemods + test verification —
   not started yet.
3. **Real-time collaborative workspace (CRDT)** — concurrency/state-sync
   flex, deliberately different flavor from the infra-heavy projects above —
   not started yet.

## CodeSearch architecture decisions

- Polyglot stack on purpose (Next.js + NestJS + Python worker) — signals
  range, not just "knows one framework."
- Rank fusion (lexical + semantic + popularity + recency) is the explicit
  differentiator vs. generic "wrap a vector DB" search projects — see
  `README.md`'s ranking section.
- Dataset: curated ~15 public repos (not a full crawl) — keeps ingestion
  tractable and reproducible for anyone reviewing the code.
- Embedding model: `sentence-transformers/all-MiniLM-L6-v2` — free, local,
  no API cost, runs offline. No OpenAI/Anthropic API dependency for the
  embedding step.

## Hosting/deployment strategy

- **Persistent demo link** (for the resume): Vercel (frontend, free) +
  Railway free tier (backend) — $0 forever, acceptable cold-start on
  recruiter visits.
- **Full infra-as-code demo**: use Azure's new-account offer (~$200 credit,
  30-day window) to actually `terraform apply` the real AKS-based
  architecture, record a demo + screenshots + load-test numbers, then
  `terraform destroy` before the credit window closes. The Terraform stays
  in the repo as real, reviewable code either way.
- Verified at the time (Dec 2026): Azure also has an always-free tier
  (750 hrs/month B1s VM) that doesn't expire — could be used for a
  lightweight always-on piece if the free-tier combo above isn't enough.

## Incidents and lessons (already folded into the global CLAUDE.md, logged here for detail)

1. **Zip exclude bug:** the first scaffold package was built with
   `zip -x "*.git*"`, intended to skip the `.git` folder but which also
   matched and silently dropped `.gitignore` and the entire `.github/`
   folder (both contain the substring `.git`). Result: the repo had no
   `.gitignore`, so a Python virtualenv (`.venv/`, ~295MB with torch) got
   committed and blocked the push (GitHub's 100MB file limit). Fixed via
   `git reset --soft HEAD~1` (the bad commit hadn't reached GitHub yet, so
   no history rewrite was needed) + re-adding the correct `.gitignore`.
2. **CI `pnpm` version conflict:** `pnpm/action-setup@v4`'s `version: 9`
   input conflicted with `package.json`'s `packageManager: "pnpm@9.0.0"`
   field. Fixed by removing the redundant `version` input and letting
   `packageManager` be the single source of truth.
3. **CI `--frozen-lockfile` failure (anticipated, pre-empted):** that flag
   requires a committed `pnpm-lock.yaml`, which won't exist until
   `apps/api`/`apps/web` have real dependencies. Switched to plain
   `pnpm install` with a comment to revert once that lands.

## Testing philosophy actually followed so far

- Every module is written *and its tests actually run* (not just written)
  before being handed off, verified in a venv matching `requirements-test.txt`
  to mirror CI. (Correction, 2026-12-06: an earlier version of this doc
  claimed `embedder`/`opensearch_writer` were done with 30/30 passing; those
  files were never in the repo — only 26 tests existed. They were rewritten
  in commit bfec3eea. Lesson: docs claims get checked against files.)
- Network-touching code (GitHub API, OpenSearch, Postgres) is tested via
  mocking / fake modules rather than hitting real services in unit tests —
  real-service verification is deferred to the `integration-tests` CI job
  (which spins up real OpenSearch/Postgres/Redis containers) — not yet
  implemented, see roadmap.

## 2026-12-06 — pipeline, live integration tests, api skeleton

- Pipeline takes its collaborators (fetcher, embedder, both writers) by
  injection: the whole flow is unit-tested with fakes, and the CLI is the only
  place that wires real services.
- Integration tests run the real writers against live OpenSearch/Postgres with
  a fake embedder (no torch in CI). First run caught a real bug: OpenSearch's
  standard analyzer keeps `retry_with_backoff`/`RateLimiter` as one token, so
  "rate limiter" matched nothing. Fixed with a code analyzer
  (word_delimiter_graph, preserve_original). The api query side must reuse it.
- api pinned to NestJS 11 + TypeScript 5.9: NestJS 12 is ESM-only (Jest on
  Node 20 can't load it) and TS 7 isn't supported by ts-jest/typescript-eslint.
- Workflow: global `~/.claude/CLAUDE.md` + skills `/kickoff`, `/next`,
  `/wrap-up` so every project follows the same loop. Sonnet for routine
  roadmap items, Opus for design-heavy ones (rank fusion).

## 2026-12-06 — query embedding + semantic retrieval

- **Decision: embed queries in Node with transformers.js**
  (`Xenova/all-MiniLM-L6-v2`), not a Python `/embed` service. That means one
  service to deploy, no torch image on AKS, and no extra hop per query. The risk
  is drift between the ONNX and PyTorch vectors, so it was measured: fp32 gives
  cosine 1.000000 against the Python vectors, while the q8 build gives ~0.986
  (worst on identifiers like `RateLimiter`). Pinned to fp32, and
  `test/embedding-parity.integration-spec.ts` fails below 0.999.
- Jest quirk: onnxruntime-node fails `instanceof Float32Array` inside Jest's
  per-file V8 realm. `test/onnx-environment.ts` shares the host's typed
  arrays, and only the parity spec opts in. Production (plain Node) is unaffected.
- Stored vectors are unit-length (the model ends in a Normalize layer), so
  `1 - (embedding <=> q)` is the cosine similarity.
- Smoke on psf/requests: semantic top hits are all `HISTORY.md` (changelog
  prose matches every topic). That is input for fusion, and maybe for a
  per-path prior.

## 2026-12-06 — rank fusion

- Weighted linear fusion, as the README promises, rather than RRF: it can
  take in the popularity and recency priors and gives an interpretable
  breakdown. BM25 is max-normalised, not min-max (10.0 / 9.9 must not become
  1 / 0). Cosine is kept absolute.
- Mutation-checked the BM25 tests: a min-max mutant failed 5 of them.
- Smoke on real data: agreement between the retrievers works, but semantic is
  under-weighted in practice (cosine ~0.1–0.45 vs a top BM25 hit that always
  scores 1). Recorded in `docs/ranking.md` and left to the measured tuning item.
- Stacking: PR #3 merged into `feat/api-lexical-retrieval`, not `main`;
  PR #4 lands that branch on `main`. The fusion branch stacks on it.

## 2026-12-06 — `/search`

- Parallel retrieval with `allSettled`; one side down → `degraded` flag + the
  other side's results, both down → 502, bug → 500. Candidate pool is
  max(50, limit) per retriever so fusion can re-rank beyond `limit`.
- Process lesson: two doc commits pushed to a branch *after* its PR merged never
  reached `main` (rescued in PR #6). Before pushing to a PR branch, check the PR is
  still open.

## 2026-12-06 — CI security-scan fix

- The `security-scan` job failed on every run. Not the scanners: Gitleaks passed
  and CodeQL analysed everything; the final SARIF upload got 403 `Resource not
  accessible by integration` because the default token is read-only and the job
  had no `permissions`. Fix (PR #8): job-scoped `contents: read`, `actions: read`,
  `security-events: write`. Kept the scan (public repo, so code scanning is free;
  default setup is not configured, so no conflict). CI on the PR went fully green.
- `docs/try-it.md` has an uncommitted markdown-formatter rewrite in the user's
  main checkout (padded tables, `&amp;` in link text); it is not our content.
  Suggest `git checkout docs/try-it.md` or disabling markdown format-on-save.

## Immediate next steps

See `docs/roadmap.md`. Next: readiness check (`/ready`, warms the embedding model),
then the multi-repo corpus, then ranking evaluation.
