// Runs INSIDE the api image: proves the shipped image embeds queries with no network (the model is
// baked in) and that its vectors match the Python worker's (the parity fixture), so the trimming in
// apps/api/Dockerfile removed nothing the model needs. Exit code 1 on any mismatch.
//
// docker run --rm --network none \
//   -v "<repo>/apps/api/test/fixtures/query-embeddings.json:/fixture.json:ro" \
//   -v "<repo>/infra/docker/check-embedding-parity.js:/check.js:ro" \
//   codesearch-api node /check.js /fixture.json
"use strict";

const path = require("path");

const MIN_COSINE = 0.999; // same bar as test/embedding-parity.integration-spec.ts

function cosine(a, b) {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / Math.sqrt(na * nb);
}

async function main() {
  const fixture = require(process.argv[2] || "/fixture.json");
  const { loadExtractor } = require(path.join(process.cwd(), "dist/retrieval/transformers-query-embedder.js"));
  const extract = await loadExtractor();
  let worst = 1;
  for (const { text, vector } of fixture.cases) {
    const out = await extract(text, { pooling: "mean", normalize: true });
    const score = cosine(Array.from(out.data), vector);
    worst = Math.min(worst, score);
    console.log(`${score.toFixed(6)}  ${JSON.stringify(text)}`);
  }
  console.log(`worst cosine vs the Python worker: ${worst.toFixed(6)} (need >= ${MIN_COSINE})`);
  if (!(worst >= MIN_COSINE)) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
