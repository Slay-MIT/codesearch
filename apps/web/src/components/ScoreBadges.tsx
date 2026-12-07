import { signalBadges } from "../lib/badges";
import type { Signal, ScoreBreakdown } from "../lib/search";

const BAR: Record<Signal, string> = {
  lexical: "bg-indigo-500",
  semantic: "bg-emerald-500",
  popularity: "bg-amber-500",
  recency: "bg-sky-500",
};

/**
 * "Why did this rank here": one bar per signal, sized by its share of the final
 * score, biggest first. The bar is decoration; the label and percentage carry the
 * meaning for screen readers, and the tooltip shows the raw numbers.
 */
export function ScoreBadges({ breakdown, score }: { breakdown: ScoreBreakdown; score: number }) {
  return (
    <ul aria-label="Why this result ranked here" className="grid grid-cols-2 gap-x-6 gap-y-1.5 sm:grid-cols-4">
      {signalBadges(breakdown, score).map((b) => (
        <li key={b.signal} title={b.tip} className="text-xs">
          <div className="flex justify-between text-zinc-600 dark:text-zinc-400">
            <span>{b.label}</span>
            <span className="tabular-nums">{Math.round(b.share * 100)}%</span>
          </div>
          <div aria-hidden className="mt-0.5 h-1.5 rounded-full bg-zinc-200 dark:bg-zinc-800">
            <div className={`h-full rounded-full ${BAR[b.signal]}`} style={{ width: `${b.share * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}
