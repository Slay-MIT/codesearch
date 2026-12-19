import {
  buildSemanticQuery,
  mapRows,
  PgvectorSemanticRetriever,
  Queryable,
  vectorLiteral,
} from "./pgvector-semantic.retriever";
import { EMBEDDING_DIM } from "./transformers-query-embedder";
import { EmbeddingError, MAX_LIMIT, QueryEmbedder, SemanticSearchError } from "./types";

const VEC = Array.from({ length: EMBEDDING_DIM }, (_, i) => (i % 2 ? -0.05 : 0.05));

const ROW = {
  chunk_id: "abc123",
  repo: "psf/requests",
  path: "src/sessions.py",
  language: "py",
  start_line: 10,
  end_line: 40,
  content: "class Session: ...",
  stars: 54878,
  pushed_at: new Date("2026-12-03T22:56:09Z"),
  similarity: 0.83,
};

function fakes(rows: unknown[] = [ROW]) {
  const db = { query: jest.fn<ReturnType<Queryable["query"]>, Parameters<Queryable["query"]>>(async () => ({ rows })) };
  const embedder = { embed: jest.fn<Promise<number[]>, [string]>(async () => VEC) };
  return { db, embedder, retriever: new PgvectorSemanticRetriever(db, embedder as QueryEmbedder) };
}

describe("vectorLiteral", () => {
  it("formats pgvector text input", () => {
    expect(vectorLiteral(VEC)).toMatch(/^\[0\.05,-0\.05,0\.05,.*\]$/);
  });

  it.each([
    ["wrong dimension", VEC.slice(1)],
    ["NaN", [...VEC.slice(1), NaN]],
    ["Infinity", [...VEC.slice(1), Infinity]],
  ])("rejects %s", (_, v) => {
    expect(() => vectorLiteral(v)).toThrow(RangeError);
  });
});

describe("buildSemanticQuery", () => {
  it("scores each chunk by its best window, similarity = 1 - cosine distance", () => {
    const { text, values } = buildSemanticQuery(VEC, {}, 10);
    expect(text).toMatch(/MAX\(1 - \(w\.embedding <=> \$1::vector\)\) AS similarity/);
    expect(text).toMatch(/FROM chunk_windows w\n {2}GROUP BY w\.chunk_id/);
    expect(text).toMatch(/ORDER BY similarity DESC, w\.chunk_id\n {2}LIMIT \$2\n/);
    // ties broken by id, so equal scores never reorder between runs
    expect(text).toMatch(/ORDER BY best\.similarity DESC, c\.chunk_id$/);
    expect(values).toEqual([vectorLiteral(VEC), 10]);
  });

  it("joins the chunks table for filters only when there are filters", () => {
    expect(buildSemanticQuery(VEC, {}, 10).text).not.toMatch(/WHERE|JOIN code_chunks f/);
    const { text } = buildSemanticQuery(VEC, { repo: "o/r" }, 5);
    expect(text).toMatch(/JOIN code_chunks f ON f\.chunk_id = w\.chunk_id\n {2}WHERE f\.repo = \$2\n/);
  });

  it("numbers filter parameters correctly with both filters", () => {
    const { text, values } = buildSemanticQuery(VEC, { language: "py", repo: "psf/requests" }, 5);
    expect(text).toMatch(/WHERE f\.language = \$2 AND f\.repo = \$3/);
    expect(text).toMatch(/LIMIT \$4\n/);
    expect(values.slice(1)).toEqual(["py", "psf/requests", 5]);
  });

  it("numbers correctly with only the repo filter", () => {
    const { text, values } = buildSemanticQuery(VEC, { repo: "o/r" }, 5);
    expect(text).toMatch(/WHERE f\.repo = \$2\n/);
    expect(values.slice(1)).toEqual(["o/r", 5]);
  });

  it("never puts user input into the SQL text (bind parameters only)", () => {
    const evil = "x'; DROP TABLE code_chunks; --";
    const { text, values } = buildSemanticQuery(VEC, { language: evil, repo: evil }, 5);
    expect(text).not.toContain(evil);
    expect(values).toContain(evil);
  });
});

describe("mapRows", () => {
  it("maps a row to a typed hit with an ISO 8601 UTC pushedAt", () => {
    expect(mapRows([ROW])).toEqual([
      {
        chunkId: "abc123",
        similarity: 0.83,
        repo: "psf/requests",
        path: "src/sessions.py",
        language: "py",
        startLine: 10,
        endLine: 40,
        content: "class Session: ...",
        stars: 54878,
        pushedAt: "2026-12-03T22:56:09.000Z",
      },
    ]);
  });

  it("degrades unknown ranking signals to 0 / null", () => {
    const [h] = mapRows([{ ...ROW, stars: null, pushed_at: null }]);
    expect(h.stars).toBe(0);
    expect(h.pushedAt).toBeNull();
  });
});

describe("PgvectorSemanticRetriever", () => {
  it("embeds the trimmed query and runs the built SQL", async () => {
    const { db, embedder, retriever } = fakes();
    const out = await retriever.search("  retry with backoff ", { language: "py" }, 3);

    expect(embedder.embed).toHaveBeenCalledWith("retry with backoff");
    const [text, values] = db.query.mock.calls[0];
    expect(text).toMatch(/WHERE f\.language = \$2/);
    expect(values).toEqual([vectorLiteral(VEC), "py", 3]);
    expect(out.map((h) => h.chunkId)).toEqual(["abc123"]);
  });

  it("returns [] for a blank query without embedding or querying", async () => {
    const { db, embedder, retriever } = fakes();
    expect(await retriever.search("   ", {}, 5)).toEqual([]);
    expect(embedder.embed).not.toHaveBeenCalled();
    expect(db.query).not.toHaveBeenCalled();
  });

  it.each([0, -1, 1.5, MAX_LIMIT + 1, NaN])("rejects limit %s", async (limit) => {
    const { retriever } = fakes();
    await expect(retriever.search("x", {}, limit)).rejects.toThrow(RangeError);
  });

  it("wraps database failures in SemanticSearchError", async () => {
    const { db, retriever } = fakes();
    db.query.mockRejectedValue(new Error("connection terminated"));
    await expect(retriever.search("x", {}, 5)).rejects.toThrow(SemanticSearchError);
    await expect(retriever.search("x", {}, 5)).rejects.toThrow(/connection terminated/);
  });

  it("lets EmbeddingError through untouched and skips the DB", async () => {
    const { db, embedder, retriever } = fakes();
    embedder.embed.mockRejectedValue(new EmbeddingError("model download failed"));
    await expect(retriever.search("x", {}, 5)).rejects.toThrow(EmbeddingError);
    expect(db.query).not.toHaveBeenCalled();
  });

  it("treats a malformed embedding as a bug (RangeError), not an upstream failure", async () => {
    const { embedder, retriever } = fakes();
    embedder.embed.mockResolvedValue([0.1, 0.2]);
    await expect(retriever.search("x", {}, 5)).rejects.toThrow(RangeError);
  });
});
