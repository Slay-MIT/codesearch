import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { OpenSearchFacetSource } from "../src/retrieval/opensearch-facets";
import { OpenSearchLexicalRetriever } from "../src/retrieval/opensearch-lexical.retriever";

/**
 * Runs the real retriever against a LIVE OpenSearch. Only when RUN_INTEGRATION=1.
 * Uses a throwaway index built from the committed copy of the ingestion
 * worker's real mapping (so the camelCase/snake_case analyzers are the real
 * ones), and deletes it afterwards — safe against your dev cluster.
 */
const HOST = process.env.OPENSEARCH_HOST ?? "http://localhost:9200";
const run = process.env.RUN_INTEGRATION === "1" ? describe : describe.skip;

const DOCS = [
  { id: "1", repo: "o/py-lib", path: "retry.py", language: "py", content: "def retry_with_backoff(fn): pass", stars: 900, pushed_at: "2026-12-01T00:00:00Z" },
  { id: "2", repo: "o/ts-lib", path: "limits.ts", language: "ts", content: "export class RateLimiter {}", stars: 5, pushed_at: "2020-01-01T00:00:00Z" },
  { id: "3", repo: "o/py-lib", path: "plain.py", language: "py", content: "print('hello world')" }, // legacy: no metadata
  // `defines` as the worker writes it (src/symbols.py): the definition, and a chunk that only uses it
  { id: "4", repo: "o/defs", path: "session.py", language: "py", content: "class Session:\n    def send(self, request):\n        return self.adapter.send(request)", defines: ["Session", "send"] },
  { id: "5", repo: "o/defs", path: "client.py", language: "py", content: "session.send(a)\nsession.send(b)\nsession.send(c)", defines: [] },
];

run("OpenSearchLexicalRetriever (live OpenSearch)", () => {
  const index = `code_chunks_api_it_${randomUUID().slice(0, 8)}`;
  const retriever = new OpenSearchLexicalRetriever(HOST, index);

  const http = (path: string, init?: RequestInit) => fetch(`${HOST}/${path}`, init);

  beforeAll(async () => {
    const mapping = JSON.parse(readFileSync(join(__dirname, "fixtures", "code_chunks.index.json"), "utf8"));
    const created = await http(index, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(mapping) });
    expect(created.ok).toBe(true);
    const ndjson = DOCS.flatMap(({ id, ...src }) => [JSON.stringify({ index: { _index: index, _id: id } }), JSON.stringify({ ...src, start_line: 1, end_line: 3 })]).join("\n") + "\n";
    const bulk = await http("_bulk?refresh=true", { method: "POST", headers: { "content-type": "application/x-ndjson" }, body: ndjson });
    expect(((await bulk.json()) as { errors: boolean }).errors).toBe(false);
  });

  afterAll(async () => {
    await http(index, { method: "DELETE" });
  });

  it.each([
    ["backoff retry", "retry.py"], // snake_case parts
    ["rate limiter", "limits.ts"], // camelCase parts
    ["RateLimiter", "limits.ts"], // exact identifier
    ["retry_with_backoff", "retry.py"],
  ])("finds %j as the top hit -> %s", async (q, path) => {
    const hits = await retriever.search(q, {}, 5);
    expect(hits[0]?.path).toBe(path);
    expect(hits[0].bm25).toBeGreaterThan(0);
  });

  it("ranks the chunk that defines a name above one that only calls it", async () => {
    // client.py says `send` three times and would win on keyword counts alone
    const hits = await retriever.search("send", { repo: "o/defs" }, 5);
    expect(hits.map((h) => h.path)).toEqual(["session.py", "client.py"]);
  });

  it("keeps the score ratios the ranking was tuned on, whichever OpenSearch version answers", async () => {
    // Fusion divides each score by the query's best one (docs/ranking.md), so the ratios are what counts, not the
    // numbers: OpenSearch 3 replaced its BM25 class. Ratios that moved would change the ranking without any error.
    const hits = await retriever.search("def class session", {}, 5);
    expect(hits.map((h) => h.path)).toEqual(["session.py", "client.py", "limits.ts", "retry.py"]);
    const ratios = hits.map((h) => h.bm25 / hits[0].bm25);
    [1, 0.609, 0.4987, 0.4368].forEach((expected, i) => expect(ratios[i]).toBeCloseTo(expected, 3));
  });

  it("maps ranking metadata, and tolerates a chunk that has none", async () => {
    const [withMeta] = await retriever.search("retry_with_backoff", {}, 1);
    expect(withMeta).toMatchObject({ chunkId: "1", stars: 900, repo: "o/py-lib", startLine: 1, endLine: 3 });
    expect(withMeta.pushedAt).toMatch(/^2026-12-01T00:00:00/);
    const [legacy] = await retriever.search("hello world", {}, 1);
    expect(legacy).toMatchObject({ chunkId: "3", stars: 0, pushedAt: null });
  });

  it("filters by language and repo", async () => {
    expect((await retriever.search("class retry", { language: "ts" }, 10)).map((h) => h.path)).toEqual(["limits.ts"]);
    const inRepo = await retriever.search("def class print", { repo: "o/py-lib" }, 10);
    expect(inRepo.every((h) => h.repo === "o/py-lib")).toBe(true);
    expect(await retriever.search("retry", { repo: "nope/none" }, 10)).toEqual([]);
  });

  it("lists the languages and repos that exist, most common first", async () => {
    const facets = await new OpenSearchFacetSource(HOST, index).facets();
    expect(facets.languages).toEqual([{ value: "py", count: 4 }, { value: "ts", count: 1 }]);
    // equal counts are ordered by name (OpenSearch terms aggregation)
    expect(facets.repos).toEqual([{ value: "o/defs", count: 2 }, { value: "o/py-lib", count: 2 }, { value: "o/ts-lib", count: 1 }]);
  });

  it("respects limit and returns [] when nothing matches", async () => {
    expect(await retriever.search("def class print", {}, 1)).toHaveLength(1);
    expect(await retriever.search("zzzznotpresent", {}, 5)).toEqual([]);
  });
});
