/** 1234 -> "1.2k", 54877 -> "54.9k", 999 -> "999". */
export function formatStars(n: number): string {
  if (n < 1000) return String(n);
  return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;
}

const UNITS: Array<[string, number]> = [
  ["year", 365 * 24 * 3600],
  ["month", 30 * 24 * 3600],
  ["day", 24 * 3600],
  ["hour", 3600],
  ["minute", 60],
];

/**
 * "3 days ago" from an ISO timestamp. `now` is a parameter so tests are
 * deterministic. null (the worker didn't know the push time) -> "unknown".
 */
export function timeAgo(iso: string | null, now: Date): string {
  if (!iso) return "unknown";
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return "unknown";
  const seconds = Math.max(0, Math.floor((now.getTime() - then) / 1000));
  for (const [unit, size] of UNITS) {
    if (seconds >= size) {
      const n = Math.floor(seconds / size);
      return `${n} ${unit}${n === 1 ? "" : "s"} ago`;
    }
  }
  return "just now";
}

/**
 * Deep link to the chunk on GitHub. `HEAD` resolves to the default branch, so
 * line numbers can drift if the file changed since it was indexed.
 */
export function githubUrl(repo: string, path: string, startLine: number, endLine: number): string {
  const enc = (s: string) => s.split("/").map(encodeURIComponent).join("/");
  const lines = endLine > startLine ? `L${startLine}-L${endLine}` : `L${startLine}`;
  return `https://github.com/${enc(repo)}/blob/HEAD/${enc(path)}#${lines}`;
}

/** First `maxLines` lines of a chunk, and whether anything was cut. */
export function snippet(content: string, maxLines: number): { text: string; truncated: boolean } {
  const lines = content.replace(/\s+$/, "").split("\n");
  if (lines.length <= maxLines) return { text: lines.join("\n"), truncated: false };
  return { text: lines.slice(0, maxLines).join("\n"), truncated: true };
}
