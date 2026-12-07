import { describeFilters, readFilters, searchKey } from "./filters";

describe("readFilters", () => {
  it("reads language and repo", () => {
    expect(readFilters({ language: "py", repo: "psf/requests" })).toEqual({
      language: "py",
      repo: "psf/requests",
    });
  });

  it("treats an unselected dropdown (empty or blank) as no filter", () => {
    expect(readFilters({ language: "", repo: "   " })).toEqual({});
    expect(readFilters({})).toEqual({});
  });

  it("uses the first value when a key is repeated, and trims", () => {
    expect(readFilters({ language: [" ts ", "py"] })).toEqual({ language: "ts" });
  });
});

describe("searchKey", () => {
  it("changes when the query or any filter changes, so the skeleton shows again", () => {
    const base = searchKey("retry", {});
    expect(searchKey("retry", { language: "py" })).not.toBe(base);
    expect(searchKey("retry", { repo: "a/b" })).not.toBe(base);
    expect(searchKey("retry2", {})).not.toBe(base);
    expect(searchKey("retry", {})).toBe(base);
  });

  it("cannot confuse a query with a filter", () => {
    expect(searchKey("a", { language: "b" })).not.toBe(searchKey("a b", {}));
  });
});

describe("describeFilters", () => {
  it("names the active filters, and nothing when unfiltered", () => {
    expect(describeFilters({})).toEqual([]);
    expect(describeFilters({ language: "go", repo: "go-chi/chi" })).toEqual([
      "language go",
      "repo go-chi/chi",
    ]);
  });
});
