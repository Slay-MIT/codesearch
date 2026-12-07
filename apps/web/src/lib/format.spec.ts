import { apiBaseUrl } from "./config";
import { formatStars, githubUrl, snippet, timeAgo } from "./format";

describe("formatStars", () => {
  it.each([
    [0, "0"],
    [999, "999"],
    [1000, "1k"],
    [1234, "1.2k"],
    [54877, "54.9k"],
    [105340, "105.3k"],
  ])("%i -> %s", (n, expected) => expect(formatStars(n)).toBe(expected));
});

describe("timeAgo", () => {
  const now = new Date("2026-12-07T12:00:00Z");
  it.each([
    ["2026-12-07T11:59:30Z", "just now"],
    ["2026-12-07T11:55:00Z", "5 minutes ago"],
    ["2026-12-07T11:00:00Z", "1 hour ago"],
    ["2026-12-04T12:00:00Z", "3 days ago"],
    ["2026-10-07T12:00:00Z", "2 months ago"],
    ["2024-08-15T03:10:55Z", "2 years ago"],
  ])("%s -> %s", (iso, expected) => expect(timeAgo(iso, now)).toBe(expected));

  it("says unknown for null or garbage, and never goes negative for a future time", () => {
    expect(timeAgo(null, now)).toBe("unknown");
    expect(timeAgo("not a date", now)).toBe("unknown");
    expect(timeAgo("2030-01-01T00:00:00Z", now)).toBe("just now");
  });
});

describe("githubUrl", () => {
  it("links to the line range on the default branch", () => {
    expect(githubUrl("psf/requests", "src/requests/api.py", 10, 42)).toBe(
      "https://github.com/psf/requests/blob/HEAD/src/requests/api.py#L10-L42",
    );
  });
  it("uses a single line anchor for a one-line chunk", () => {
    expect(githubUrl("a/b", "x.py", 7, 7)).toMatch(/#L7$/);
  });
  it("encodes each path segment but keeps the slashes", () => {
    expect(githubUrl("a/b", "docs/my file#1.md", 1, 2)).toContain("/docs/my%20file%231.md#");
  });
});

describe("snippet", () => {
  it("returns short content whole, without trailing blank lines", () => {
    expect(snippet("a\nb\n\n", 5)).toEqual({ text: "a\nb", truncated: false });
  });
  it("cuts long content and says so", () => {
    expect(snippet("1\n2\n3\n4", 2)).toEqual({ text: "1\n2", truncated: true });
  });
  it("does not cut content that is exactly the limit", () => {
    expect(snippet("1\n2", 2).truncated).toBe(false);
  });
});

describe("apiBaseUrl", () => {
  it("defaults to the local api", () => {
    expect(apiBaseUrl({})).toBe("http://localhost:3001");
  });
  it("uses API_URL when set", () => {
    expect(apiBaseUrl({ API_URL: " https://api.example.com " })).toBe("https://api.example.com");
  });
  it.each(["not a url", "ftp://host", "javascript:alert(1)"])("rejects %j", (bad) => {
    expect(() => apiBaseUrl({ API_URL: bad })).toThrow(/API_URL must be an http\(s\) URL/);
  });
});
