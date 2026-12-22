"use client";

import { useId, useRef, useState } from "react";
import { PREVIEW_LINES, buildSnippet } from "../lib/snippet";

/**
 * The code of one result: a short preview, expandable in place to the whole chunk. A client
 * component only for the toggle; it fetches nothing, so the query, filters and URL are untouched.
 * React escapes the text: indexed code is untrusted input and must never become markup.
 */
export function CodePreview({
  content,
  startLine,
  endLine,
  query,
}: {
  content: string;
  startLine: number;
  endLine: number;
  query: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const { lines, truncated, hiddenMatch } = buildSnippet(content, startLine, endLine, query);
  const shown = expanded || !truncated ? lines : lines.slice(0, PREVIEW_LINES);
  const numbered = lines[0]?.number != null;

  function toggle() {
    setExpanded(!expanded);
    // Collapsing a long block can leave the reader far below this card: bring the toggle back.
    if (expanded) requestAnimationFrame(() => button.current?.scrollIntoView({ block: "nearest" }));
  }

  let label = expanded ? "Show fewer lines" : `Show all ${lines.length} lines`;
  if (!expanded && hiddenMatch) {
    label += ` (${hiddenMatch.term} on ${hiddenMatch.number != null ? `line ${hiddenMatch.number}` : "a later line"})`;
  }

  return (
    <div className="mt-3">
      <pre
        id={id}
        tabIndex={0}
        aria-label={`Code, ${numbered ? `lines ${startLine} to ${endLine}` : `${lines.length} lines`}`}
        className={`overflow-auto rounded-lg border border-zinc-200 bg-zinc-50 py-2 text-[0.8rem] leading-relaxed focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/50 dark:border-zinc-800 dark:bg-zinc-900 ${expanded ? "max-h-[36rem]" : ""}`}
      >
        <code className="grid min-w-max grid-cols-[auto_1fr]">
          {shown.map((line, i) => (
            <span key={i} className={`contents ${line.match ? "[&>*]:bg-amber-100 dark:[&>*]:bg-amber-400/15" : ""}`}>
              <span aria-hidden className="select-none pl-3 pr-3 text-right tabular-nums text-zinc-400 dark:text-zinc-600">
                {line.number ?? ""}
              </span>
              <span className="whitespace-pre pr-4">{line.text || " "}</span>
            </span>
          ))}
        </code>
      </pre>
      {truncated && (
        <button
          ref={button}
          type="button"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={toggle}
          className="mt-1.5 rounded px-1 py-0.5 text-xs font-medium text-indigo-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/50 dark:text-indigo-300"
        >
          {label}
        </button>
      )}
    </div>
  );
}
