import { HoverTooltip } from "@/features/aso/keywords/ColumnTooltip";
import { BEATABLE_RANGE, beatableAbove, type KeywordSignals } from "@/libs/keyword-signals";

// Beatable spots cell (Keyword Research table) and the new-entrants line
// (also in the Inspector). See libs/keyword-signals.ts for how they are computed.

export function newEntrantsLine(n: number | null | undefined): string | null {
  if (!n) return null;
  return n === 1
    ? "1 app entered the top 10 in the last 30 days, so rankings here are still moving."
    : `${n} apps entered the top 10 in the last 30 days, so rankings here are still moving.`;
}

function beatableHint(s: KeywordSignals, rank: number | null | undefined): string {
  const above = !!rank && rank <= BEATABLE_RANGE;
  const scope = above ? `above your #${rank}` : `in the top ${s.beatableChecked || BEATABLE_RANGE}`;
  const lines = s.beatableApps.length
    ? [`Beatable spots ${scope}:`, ...s.beatableApps.map((a) => `#${a.position} ${a.name}: ${a.reasons.join(", ")}`)]
    : [`Every app ${scope} is well established (5K+ ratings, 3.5+ stars, updated this year).`];
  const churn = newEntrantsLine(s.newEntrants);
  if (churn) lines.push("", churn);
  lines.push("", "Open the keyword in the Inspector for the full breakdown.");
  return lines.join("\n");
}

// rank: the tracking app's rank for this keyword, so only spots above it
// count (beatableAbove).
export function BeatableCell({ signals, rank }: { signals: KeywordSignals | null | undefined; rank?: number | null }) {
  if (!signals || signals.beatableChecked === 0) {
    return (
      <HoverTooltip text="Filled in at this keyword's next check.">
        <span className="text-sm text-gray-600 light:text-gray-400 cursor-help">–</span>
      </HoverTooltip>
    );
  }
  if (rank === 1) {
    return (
      <HoverTooltip text="Your app already holds #1 for this keyword, so there's no spot above you to take.">
        <span className="inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold bg-emerald-500/15 text-emerald-400 light:text-emerald-700 cursor-help">#1</span>
      </HoverTooltip>
    );
  }
  const s = beatableAbove(signals, rank);
  const n = s.beatableCount;
  const tone = n >= 3 ? "bg-emerald-500/15 text-emerald-400 light:text-emerald-700"
    : n >= 1 ? "bg-yellow-500/15 text-yellow-400"
    : "bg-gray-500/10 text-gray-500";
  return (
    <HoverTooltip wide text={beatableHint(s, rank)}>
      <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums cursor-help ${tone}`}>
        {n}/{s.beatableChecked}
      </span>
    </HoverTooltip>
  );
}
