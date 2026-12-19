/**
 * Prints ranking quality on the captured pool. Offline: no stores, no model.
 *
 *   pnpm --filter api eval                 dev queries
 *   pnpm --filter api eval --split=test    held-out queries: only to confirm a final choice
 *   pnpm --filter api eval --against=<old candidates.json>   did a new capture (retriever change) help?
 */
import { DEFAULT_WEIGHTS } from "../src/ranking/fusion";
import { evaluate, K, PRODUCTION, Ranker, summarize, weighted } from "./evaluate";
import { compare, mean } from "./metrics";
import { loadPool } from "./pool";
import { NO_ANSWER_QUERIES, QUERIES, Split } from "./queries";
import { reciprocalRankFusion, relativeCosine, split as lexicalShare } from "./rankers";

/** Add a line here to try an idea. The first one is the reference the others are compared to. */
const RANKERS: Array<[string, Ranker]> = [
  ["production", PRODUCTION],
  ["lexical only", weighted({ lexical: 1, semantic: 0, popularity: 0, recency: 0 })],
  ["semantic only", weighted({ lexical: 0, semantic: 1, popularity: 0, recency: 0 })],
  ["no priors", weighted({ ...DEFAULT_WEIGHTS, popularity: 0, recency: 0 })],
  ["1 rel cos", relativeCosine()],
  ["2 rel 70:30", relativeCosine(lexicalShare(0.7))],
  ["2 rel 60:40", relativeCosine(lexicalShare(0.6))],
  ["2 rel 50:50", relativeCosine(lexicalShare(0.5))],
  ["2 rel 40:60", relativeCosine(lexicalShare(0.4))],
  ["2 rel 30:70", relativeCosine(lexicalShare(0.3))],
  ["3 rrf k60", reciprocalRankFusion(60)],
];

const splitArg = process.argv.find((a) => a.startsWith("--split="))?.slice("--split=".length) ?? "dev";
if (splitArg !== "dev" && splitArg !== "test") throw new Error(`--split must be dev or test, got "${splitArg}"`);
const split: Split = splitArg;

const pool = loadPool();
const f = (x: number) => x.toFixed(3);
const signed = (x: number) => (x >= 0 ? "+" : "") + f(x);

const runs = RANKERS.map(([name, ranker]) => ({ name, scores: evaluate(pool, QUERIES, split, ranker) }));
const reference = runs[0];
console.log(
  `${split}: ${reference.scores.length} queries, ${pool.corpusChunks} chunks, captured ${pool.capturedAt.slice(0, 10)}\n`,
);

console.table(
  Object.fromEntries(
    runs.map(({ name, scores }) => {
      const s = summarize(scores);
      return [
        name,
        { [`nDCG@${K}`]: f(s.ndcg), [`MRR@${K}`]: f(s.mrr), identifier: f(s.identifier), howto: f(s.howto), paraphrase: f(s.paraphrase) },
      ];
    }),
  ),
);
console.log(`Targets found by either retriever (ceiling for any re-ranking): ${f(summarize(reference.scores).recall)}\n`);

const line = (name: string, before: number[], after: number[]) => {
  const c = compare(before, after);
  console.log(`  ${name.padEnd(28)} ${signed(c.diff)}  [${signed(c.low)}, ${signed(c.high)}]  ${c.better} better, ${c.worse} worse`);
};

console.log(`nDCG@${K} against "${reference.name}" (95% interval; if it contains 0, the difference may be luck)`);
for (const { name, scores } of runs.slice(1)) line(name, reference.scores.map((s) => s.ndcg), scores.map((s) => s.ndcg));

// A retriever change needs a new capture; this compares each ranking on the old capture and on this one.
const against = process.argv.find((a) => a.startsWith("--against="))?.slice("--against=".length);
if (against) {
  const old = loadPool(against);
  console.log(`\nSame ranking, capture of ${old.capturedAt.slice(0, 10)} -> this capture`);
  for (const { name, scores } of runs) {
    const ranker = RANKERS.find(([n]) => n === name)![1];
    const before = evaluate(old, QUERIES, split, ranker);
    line(`${name} (was ${f(summarize(before).ndcg)})`, before.map((s) => s.ndcg), scores.map((s) => s.ndcg));
  }
}

const shown = reference.scores.flatMap((s) => s.results);
const share = (test: (r: (typeof shown)[number]) => boolean) =>
  `${Math.round((100 * shown.filter(test).length) / shown.length)}%`;
console.log(
  `\nWhat fills production's first page: changelogs ${share((r) => /(^|\/)(changelog|changes|history)\.md$/i.test(r.path))}, ` +
    `other markdown ${share((r) => r.language === "md" && !/(^|\/)(changelog|changes|history)\.md$/i.test(r.path))}, ` +
    `zod ${share((r) => r.repo === "colinhacks/zod")}`,
);

const best = (queries: readonly string[]) =>
  pool.queries
    .filter((p) => queries.includes(p.query))
    .map((p) => p.semantic[0][1])
    .sort((a, b) => a - b);
const describe = (xs: number[]) => `min ${f(xs[0])}, mean ${f(mean(xs))}, max ${f(xs[xs.length - 1])}`;
console.log("\nBest cosine similarity per query (could a cut-off separate them?)");
console.log(`  answerable  ${describe(best(QUERIES.filter((q) => q.split === split).map((q) => q.query)))}`);
console.log(`  no answer   ${describe(best(NO_ANSWER_QUERIES))}`);

console.log(`\nWorst queries for "${reference.name}"`);
for (const s of [...reference.scores].sort((a, b) => a.ndcg - b.ndcg).slice(0, 12)) {
  const top = s.results[0];
  const missing = s.recall < 1 ? `, ${Math.round(100 * s.recall)}% of targets retrieved` : "";
  console.log(`  ${f(s.ndcg)}  ${s.query}  (#1: ${top.repo}/${top.path}:${top.startLine}${missing})`);
}
