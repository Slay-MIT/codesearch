// Load test for GET /search, the whole path: embed the query, BM25, vector search, fusion.
// The api caches nothing, so every request does the full work. Results and method: docs/performance.md
//
//   docker compose -f infra/docker/docker-compose.yml --profile app up -d --build --wait
//   docker run --rm --network codesearch_default -v "${PWD}/infra/load:/load:ro" grafana/k6 run --quiet /load/search.js
//
// Settings (docker run -e NAME=value): RATES = requests per second for each step, STEP_SECONDS, BASE_URL.
import { check } from "k6";
import http from "k6/http";

const BASE_URL = __ENV.BASE_URL || "http://api:3001";
const RATES = (__ENV.RATES || "20,50,80,110").split(",").map(Number);
const STEP_SECONDS = Number(__ENV.STEP_SECONDS || 10);
const WARM_UP_SECONDS = 4;

// A mix of what people type: exact names, how-to questions, descriptions, some with a filter.
const QUERIES = [
  "HTTPAdapter", "ValidateNested", "clearQueue", "discriminatedUnion", "JSONRenderer", "merge_contextvars",
  "MarkFlagRequired", "NewRouter", "plainToInstance", "pLimit", "middleware&language=go", "Session&repo=psf/requests",
  "retry failed http requests", "show a progress bar while a long task runs", "limit concurrent asynchronous tasks",
  "validate an email address", "parse command line flags", "group routes under a prefix", "generate shell completion for my cli",
  "serve static files from a directory", "stream a large response without loading it into memory",
  "exclude a property when converting to a plain object", "set a timeout on an http request", "export query results to csv",
  "prompt for a password without showing it", "redirect to another route", "structured logging with context",
  "don't block the app when the log output is slow", "stop when the client disconnects", "schema for an optional field&language=ts",
].map((q) => q.split("&")).map(([q, ...rest]) => [`q=${encodeURIComponent(q)}`, ...rest].join("&"));

// Open model: requests start at a fixed rate whether or not earlier ones have finished, as
// independent users do. Looping clients would slow down with the server and hide its queue.
const step = (rate, startTime, seconds) => ({
  executor: "constant-arrival-rate",
  rate,
  duration: `${seconds}s`,
  startTime: `${startTime}s`,
  gracefulStop: "2s",
  preAllocatedVUs: Math.max(20, rate * 2),
  maxVUs: 500,
});
// Never faster than the first step: a backlog left by the warm-up would be measured as latency.
const scenarios = { warm_up: step(Math.min(5, RATES[0]), 0, WARM_UP_SECONDS) };
const thresholds = {};
RATES.forEach((rate, i) => {
  scenarios[`r${rate}`] = step(rate, WARM_UP_SECONDS + i * (STEP_SECONDS + 2), STEP_SECONDS);
  // k6 only reports a metric per step if a threshold names it. These always pass.
  thresholds[`http_req_duration{scenario:r${rate}}`] = ["max>=0"];
  thresholds[`checks{scenario:r${rate}}`] = ["rate>=0"];
  thresholds[`dropped_iterations{scenario:r${rate}}`] = ["count>=0"];
});
export const options = { scenarios, thresholds, summaryTrendStats: ["count", "med", "p(95)", "p(99)", "max"] };

export default function () {
  const res = http.get(`${BASE_URL}/search?${QUERIES[Math.floor(Math.random() * QUERIES.length)]}`, { timeout: "20s" });
  // Partial results are fast because half the work is missing: count them as failures here.
  check(res, { "200 with both retrievers": (r) => r.status === 200 && r.json("degraded").length === 0 });
}

export function handleSummary({ metrics }) {
  const rows = RATES.map((rate) => {
    const of = (name) => metrics[`${name}{scenario:r${rate}}`]?.values ?? {};
    const ms = of("http_req_duration");
    const failed = (of("checks").fails ?? 0) + (of("dropped_iterations").count ?? 0);
    const cells = [rate, ms.count ?? 0, ms.med, ms["p(95)"], ms["p(99)"], ms.max, failed];
    return `| ${cells.map((c, i) => (i >= 2 && i <= 5 ? `${Math.round(c ?? 0)} ms` : c)).join(" | ")} |`;
  });
  const head = "| requests/s | answered | p50 | p95 | p99 | max | failed or dropped |\n|---|---|---|---|---|---|---|";
  return { stdout: `\n${head}\n${rows.join("\n")}\n` };
}
