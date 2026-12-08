"use client";

import { useEffect, useState } from "react";
import { ArrowTrendingDownIcon, ArrowTrendingUpIcon, MinusIcon } from "@heroicons/react/24/outline";
import type { RankChangeResult, RankChangeSignal } from "@/app/api/keywords/rank-change/route";

const TONE: Record<RankChangeSignal["tone"], { icon: typeof MinusIcon; className: string }> = {
  up: { icon: ArrowTrendingUpIcon, className: "text-emerald-400 light:text-emerald-600" },
  down: { icon: ArrowTrendingDownIcon, className: "text-red-400 light:text-red-500" },
  neutral: { icon: MinusIcon, className: "text-gray-500" },
};

// Answers by "appId|term", so the pane remounting (switching tabs, stepping
// back to a keyword) shows the answer at once instead of refetching it.
// Kept a few minutes: rank checks land at most daily.
const CACHE_MS = 5 * 60 * 1000;
const cache = new Map<string, { at: number; result: RankChangeResult }>();

function cached(key: string): RankChangeResult | null {
  const hit = cache.get(key);
  return hit && Date.now() - hit.at < CACHE_MS ? hit.result : null;
}

// "What changed" for one keyword: its biggest rank move in the last 30
// days and what happened around it (metadata changes, who passed whom,
// store-wide moves), all from stored data. See libs/keyword-rank-change.ts.
// Keyed by term by its parent, so each keyword fetches its own.
//
// Renders nothing until the answer is in: a loading placeholder that then
// vanishes (no history yet, or an error) read as a flicker.
export function RankChangeSection({ appId, term }: { appId: string; term: string }) {
  const key = `${appId}|${term.toLowerCase()}`;
  const [result, setResult] = useState<RankChangeResult | null>(() => cached(key));

  useEffect(() => {
    if (cached(key)) return;
    let cancelled = false;
    fetch(`/api/keywords/rank-change?${new URLSearchParams({ appId, term })}`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((data: RankChangeResult) => {
        cache.set(key, { at: Date.now(), result: data });
        if (!cancelled) setResult(data);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [key, appId, term]);

  if (!result || result.status === "no_history") return null;

  return (
    <section className="rounded-2xl bg-[#141417] light:bg-white ring-1 ring-white/[0.06] light:ring-gray-950/[0.07] light:shadow-sm p-4">
      <h3 className="text-xs font-medium text-gray-500">What changed</h3>

      {result.status === "steady" && (
        <p className="mt-1 text-sm text-gray-300 light:text-gray-700">
          Steady{result.rank != null ? ` at #${result.rank}` : ""} over the last {result.days} days. No move worth explaining.
        </p>
      )}

      {result.status === "changed" && (
        <>
          <p className={`mt-1 flex items-center gap-1.5 text-sm font-medium ${result.direction === "drop" ? "text-red-400 light:text-red-600" : "text-emerald-400 light:text-emerald-600"}`}>
            {result.direction === "drop"
              ? <ArrowTrendingDownIcon className="size-4 shrink-0" />
              : <ArrowTrendingUpIcon className="size-4 shrink-0" />}
            {result.headline}
          </p>
          <p className="mt-1 text-xs text-gray-400 light:text-gray-600">{result.summary}</p>
          {result.signals.length > 0 && (
            <ul className="mt-3 space-y-1.5">
              {result.signals.map((s, i) => {
                const { icon: Icon, className } = TONE[s.tone];
                return (
                  <li key={i} className="flex items-start gap-2 text-xs text-gray-300 light:text-gray-700">
                    <Icon className={`mt-px size-3.5 shrink-0 ${className}`} />
                    <span>{s.label}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
