import { formatStars, githubUrl, snippet, timeAgo } from "../lib/format";
import type { SearchResult } from "../lib/search";
import { ScoreBadges } from "./ScoreBadges";

const SNIPPET_LINES = 14;

export function ResultCard({ result, now }: { result: SearchResult; now: Date }) {
  const { repo, path, startLine, endLine, language, stars, pushedAt, score, breakdown } = result;
  const code = snippet(result.content, SNIPPET_LINES);

  return (
    <article className="rounded-xl border border-zinc-200 p-4 shadow-sm dark:border-zinc-800">
      <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <a
          href={githubUrl(repo, path, startLine, endLine)}
          target="_blank"
          rel="noopener noreferrer"
          className="min-w-0 break-all font-mono text-sm font-medium text-indigo-700 hover:underline dark:text-indigo-300"
        >
          {repo}
          <span className="font-normal text-zinc-500 dark:text-zinc-400">
            {" / "}
            {path}:{startLine}-{endLine}
          </span>
        </a>
        <span className="text-sm tabular-nums text-zinc-500 dark:text-zinc-400" title="Final fused score">
          score {score.toFixed(3)}
        </span>
      </header>

      <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-zinc-500 dark:text-zinc-400">
        {language && <span>{language}</span>}
        <span>★ {formatStars(stars)}</span>
        <span>pushed {timeAgo(pushedAt, now)}</span>
        <span>matched by {breakdown.matchedBy.join(" + ")}</span>
      </p>

      {/* React escapes the text: indexed code is untrusted input and must never become markup. */}
      <pre className="mt-3 max-h-80 overflow-auto rounded-lg bg-zinc-50 p-3 text-xs leading-relaxed dark:bg-zinc-900">
        <code>{code.text}</code>
      </pre>
      {code.truncated && (
        <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
          showing the first {SNIPPET_LINES} lines; open it on GitHub for the rest
        </p>
      )}

      <div className="mt-3">
        <ScoreBadges breakdown={breakdown} score={score} />
      </div>
    </article>
  );
}
