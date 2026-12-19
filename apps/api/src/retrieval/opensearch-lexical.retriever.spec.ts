import {
  buildLexicalQuery,
  mapHits,
  MAX_LIMIT,
  OpenSearchLexicalRetriever,
} from "./opensearch-lexical.retriever";
import { LexicalSearchError } from "./types";

const HIT = {
  _id: "abc123",
  _score: 7.5,
  _source: {
    repo: "psf/requests",
    path: "src/sessions.py",
    language: "py",
    start_line: 10,
    end_line: 40,
    content: "class Session: ...",
    stars: 54878,
    pushed_at: "2026-12-03T22:56:09Z",
  },
};

function fakeFetch(response: Partial<Response> & { json?: () => Promise<unknown> }) {
  return jest.fn(async () => response as Response);
}

describe("buildLexicalQuery", () => {
  it("matches on content with no filters", () => {
    const body = buildLexicalQuery("rate limiter", {}, 10);
    expect(body.size).toBe(10);
    expect(body.query.bool.must).toEqual([{ match: { content: { query: "rate limiter" } } }]);
    expect(body.query.bool.filter).toEqual([]);
  });

  it("puts filters in bool.filter (exact, unscored), never in must", () => {
    const body = buildLexicalQuery("x", { language: "py", repo: "psf/requests" }, 5);
    expect(body.query.bool.filter).toEqual([
      { term: { language: "py" } },
      { term: { repo: "psf/requests" } },
    ]);
    expect(body.query.bool.must).toHaveLength(1);
  });

  it("gives extra credit to chunks that define every name in the query", () => {
    // `should` = optional extra score; "and" = silent for prose like "send a request",
    // which would otherwise boost every chunk that defines a function called `request`.
    const body = buildLexicalQuery("HTTPAdapter", {}, 10);
    expect(body.query.bool.should).toEqual([{ match: { defines: { query: "HTTPAdapter", operator: "and" } } }]);
  });

  it("does not pre-analyse the query: OpenSearch applies the field's search_analyzer", () => {
    // Guards the camelCase/snake_case fix: the raw string must reach the match clause.
    const body = buildLexicalQuery("RateLimiter retry_with_backoff", {}, 3);
    expect(body.query.bool.must[0].match.content.query).toBe("RateLimiter retry_with_backoff");
  });
});

describe("mapHits", () => {
  it("maps a full hit to a typed candidate", () => {
    expect(mapHits({ hits: { hits: [HIT] } })).toEqual([
      {
        chunkId: "abc123",
        bm25: 7.5,
        repo: "psf/requests",
        path: "src/sessions.py",
        language: "py",
        startLine: 10,
        endLine: 40,
        content: "class Session: ...",
        stars: 54878,
        pushedAt: "2026-12-03T22:56:09Z",
      },
    ]);
  });

  it("tolerates chunks indexed before ranking metadata existed", () => {
    const legacy = { ...HIT, _source: { ...HIT._source, stars: undefined, pushed_at: undefined, language: undefined } };
    const [h] = mapHits({ hits: { hits: [legacy] } });
    expect(h.stars).toBe(0);
    expect(h.pushedAt).toBeNull();
    expect(h.language).toBe("");
  });

  it("returns [] for no hits", () => {
    expect(mapHits({ hits: { hits: [] } })).toEqual([]);
  });
});

describe("OpenSearchLexicalRetriever", () => {
  it("POSTs the query to <host>/<index>/_search and maps the response", async () => {
    const fetchFn = fakeFetch({ ok: true, json: async () => ({ hits: { hits: [HIT] } }) });
    const r = new OpenSearchLexicalRetriever("http://os:9200/", "code_chunks", fetchFn as never);
    const out = await r.search("  session  ", { language: "py" }, 3);

    expect(out).toHaveLength(1);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://os:9200/code_chunks/_search"); // trailing slash handled
    expect(init.method).toBe("POST");
    const sent = JSON.parse(init.body as string);
    expect(sent.query.bool.must[0].match.content.query).toBe("session"); // trimmed
    expect(sent.size).toBe(3);
  });

  it("returns [] without any network call for a blank query", async () => {
    const fetchFn = fakeFetch({ ok: true });
    const r = new OpenSearchLexicalRetriever("http://os:9200", "i", fetchFn as never);
    expect(await r.search("   ", {}, 5)).toEqual([]);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it.each([0, -1, 1.5, MAX_LIMIT + 1, NaN])("rejects limit %s", async (limit) => {
    const r = new OpenSearchLexicalRetriever("http://os:9200", "i", fakeFetch({ ok: true }) as never);
    await expect(r.search("x", {}, limit)).rejects.toThrow(RangeError);
  });

  it("wraps non-2xx responses in LexicalSearchError with the status", async () => {
    const fetchFn = fakeFetch({ ok: false, status: 503, text: async () => "cluster down" });
    const r = new OpenSearchLexicalRetriever("http://os:9200", "i", fetchFn as never);
    await expect(r.search("x", {}, 5)).rejects.toThrow(/503.*cluster down/);
    await expect(r.search("x", {}, 5)).rejects.toBeInstanceOf(LexicalSearchError);
  });

  it("wraps network failures / timeouts in LexicalSearchError", async () => {
    const fetchFn = jest.fn(async () => {
      throw new Error("ECONNREFUSED");
    });
    const r = new OpenSearchLexicalRetriever("http://os:9200", "i", fetchFn as never);
    await expect(r.search("x", {}, 5)).rejects.toThrow(/unreachable.*ECONNREFUSED/);
  });
});
