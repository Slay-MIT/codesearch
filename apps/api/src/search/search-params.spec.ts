import { BadRequestException } from "@nestjs/common";
import { DEFAULT_LIMIT, MAX_QUERY_LENGTH, parseSearchParams } from "./search-params";

describe("parseSearchParams", () => {
  it("applies defaults", () => {
    expect(parseSearchParams({ q: "session" })).toEqual({ q: "session", filters: {}, limit: DEFAULT_LIMIT });
  });

  it("parses all params and trims q", () => {
    expect(parseSearchParams({ q: "  rate limiter ", limit: "25", language: "py", repo: "psf/requests" })).toEqual({
      q: "rate limiter",
      filters: { language: "py", repo: "psf/requests" },
      limit: 25,
    });
  });

  it("ignores empty filter values (e.g. ?language=)", () => {
    expect(parseSearchParams({ q: "x", language: "" }).filters).toEqual({});
  });

  it.each([{}, { q: "" }, { q: "   " }])("requires q: %j", (raw) => {
    expect(() => parseSearchParams(raw)).toThrow(BadRequestException);
  });

  it("rejects an over-long q", () => {
    expect(() => parseSearchParams({ q: "a".repeat(MAX_QUERY_LENGTH + 1) })).toThrow(/at most/);
  });

  it.each(["0", "-3", "abc", "1.5", "101", "1e2"])("rejects limit %s", (limit) => {
    expect(() => parseSearchParams({ q: "x", limit })).toThrow(/limit/);
  });

  it("rejects filter values with unexpected characters", () => {
    expect(() => parseSearchParams({ q: "x", repo: 'a" OR 1=1' })).toThrow(/repo/);
    expect(() => parseSearchParams({ q: "x", language: "py;drop" })).toThrow(/language/);
  });

  it("accepts realistic filter values", () => {
    expect(parseSearchParams({ q: "x", language: "c++", repo: "vercel/next.js" }).filters).toEqual({
      language: "c++",
      repo: "vercel/next.js",
    });
  });

  it("rejects repeated params (?q=a&q=b arrives as an array)", () => {
    expect(() => parseSearchParams({ q: ["a", "b"] })).toThrow(/once/);
  });
});
