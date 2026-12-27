/**
 * Turns a result's `content` into the lines the code preview shows: numbered with the file's own
 * line numbers when they can be trusted, flagged where an identifier from the query appears
 * literally, and split into a short preview and the rest.
 *
 * Only literal text matches are flagged. A result found by meaning alone usually has none, and the
 * preview must not pretend it does.
 */

/** Lines shown before "Show all". Enough for a signature and its first block. */
export const PREVIEW_LINES = 14;

export interface CodeLine {
  /** Line number in the source file, or null when the content's lines don't map onto the range. */
  number: number | null;
  text: string;
  /** Contains one of the query's identifier terms (case-insensitive substring). */
  match: boolean;
}

export interface Snippet {
  lines: CodeLine[];
  /** More lines exist than the preview shows. */
  truncated: boolean;
  /**
   * The first matching line hidden by the preview, so the toggle can point at it. `term` is the whole
   * identifier there, spelled as in the code: `CliRunn` points at `CliRunner`.
   */
  hiddenMatch: { number: number | null; index: number; term: string } | null;
}

const TOKEN = /[A-Za-z_][A-Za-z0-9_]*/g;

/** camelCase, PascalCase with an inner capital, snake_case, ALLCAPS+word, or a digit. */
function looksLikeIdentifier(token: string): boolean {
  return /_|\d/.test(token) || /[a-z][A-Z]/.test(token) || /^[A-Z]{2,}[a-z]/.test(token);
}

/**
 * The query words worth flagging in code: identifiers (`HTTPAdapter`, `clear_queue`), or the
 * whole query when it is a single word (`middleware`). Prose words ("show", "while") are left
 * out: they appear on many lines and would flag noise, not the reason the result matched.
 */
export function identifierTerms(query: string): string[] {
  const tokens = query.match(TOKEN) ?? [];
  const terms = tokens.length === 1 ? tokens : tokens.filter(looksLikeIdentifier);
  return [...new Set(terms.filter((t) => t.length >= 3).map((t) => t.toLowerCase()))];
}

export function buildSnippet(
  content: string,
  startLine: number,
  endLine: number,
  query: string,
  previewLines: number = PREVIEW_LINES,
): Snippet {
  let raw = content.split(/\r?\n/);
  // Trust the numbering only when the content has exactly one line per line of the range.
  // (Markdown chunks indexed before the chunker fix collapsed blank lines, so theirs may not.)
  const numbered = raw.length === endLine - startLine + 1;
  if (!numbered) {
    raw = content.replace(/\s+$/, "").split(/\r?\n/);
  } else {
    // Drop trailing blank lines from the display; the numbers of the others are unaffected.
    while (raw.length > 1 && raw[raw.length - 1].trim() === "") raw.pop();
  }

  const terms = identifierTerms(query);
  const lines: CodeLine[] = raw.map((text, i) => {
    const lower = text.toLowerCase();
    return {
      number: numbered ? startLine + i : null,
      text,
      match: terms.some((t) => lower.includes(t)),
    };
  });

  const truncated = lines.length > previewLines;
  let hiddenMatch: Snippet["hiddenMatch"] = null;
  if (truncated && !lines.slice(0, previewLines).some((l) => l.match)) {
    const index = lines.findIndex((l) => l.match);
    if (index >= 0) {
      const { text, number } = lines[index];
      const words = text.match(TOKEN) ?? [];
      const term = words.find((w) => terms.some((t) => w.toLowerCase().includes(t))) ?? "";
      hiddenMatch = { number, index, term };
    }
  }
  return { lines, truncated, hiddenMatch };
}
