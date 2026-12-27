import { buildSnippet, identifierTerms } from "./snippet";

const lines = (n: number, at: Record<number, string> = {}) =>
  Array.from({ length: n }, (_, i) => at[i + 1] ?? `line ${i + 1}`).join("\n");

describe("identifierTerms", () => {
  it("keeps identifiers and drops prose words", () => {
    expect(identifierTerms("HTTPAdapter retry timeout")).toEqual(["httpadapter"]);
    expect(identifierTerms("clear_queue and clearQueue")).toEqual(["clear_queue", "clearqueue"]);
    expect(identifierTerms("show a progress bar while a long task runs")).toEqual([]);
  });

  it("takes a single-word query as it is", () => {
    expect(identifierTerms("middleware")).toEqual(["middleware"]);
    expect(identifierTerms("  ab ")).toEqual([]); // too short to be a useful flag
  });
});

describe("buildSnippet", () => {
  it("numbers lines from startLine when the content fills the range", () => {
    const s = buildSnippet("a\nb\nc", 40, 42, "q");
    expect(s.lines.map((l) => l.number)).toEqual([40, 41, 42]);
    expect(s.truncated).toBe(false);
  });

  it("drops trailing blank lines without shifting the numbers", () => {
    const s = buildSnippet("a\nb\n\n", 10, 13, "q");
    expect(s.lines.map((l) => [l.number, l.text])).toEqual([
      [10, "a"],
      [11, "b"],
    ]);
  });

  it("leaves lines unnumbered when the content does not map onto the range", () => {
    const s = buildSnippet("a\n\nb\n", 1, 9, "q"); // e.g. an old markdown chunk
    expect(s.lines.every((l) => l.number === null)).toBe(true);
    expect(s.lines.map((l) => l.text)).toEqual(["a", "", "b"]);
  });

  it("handles CRLF content", () => {
    expect(buildSnippet("a\r\nb", 1, 2, "q").lines.map((l) => l.text)).toEqual(["a", "b"]);
  });

  it("points at a literal match the preview hides (a definition at line 52 of 60)", () => {
    const content = lines(60, { 52: "const clearQueue = () => {" });
    const s = buildSnippet(content, 1, 60, "clearQueue", 14);
    expect(s.truncated).toBe(true);
    expect(s.lines[51]).toEqual({ number: 52, text: "const clearQueue = () => {", match: true });
    expect(s.hiddenMatch).toEqual({ number: 52, index: 51, term: "clearQueue" });
  });

  it("names the whole identifier when only part of it was typed", () => {
    // The page says "No exact match" for these queries: "CliRunn on line 52" would contradict it.
    const content = lines(60, { 52: "runner = click_testing.CliRunner()" });
    expect(buildSnippet(content, 1, 60, "CliRunn").hiddenMatch?.term).toBe("CliRunner");
    expect(buildSnippet(content, 1, 60, "testing").hiddenMatch?.term).toBe("click_testing");
  });

  it("does not point anywhere when the preview already shows a match", () => {
    const content = lines(60, { 3: "clearQueue()", 52: "clearQueue()" });
    expect(buildSnippet(content, 1, 60, "clearQueue", 14).hiddenMatch).toBeNull();
  });

  it("flags nothing for a natural-language query (no invented match locations)", () => {
    const content = lines(60, { 52: "while (task.running) bar.update()" });
    const s = buildSnippet(content, 1, 60, "show a progress bar while a long task runs", 14);
    expect(s.lines.some((l) => l.match)).toBe(false);
    expect(s.hiddenMatch).toBeNull();
  });
});
