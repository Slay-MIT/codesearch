import { facetLabel, fetchFacets, parseFacets } from "./facets";

const GOOD = {
  languages: [{ value: "ts", count: 1374 }],
  repos: [{ value: "colinhacks/zod", count: 1403 }],
};

describe("parseFacets", () => {
  it("accepts the api's shape", () => {
    expect(parseFacets(GOOD)).toEqual(GOOD);
    expect(parseFacets({ languages: [], repos: [] })).toEqual({ languages: [], repos: [] });
  });

  it.each([
    ["not an object", "oops"],
    ["null", null],
    ["repos missing", { languages: [] }],
    ["a value that is not a string", { languages: [{ value: 1, count: 1 }], repos: [] }],
    ["a count that is not a number", { languages: [], repos: [{ value: "a/b", count: "3" }] }],
    ["a list that is not a list", { languages: "ts", repos: [] }],
  ])("returns null for %s", (_name, body) => {
    expect(parseFacets(body)).toBeNull();
  });
});

describe("fetchFacets", () => {
  const respond = (status: number, body: unknown) =>
    jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>(async () =>
      new Response(typeof body === "string" ? body : JSON.stringify(body), { status }),
    );

  it("calls /search/facets uncached and returns the parsed facets", async () => {
    const fetchFn = respond(200, GOOD);
    expect(await fetchFacets({ baseUrl: "http://api:3001", fetchFn })).toEqual(GOOD);
    const [url, init] = fetchFn.mock.calls[0];
    expect(String(url)).toBe("http://api:3001/search/facets");
    expect(init?.cache).toBe("no-store");
  });

  it("returns null instead of throwing when the api fails, is unreachable, or sends junk", async () => {
    expect(await fetchFacets({ baseUrl: "http://api", fetchFn: respond(502, { message: "down" }) })).toBeNull();
    expect(await fetchFacets({ baseUrl: "http://api", fetchFn: respond(200, "<html>") })).toBeNull();
    expect(await fetchFacets({ baseUrl: "http://api", fetchFn: respond(200, { languages: 1 }) })).toBeNull();
    const down = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>(async () => {
      throw new TypeError("fetch failed");
    });
    expect(await fetchFacets({ baseUrl: "http://api", fetchFn: down })).toBeNull();
  });
});

describe("facetLabel", () => {
  it("shows the count with a thousands separator", () => {
    expect(facetLabel({ value: "colinhacks/zod", count: 1403 })).toBe("colinhacks/zod (1,403)");
  });
});
