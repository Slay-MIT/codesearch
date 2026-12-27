import { type RetrieverName, SearchError, fetchSearch, isMeaningOnly, parseSearchResponse } from "./search";

const SIGNALS = { lexical: 1, semantic: 0.5, popularity: 0.2, recency: 0.9 };
const CONTRIBUTIONS = { lexical: 0.35, semantic: 0.225, popularity: 0.02, recency: 0.09 };

const result = (over: Record<string, unknown> = {}) => ({
  chunkId: "c1",
  repo: "psf/requests",
  path: "src/a.py",
  startLine: 1,
  endLine: 9,
  language: "py",
  content: "def f(): pass",
  stars: 100,
  pushedAt: "2026-12-01T00:00:00Z",
  score: 0.685,
  breakdown: {
    signals: SIGNALS,
    contributions: CONTRIBUTIONS,
    raw: { bm25: 3.2, similarity: null },
    matchedBy: ["lexical"],
  },
  ...over,
});

const response = (over: Record<string, unknown> = {}) => ({
  query: "retry",
  count: 1,
  degraded: [],
  results: [result()],
  ...over,
});

describe("parseSearchResponse", () => {
  it("accepts a well-formed response, keeping nulls", () => {
    const parsed = parseSearchResponse(response());
    expect(parsed.results[0].breakdown.raw).toEqual({ bm25: 3.2, similarity: null });
    expect(parsed.results[0].pushedAt).toBe("2026-12-01T00:00:00Z");
    expect(parseSearchResponse(response({ results: [result({ pushedAt: null })] })).results[0].pushedAt).toBeNull();
  });

  it("keeps the degraded list", () => {
    expect(parseSearchResponse(response({ degraded: ["semantic"] })).degraded).toEqual(["semantic"]);
  });

  it.each([
    ["not an object", "oops"],
    ["null", null],
    ["results missing", { query: "q", count: 0, degraded: [] }],
    ["unknown retriever name", response({ degraded: ["bing"] })],
    ["result field has the wrong type", response({ results: [result({ stars: "many" })] })],
    ["a signal is missing", response({ results: [result({ breakdown: { ...result().breakdown, signals: { lexical: 1 } } })] })],
    ["a score is NaN-like (null)", response({ results: [result({ score: null })] })],
  ])("rejects %s with an 'unexpected' error", (_name, body) => {
    expect(() => parseSearchResponse(body)).toThrow(SearchError);
    try {
      parseSearchResponse(body);
    } catch (e) {
      expect((e as SearchError).kind).toBe("unexpected");
    }
  });
});

describe("isMeaningOnly", () => {
  const found = (...matchedBy: RetrieverName[]) => result({ breakdown: { ...result().breakdown, matchedBy } });
  const check = (results: unknown[], degraded: RetrieverName[] = []) =>
    isMeaningOnly(parseSearchResponse(response({ results, degraded })));

  it("is true when keyword search found none of the results", () => {
    expect(check([found("semantic"), found("semantic")])).toBe(true);
    expect(check([found("semantic"), found("lexical", "semantic")])).toBe(false);
  });

  it("describes only the results it is given, not what ranks below them", () => {
    const ranked = [...Array.from({ length: 10 }, () => found("semantic")), found("lexical")];
    expect(check(ranked.slice(0, 10))).toBe(true); // the page at limit=10
    expect(check(ranked)).toBe(false); // the same search at limit=11
  });

  it("stays out of the way of the messages for no results and for keyword search being down", () => {
    expect(check([])).toBe(false);
    expect(check([found("semantic")], ["lexical"])).toBe(false);
  });
});

describe("fetchSearch", () => {
  const json = (status: number, body: unknown) =>
    jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>(async () =>
      new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }),
    );

  it("calls /search with the encoded query and limit, uncached", async () => {
    const fetchFn = json(200, response());
    await fetchSearch("rate limiter & co", { baseUrl: "http://api:3001", limit: 5, fetchFn });
    const [url, init] = fetchFn.mock.calls[0];
    expect(String(url)).toBe("http://api:3001/search?q=rate+limiter+%26+co&limit=5");
    expect(init?.cache).toBe("no-store");
  });

  it("sends only the filters that are set", async () => {
    const both = json(200, response());
    await fetchSearch("q", { baseUrl: "http://api", filters: { language: "py", repo: "psf/requests" }, fetchFn: both });
    expect(String(both.mock.calls[0][0])).toBe("http://api/search?q=q&limit=10&language=py&repo=psf%2Frequests");

    const none = json(200, response());
    await fetchSearch("q", { baseUrl: "http://api", filters: {}, fetchFn: none });
    expect(String(none.mock.calls[0][0])).toBe("http://api/search?q=q&limit=10");
  });

  it("returns the parsed response", async () => {
    const out = await fetchSearch("retry", { baseUrl: "http://api", fetchFn: json(200, response()) });
    expect(out.count).toBe(1);
  });

  it("maps 400 to bad_request using the api's message (string or list)", async () => {
    const one = json(400, { statusCode: 400, message: "q is required" });
    await expect(fetchSearch("x", { baseUrl: "http://api", fetchFn: one })).rejects.toMatchObject({
      kind: "bad_request",
      message: "q is required",
    });
    const many = json(400, { message: ["a", "b"] });
    await expect(fetchSearch("x", { baseUrl: "http://api", fetchFn: many })).rejects.toMatchObject({
      kind: "bad_request",
      message: "a; b",
    });
  });

  it("maps the api's own 502 to unavailable: it runs, and both stores are down", async () => {
    await expect(
      fetchSearch("x", { baseUrl: "http://api", fetchFn: json(502, { message: "boom" }) }),
    ).rejects.toMatchObject({ kind: "unavailable", message: expect.stringMatching(/OpenSearch and Postgres/) });
  });

  // A host may answer for an api it is still starting. It does not say how, so the status must not matter.
  it.each([200, 404, 429, 500, 502, 503])("maps a %i that is not JSON to not_ready, without blaming the stores", async (status) => {
    const host = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>(async () => new Response("<h1>Waking up</h1>", { status }));
    await expect(fetchSearch("x", { baseUrl: "http://api", fetchFn: host })).rejects.toMatchObject({
      kind: "not_ready",
      message: "The search API is not ready.",
    });
  });

  it.each([429, 503, 504])("maps a %i in JSON to not_ready: /search never sends one", async (status) => {
    await expect(
      fetchSearch("x", { baseUrl: "http://api", fetchFn: json(status, { message: "try later" }) }),
    ).rejects.toMatchObject({ kind: "not_ready" });
  });

  it("maps an unreachable api to not_ready", async () => {
    const down = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>(async () => {
      throw new TypeError("fetch failed");
    });
    await expect(fetchSearch("x", { baseUrl: "http://api", fetchFn: down })).rejects.toMatchObject({
      kind: "not_ready",
    });
  });

  it.each([
    [500, "bug"],
    [404, "Cannot GET /search"], // a wrong API_URL: waiting would only hide it
  ])("maps the api's own %i to unexpected, with its message", async (status, message) => {
    await expect(
      fetchSearch("x", { baseUrl: "http://api", fetchFn: json(status, { message }) }),
    ).rejects.toMatchObject({ kind: "unexpected", message: `Search failed: ${message}` });
  });
});
