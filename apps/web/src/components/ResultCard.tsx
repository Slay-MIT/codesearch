import { GITHUB_LINK_NOTE, formatStars, githubUrl, timeAgo } from "../lib/format";
import type { SearchResult } from "../lib/search";
import { CodePreview } from "./CodePreview";
import { ScoreBadges } from "./ScoreBadges";

export function ResultCard({ result, now, query }: { result: SearchResult; now: Date; query: string }) {
  const { repo, path, startLine, endLine, language, stars, pushedAt, score, breakdown } = result;

  return (
    <article className="min-w-0 rounded-xl border border-zinc-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-950">
      <header className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">{repo}</p>
          <a
            href={githubUrl(repo, path, startLine, endLine)}
            target="_blank"
            rel="noopener noreferrer"
            title={GITHUB_LINK_NOTE}
            className="break-all font-mono text-sm font-medium text-indigo-700 hover:underline dark:text-indigo-300"
          >
            {path}
            <span className="font-normal text-zinc-500 dark:text-zinc-400">
              :{startLine}
              {endLine > startLine ? `-${endLine}` : ""}
            </span>
            <span className="sr-only"> (opens GitHub in a new tab)</span>
          </a>
        </div>
        <span
          className="shrink-0 rounded-md bg-zinc-100 px-2 py-0.5 text-xs font-medium tabular-nums text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
          title="Final fused score (0 to 1)"
        >
          {score.toFixed(3)}
        </span>
      </header>

      <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-zinc-500 dark:text-zinc-400">
        {language && <span className="font-mono">.{language}</span>}
        <span>
          <span aria-hidden>★ </span>
          <span className="sr-only">stars: </span>
          {formatStars(stars)}
        </span>
        <span>pushed {timeAgo(pushedAt, now)}</span>
        <span>matched by {breakdown.matchedBy.map((m) => (m === "lexical" ? "keyword" : "meaning")).join(" + ")}</span>
      </p>

      <CodePreview content={result.content} startLine={startLine} endLine={endLine} query={query} />

      <div className="mt-3">
        <ScoreBadges breakdown={breakdown} score={score} />
      </div>
    </article>
  );
}
