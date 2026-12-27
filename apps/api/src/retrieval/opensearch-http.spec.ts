import { opensearchCheck } from "../health/readiness";
import { OpenSearchFacetSource } from "./opensearch-facets";
import { openSearchEndpoint } from "./opensearch-http";
import { OpenSearchLexicalRetriever } from "./opensearch-lexical.retriever";
import { FacetsError, LexicalSearchError } from "./types";

const basic = (login: string) => `Basic ${Buffer.from(login).toString("base64")}`;

describe("openSearchEndpoint", () => {
  it("leaves a URL without a login alone, minus the trailing slash", () => {
    expect(openSearchEndpoint("http://os:9200/")).toEqual({ url: "http://os:9200", headers: {} });
  });

  it("moves the login into an Authorization header", () => {
    expect(openSearchEndpoint("https://avnadmin:s3cret@os.example:12345")).toEqual({
      url: "https://os.example:12345",
      headers: { authorization: basic("avnadmin:s3cret") },
    });
  });

  it("decodes percent-encoded characters: the header needs the real password", () => {
    expect(openSearchEndpoint("https://u:p%40ss%2Fword@os:1").headers.authorization).toBe(basic("u:p@ss/word"));
  });
});

/** Every caller of OpenSearch, against a hosted-style URL whose login must never surface. */
describe("a hosted OpenSearch URL (login inside)", () => {
  const HOSTED = "https://avnadmin:s3cret@os.example:12345";
  const callers: Array<[string, (f: typeof fetch) => Promise<unknown>]> = [
    ["lexical search", (f) => new OpenSearchLexicalRetriever(HOSTED, "i", f).search("x", {}, 5)],
    ["facets", (f) => new OpenSearchFacetSource(HOSTED, "i", f).facets()],
    ["readiness", (f) => opensearchCheck(HOSTED, "i", f).run()],
  ];

  it.each(callers)("%s: sends the login as a header, not in the URL", async (_, call) => {
    const fetchFn = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>(async () =>
      Response.json({ hits: { hits: [] } }),
    );
    await call(fetchFn);

    const [url, init] = fetchFn.mock.calls[0];
    expect(() => new Request(url)).not.toThrow(); // the real fetch refuses a URL with a login
    expect(String(url)).toMatch(/^https:\/\/os\.example:12345\/i\//);
    expect(new Headers(init?.headers).get("authorization")).toBe(basic("avnadmin:s3cret"));
  });

  it.each(callers)("%s: keeps the login out of its error message", async (_, call) => {
    const down = jest.fn(async (url: Parameters<typeof fetch>[0]) => {
      throw new TypeError(`fetch failed: ${String(url)}`); // undici's own errors quote the URL
    });
    const err = await call(down as typeof fetch).catch((e: unknown) => String(e));
    expect(err).toMatch(/fetch failed/);
    expect(err).not.toMatch(/s3cret|avnadmin/);
  });
});

/** The timeout can fire after the headers arrive, while the body is still being read. */
describe("a response that times out half-way", () => {
  const stalled = (async () => ({
    ok: true,
    json: () => Promise.reject(new DOMException("The operation was aborted due to timeout", "TimeoutError")),
  })) as unknown as typeof fetch;

  it("counts as OpenSearch being down, so /search can still serve the other side", async () => {
    const search = new OpenSearchLexicalRetriever("http://os:9200", "i", stalled).search("x", {}, 5);
    await expect(search).rejects.toThrow(LexicalSearchError);
    await expect(new OpenSearchFacetSource("http://os:9200", "i", stalled).facets()).rejects.toThrow(FacetsError);
  });
});
