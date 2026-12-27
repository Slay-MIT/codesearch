# Performance: how fast is a search?

**On one CPU and 512 MB, the api answers 50 searches a second with a p95 of 15 ms.** It starts to queue at
about 110 a second. Measured 2026-12-27; reproduce it with the commands at the end.

p50 is the typical request (half are faster). p95 is the slow end: 95 of 100 requests are faster.

## What is measured

One request is a whole `GET /search`: turn the query into an embedding with the model inside the api, ask
OpenSearch (BM25) and Postgres (vector search) in parallel, fuse the two candidate lists, explain each score.
Nothing is cached in the api, so a repeated query does the full work again.

- **Corpus:** the 15 bundled repositories, 3,914 chunks and 11,677 vectors, scanned exactly (no vector index).
- **Queries:** 30 different ones: exact names, how-to questions, descriptions, and some with a language or
  repository filter ([`infra/load/search.js`](../infra/load/search.js)).
- **Load:** requests arrive at a fixed rate whether or not earlier ones have finished, like independent users.
  A partial result (one store missing) counts as a failure.
- **Machine:** a laptop (AMD Ryzen AI 9 HX 370, 24 threads) running everything in Docker. The api container is
  limited to 1 CPU and 512 MB, like a small cloud instance. OpenSearch and Postgres are not limited.

## Results: 1 CPU, 512 MB

| requests/s | answered | p50 | p95 | p99 | max | failed |
|---|---|---|---|---|---|---|
| 20 | 201 | 13 ms | 15 ms | 18 ms | 41 ms | 0 |
| **50** | 500 | **12 ms** | **15 ms** | 34 ms | 79 ms | 0 |
| 80 | 801 | 12 ms | 20 ms | 134 ms | 232 ms | 0 |
| 110 | 1,101 | 14 ms | 216 ms | 341 ms | 464 ms | 0 |

This is the last of three runs. Up to 50 a second they agree (p95 14 to 16 ms). At 80 a second p95 was 21, 105
and 20 ms; other containers were busy during the second run. So 50 is the figure to rely on, and 80 is close to
the limit.

The limit is the api's own CPU: at 110 a second it uses about 85% of its one CPU, while memory stays near 330 MB.
The way past it is a second api instance, since the api keeps no state.

**Cold start:** 1.1 s from `docker run` to ready, model loaded; the first search then takes about 0.25 s because
nothing is warmed up yet.

## On a free instance: 0.1 CPU, 512 MB

A tenth of a CPU is what Render's free plan gives ([deploy.md](deploy.md)).

| requests/s | answered | p50 | p95 | max | failed |
|---|---|---|---|---|---|
| 1 | 10 | 170 ms | 568 ms | 612 ms | 0 |
| 2 | 18 | 19 ms | 243 ms | 412 ms | 0 |
| 4 | 36 | 16 ms | 191 ms | 311 ms | 0 |

Enough for a demo. The first step is the slowest because the process is still warming up. Ready 9.5 s after
start. A real free instance adds internet latency and the provider's own wake-up time, which this does not show.

## What made the difference: threads, not hardware

The model runtime (onnxruntime) starts one thread per CPU core *of the host* and keeps those threads spinning
while they wait for work. A container's CPU limit does not hide the host's cores. So on this laptop a container
allowed one CPU ran a pool sized for the whole machine, and the pool spent the allowance on waiting. It is the
same trap as a Java or Go program that sizes itself from the node instead of from its cgroup.

The fix is one thread per embedding (`EMBEDDING_THREADS` in
[`transformers-query-embedder.ts`](../apps/api/src/retrieval/transformers-query-embedder.ts)). Before and after at
1 CPU, with the same test on both builds:

| requests/s | p50 before | p95 before | p50 after | p95 after |
|---|---|---|---|---|
| 1 | 398 ms | 599 ms | 14 ms | 17 ms |
| 2 | 1,402 ms | 2,797 ms | 14 ms | 15 ms |

The old build could not keep up with two searches a second. The price of the fix, on a machine without a CPU
limit: 0.3 ms more for a short query, about 4 ms for the longest one allowed, and 21% fewer embeddings per second
at 20 concurrent callers (418 instead of 532), which is still far more than the rest of the api can use.

## Limits of these numbers

- One laptop, with the load generator on the same machine and no network in between.
- A small corpus. Vector search is an exact scan, so its cost grows with the number of vectors; a much larger
  corpus needs an approximate index first.
- Ten seconds per step, so nothing here shows behaviour over hours.

## Reproduce

```powershell
docker compose -f infra/docker/docker-compose.yml --profile app up -d --build --wait
docker update --cpus 1 --memory 512m --memory-swap 512m codesearch-api
docker run --rm --network codesearch_default -v "${PWD}/infra/load:/load:ro" grafana/k6 run --quiet /load/search.js
```

Other steps: `-e RATES=1,2,4 -e STEP_SECONDS=20` before the image name. `docker compose ... up -d --force-recreate
api` removes the limits again.
