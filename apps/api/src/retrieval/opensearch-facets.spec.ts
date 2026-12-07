import { buildFacetsQuery, mapFacets, OpenSearchFacetSource } from "./opensearch-facets";
import { FacetsError } from "./types";

const BODY = {
  aggregations: {
    languages: { buckets: [{ key: "ts", doc_count: 1374 }, { key: "", doc_count: 3 }, { key: "py", doc_count: 804 }] },
    repos: { buckets: [{ key: "colinhacks/zod", doc_count: 1403 }, { key: "psf/requests", doc_count: 183 }] },
  },
};

function source(fetchFn: jest.Mock) {
  return new OpenSearchFacetSource("http://os:9200/", "code_chunks", fetchFn as unknown as typeof fetch);
}

describe("facets", () => {
  it("asks only for aggregations, on the exact-match keyword fields", () => {
    const q = buildFacetsQuery();
    expect(q.size).toBe(0);
    expect(q.aggs.languages.terms.field).toBe("language");
    expect(q.aggs.repos.terms.field).toBe("repo");
  });

  it("keeps the order OpenSearch gave (most common first) and drops the empty language", () => {
    expect(mapFacets(BODY)).toEqual({
      languages: [{ value: "ts", count: 1374 }, { value: "py", count: 804 }],
      repos: [{ value: "colinhacks/zod", count: 1403 }, { value: "psf/requests", count: 183 }],
    });
  });

  it("returns empty lists for an empty index", () => {
    expect(mapFacets({})).toEqual({ languages: [], repos: [] });
  });

  it("POSTs the query to the index's _search URL and maps the response", async () => {
    const fetchFn = jest.fn().mockResolvedValue({ ok: true, json: async () => BODY });
    const facets = await source(fetchFn).facets();

    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe("http://os:9200/code_chunks/_search");
    expect(JSON.parse(init.body)).toEqual(buildFacetsQuery());
    expect(facets.repos).toHaveLength(2);
  });

  it("raises FacetsError (a 502, not a 500) when OpenSearch is unreachable or errors", async () => {
    await expect(source(jest.fn().mockRejectedValue(new Error("ECONNREFUSED"))).facets()).rejects.toThrow(FacetsError);
    const bad = jest.fn().mockResolvedValue({ ok: false, status: 500, text: async () => "boom" });
    await expect(source(bad).facets()).rejects.toThrow(/500: boom/);
  });
});
