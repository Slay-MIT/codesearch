// A tiny stand-in for the real api, used only by the Playwright smoke test.
//
// Why fake it: the browser test is about the UI (form -> URL -> server-rendered results, filters,
// banners), not about OpenSearch or Postgres, which have their own integration tests. A fake makes
// the test fast and deterministic, and lets CI run it without Docker or an embedding model.
//
// It speaks the same JSON as apps/api: /search (with language/repo filters), /search/facets and
// /health. Two magic queries trigger the failure states: "degraded" and "down". "clearQueue"
// returns one 60-line chunk whose definition sits at line 52, below the collapsed preview. "qwxzv"
// is a word no chunk contains: its results are found by meaning only.
// POST /__test/facets?mode=slow|ok makes /search/facets fail after 4 s, as the real one does when
// OpenSearch hangs (to test that the results do not wait for it).
// Two ways a host can treat a request while the api behind it starts:
// POST /__test/asleep?failures=N answers the next N searches itself: not in JSON, and not always with the
// same status. It returns how many of the previous N were left, so a test can count the searches that arrived.
// POST /__test/hold?ms=N keeps every request to the api open until N ms from now.
import { createServer } from "node:http";

const PORT = Number(process.env.PORT ?? 3101);

const chunk = (id, repo, path, language, content, stars) => ({
  chunkId: id,
  repo,
  path,
  startLine: 1,
  endLine: 12,
  language,
  content,
  stars,
  pushedAt: "2026-11-30T10:00:00Z",
});

const CHUNKS = [
  chunk("c1", "psf/requests", "src/requests/adapters.py", "py", "def send(self, request):\n    # retry failed requests\n    return self.max_retries", 52000),
  chunk("c2", "psf/requests", "src/requests/sessions.py", "py", "class Session:\n    def request(self, method, url): ...", 52000),
  chunk("c3", "colinhacks/zod", "packages/zod/src/retry.ts", "ts", "export function retry<T>(fn: () => T) { return fn(); }", 36000),
];

// p-limit-like code: the definition the query names is near the end of the chunk.
const LONG = {
  ...chunk("c4", "sindresorhus/p-limit", "index.js", "js", "", 3000),
  endLine: 60,
  content: Array.from({ length: 60 }, (_, i) =>
    i === 51
      ? "\tconst clearQueue = () => {"
      : i === 4
        ? `\tconst banner = "${"a very long line ".repeat(20)}";` // must scroll, not stretch the page
        : `\t// line ${i + 1} of the queue implementation`,
  ).join("\n"),
};

let facetsMode = "ok";
let failuresLeft = 0;
let heldUntil = 0;

/** What the api returns for a chunk that keyword search did not find. */
function byMeaningOnly(result) {
  const { signals, contributions, raw } = result.breakdown;
  const score = result.score - contributions.lexical;
  const breakdown = {
    signals: { ...signals, lexical: 0 },
    contributions: { ...contributions, lexical: 0 },
    raw: { ...raw, bm25: null },
    matchedBy: ["semantic"],
  };
  return { ...result, score, breakdown };
}

function toResult(c, rank) {
  // Fixed, plausible numbers: lexical dominates, then recency, semantic, popularity.
  const contributions = { lexical: 0.4 - rank * 0.05, semantic: 0.15, popularity: 0.02, recency: 0.09 };
  const score = Object.values(contributions).reduce((a, b) => a + b, 0);
  return {
    ...c,
    score,
    breakdown: {
      signals: { lexical: 1 - rank * 0.1, semantic: 0.5, popularity: 0.3, recency: 0.9 },
      contributions,
      raw: { bm25: 4.2 - rank, similarity: 0.5 },
      matchedBy: ["lexical", "semantic"],
    },
  };
}

function tally(key) {
  const counts = new Map();
  for (const c of CHUNKS) counts.set(c[key], (counts.get(c[key]) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).map(([value, count]) => ({ value, count }));
}

/** What a host sends in the api's place: its own page or a bare text, never the api's JSON. */
function sendAsHost(res) {
  const [status, type, body] =
    failuresLeft % 2 ? [503, "text/html", "<h1>Service waking up</h1>"] : [429, "text/plain", "Too Many Requests"];
  res.writeHead(status, { "content-type": type });
  res.end(body);
}

function send(res, status, body) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

createServer((req, res) => {
  const wait = req.url.startsWith("/search") ? heldUntil - Date.now() : 0;
  if (wait > 0) setTimeout(() => answer(req, res), wait);
  else answer(req, res);
}).listen(PORT, "127.0.0.1", () => console.log(`fake api on http://127.0.0.1:${PORT}`));

function answer(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const q = url.searchParams.get("q") ?? "";

  if (url.pathname === "/health") return send(res, 200, { status: "ok" });
  if (url.pathname === "/__test/facets" && req.method === "POST") {
    facetsMode = url.searchParams.get("mode") === "slow" ? "slow" : "ok";
    return send(res, 200, { facetsMode });
  }
  if (url.pathname === "/__test/asleep" && req.method === "POST") {
    const previouslyLeft = failuresLeft;
    failuresLeft = Number(url.searchParams.get("failures"));
    return send(res, 200, { previouslyLeft });
  }
  if (url.pathname === "/__test/hold" && req.method === "POST") {
    heldUntil = Date.now() + Number(url.searchParams.get("ms"));
    return send(res, 200, { heldUntil });
  }
  if (url.pathname === "/search/facets") {
    if (facetsMode === "slow") {
      return setTimeout(() => send(res, 502, { statusCode: 502, message: "facets are unavailable" }), 4_000);
    }
    return send(res, 200, { languages: tally("language"), repos: tally("repo") });
  }
  if (url.pathname === "/search") {
    if (!q) return send(res, 400, { statusCode: 400, message: "q is required" });
    if (q === "down") return send(res, 502, { statusCode: 502, message: "both stores down" }); // the api's own answer
    if (failuresLeft > 0) {
      sendAsHost(res);
      failuresLeft--;
      return;
    }

    const language = url.searchParams.get("language");
    const repo = url.searchParams.get("repo");
    // "queue implementation" returns the same chunk for a prose query: it has no identifier, so
    // nothing in it may be flagged or scrolled to.
    // "clearQueue clearQueue": two long cards, to check each expands and scrolls on its own.
    const source =
      q === "clearQueue clearQueue"
        ? [LONG, { ...LONG, chunkId: "c5", path: "other.js" }]
        : q === "clearQueue" || q === "queue implementation"
          ? [LONG]
          : CHUNKS;
    const results = source
      .filter((c) => (!language || c.language === language) && (!repo || c.repo === repo))
      .map(toResult)
      .map((r) => (q === "qwxzv" ? byMeaningOnly(r) : r));
    return send(res, 200, {
      query: q,
      count: results.length,
      degraded: q === "degraded" ? ["semantic"] : [],
      results,
    });
  }
  send(res, 404, { statusCode: 404, message: "not found" });
}
