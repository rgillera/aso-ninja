"use client";

import { useEffect, useMemo, useState } from "react";
import { ChartBarIcon, ChevronDownIcon, ChevronUpIcon, ExclamationTriangleIcon, ListBulletIcon, MagnifyingGlassIcon, XMarkIcon } from "@heroicons/react/24/outline";
import {
  ResponsiveContainer, AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip,
} from "recharts";
import { AppHeader } from "@/features/aso/AppHeader";
import { useActiveApp, useActiveAppResolving, ActiveAppLoading } from "@/features/dashboard/ActiveAppContext";
import { usePlanSlug } from "@/features/dashboard/PlanContext";
import { CardHeader } from "@/features/dashboard/CardHeader";
import { usePersistedOpen } from "@/features/dashboard/usePersistedOpen";
import { VolumeHistoryPanel } from "@/features/aso/keywords/performance/VolumeHistoryPanel";
import { RankHistoryPanel } from "@/features/aso/keywords/performance/RankHistoryPanel";
import { FeatureLocked } from "@/features/subscription/FeatureLocked";
import { isPlanAtLeast } from "@/features/subscription/planTiers";
import { RankedTable } from "./RankedTable";
import { useWorkspaceId } from "@/features/dashboard/WorkspaceContext";
import { PlanLimitMessage } from "@/features/subscription/PlanLimitMessage";
import { useKeywordLists } from "@/features/aso/keywords/lists/useKeywordLists";
import type { KeywordList } from "@/features/aso/keywords/lists/types";
import { normalizeTerm } from "@/libs/keyword-term";
import {
  DEFAULT_FILTERS, wordCount,
  type RankedKeyword, type RankedHistoryPoint, type Filters,
} from "./types";
import type { RankedKeywordsResult } from "@/app/api/keywords/ranked/route";

function formatDate(iso: string): string {
  const d = new Date(iso + "T00:00:00");
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

function NoAppSelected() {
  const resolving = useActiveAppResolving();
  if (resolving) return <ActiveAppLoading />;
  return (
    <div className="h-full flex items-center justify-center bg-[#0e0e10] light:bg-[#f7f7f8]">
      <div className="text-center">
        <MagnifyingGlassIcon className="size-10 text-gray-700 light:text-gray-300 mx-auto mb-4" />
        <p className="text-sm font-medium text-gray-400 light:text-gray-600">No apps yet</p>
        <p className="mt-1 text-sm text-gray-600 light:text-gray-400">Use the search bar above to find an app.</p>
      </div>
    </div>
  );
}

function RankedChart({ history, loading }: { history: RankedHistoryPoint[]; loading: boolean }) {
  if (loading) {
    return (
      <div className="flex h-56 items-center justify-center text-xs text-gray-500">
        Loading history…
      </div>
    );
  }
  if (history.length === 0) {
    return (
      <div className="flex h-56 flex-col items-center justify-center text-center px-6">
        <ChartBarIcon className="size-8 text-gray-700 light:text-gray-300 mb-3" />
        <p className="text-sm font-medium text-gray-400 light:text-gray-600">No ranking history yet</p>
        <p className="mt-1 text-xs text-gray-600 light:text-gray-400 max-w-xs">
          Run Live Search on a keyword to start capturing which positions your app holds over time.
        </p>
      </div>
    );
  }
  return (
    <div className="px-2 pt-4">
      <ResponsiveContainer width="100%" height={220}>
        <AreaChart data={history} margin={{ top: 8, right: 24, left: 0, bottom: 8 }}>
          <defs>
            <linearGradient id="rk-grad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#6366f1" stopOpacity={0.25} />
              <stop offset="95%" stopColor="#6366f1" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="#ffffff10" vertical={false} />
          <XAxis
            dataKey="date"
            tickFormatter={formatDate}
            tick={{ fill: "#6b7280", fontSize: 11 }}
            axisLine={{ stroke: "#ffffff1a" }}
            tickLine={false}
          />
          <YAxis
            tick={{ fill: "#6b7280", fontSize: 11 }}
            axisLine={false}
            tickLine={false}
            width={48}
          />
          <Tooltip
            labelFormatter={(d) => formatDate(String(d))}
            formatter={(v) => [v, "Ranked keywords"]}
            contentStyle={{ background: "#141417", border: "1px solid #ffffff1a", borderRadius: 8, fontSize: 12 }}
            labelStyle={{ color: "#9ca3af" }}
          />
          <Area
            type="monotone"
            dataKey="count"
            name="Ranked keywords"
            stroke="#6366f1"
            strokeWidth={2}
            fill="url(#rk-grad)"
            dot={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export default function RankedKeywordsPage() {
  const activeApp = useActiveApp();
  const planSlug = usePlanSlug();
  const isLocked = !isPlanAtLeast(planSlug, "pro_plus");
  const translateLocked = !isPlanAtLeast(planSlug, "free");
  const [keywords, setKeywords] = useState<RankedKeyword[]>([]);
  const [history, setHistory] = useState<RankedHistoryPoint[]>([]);
  const [loading, setLoading] = useState(false);
  // People who live in the table can close the chart once and keep it closed.
  const [chartOpen, toggleChart] = usePersistedOpen("ranked:history-chart-open");
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [volumeHistoryTerm, setVolumeHistoryTerm] = useState<string | null>(null);
  const [rankHistoryTerm, setRankHistoryTerm] = useState<string | null>(null);
  const [translateToggle, setTranslateToggle] = useState(false);
  const workspaceId = useWorkspaceId();
  const [saveError, setSaveError] = useState<string | null>(null);

  // Keyword lists, shared with Keyword Research and Performance. This page is
  // Pro+, so lists (Pro and up) are always available here.
  const keywordLists = useKeywordLists(activeApp, workspaceId, setSaveError, !isLocked);

  // Ranked keywords aren't all tracked, and lists only hold tracked ones:
  // track them first (no-op for ones already tracked; metrics fill in on the
  // next Keyword Research load).
  async function trackFirst(terms: string[]): Promise<boolean> {
    if (!workspaceId || !activeApp || !terms.length) return false;
    const res = await fetch("/api/keywords/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        terms,
        workspaceId,
        appId: activeApp.id,
        bundleId: activeApp.bundle_id,
        storeId: activeApp.store_id,
        appName: activeApp.name,
        iconUrl: activeApp.icon_url ?? undefined,
        store: activeApp.store,
        country: activeApp.country,
      }),
    }).catch(() => null);
    if (!res || !res.ok) {
      const body: { error?: string } = res ? await res.json().catch(() => ({})) : {};
      setSaveError(body.error ?? "Couldn't track these keywords.");
      return false;
    }
    return true;
  }

  useEffect(() => {
    const storeId = activeApp?.store_id;
    if (!storeId || isLocked) return;
    let cancelled = false;
    setLoading(true);
    const params = new URLSearchParams({
      storeId,
      store: activeApp.store ?? "ios",
      country: activeApp.country ?? "us",
    });
    fetch(`/api/keywords/ranked?${params}`)
      .then((r) => r.json())
      .then((data: RankedKeywordsResult) => {
        if (cancelled) return;
        setKeywords(data.keywords ?? []);
        setHistory(data.history ?? []);
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; setLoading(false); };
  }, [activeApp?.store_id, activeApp?.store, activeApp?.country, isLocked]);

  // The open list narrows the table and the Ranked Over Time chart.
  const activeList = keywordLists.activeList;

  // The chart's history for the open list, fetched per list + its terms.
  // Tagged with that key so a stale response never shows under another list.
  const listHistoryKey = activeList && activeApp?.store_id
    ? `${activeApp.store_id}|${activeApp.store}|${activeApp.country}|${[...activeList.terms].sort().join(",")}`
    : null;
  const [listHistory, setListHistory] = useState<{ key: string; history: RankedHistoryPoint[] } | null>(null);
  useEffect(() => {
    if (!listHistoryKey || !activeList || !activeApp?.store_id) return;
    let cancelled = false;
    fetch("/api/keywords/ranked", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        storeId: activeApp.store_id,
        store: activeApp.store ?? "ios",
        country: activeApp.country ?? "us",
        terms: activeList.terms,
      }),
    })
      .then((r) => (r.ok ? r.json() : { history: [] }))
      .then((data: { history?: RankedHistoryPoint[] }) => {
        if (!cancelled) setListHistory({ key: listHistoryKey, history: data.history ?? [] });
      })
      .catch(() => { if (!cancelled) setListHistory({ key: listHistoryKey, history: [] }); });
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listHistoryKey]);
  const chartHistory = listHistoryKey
    ? (listHistory?.key === listHistoryKey ? listHistory.history : [])
    : history;
  const chartLoading = listHistoryKey ? listHistory?.key !== listHistoryKey : loading;
  const listKeywords = useMemo(() => {
    if (!activeList) return keywords;
    const terms = new Set(activeList.terms);
    return keywords.filter((k) => terms.has(normalizeTerm(k.term)));
  }, [keywords, activeList]);
  const rankedNormalized = new Set(keywords.map((k) => normalizeTerm(k.term)));
  // Here a list's count is how many of its keywords rank.
  const countInList = (list: KeywordList) => list.terms.filter((t) => rankedNormalized.has(t)).length;

  const filtered = useMemo(() => {
    if (!activeApp) return [];
    const q = filters.query.trim().toLowerCase();
    return listKeywords.filter((k) => {
      if (q && !k.term.toLowerCase().includes(q)) return false;
      const vol = k.volume ?? 0;
      if (vol < filters.volumeMin || vol > filters.volumeMax) return false;
      if (k.rank < filters.rankMin || k.rank > filters.rankMax) return false;
      if (filters.wordCount !== "all" && wordCount(k.term) !== filters.wordCount) return false;
      return true;
    });
  }, [listKeywords, filters, activeApp]);

  if (isLocked) {
    return (
      <div className="h-full flex flex-col overflow-hidden bg-[#0e0e10] light:bg-[#f7f7f8]">
        <AppHeader app={activeApp ?? null} title="All Ranked Keywords" />
        <FeatureLocked
          minPlan="pro_plus"
          icon={ListBulletIcon}
          title="All Ranked Keywords is a Pro+ feature"
          description="Upgrade to Pro+ or above to see every keyword your app ranks for over time."
          benefits={[
            "See every keyword your app currently ranks for, not just the ones you track",
            "Watch your ranked-keyword count grow over time on one chart",
          ]}
        />
      </div>
    );
  }

  if (!activeApp) return <NoAppSelected />;

  return (
    <div className="h-full flex flex-col overflow-hidden bg-[#0e0e10] light:bg-[#f7f7f8]">
      <AppHeader app={activeApp} title="All Ranked Keywords" />

      {saveError && (
        <div className="flex items-center gap-2 px-4 py-2.5 bg-red-500/10 border-b border-red-500/20 text-red-400 light:text-red-600 text-xs">
          <ExclamationTriangleIcon className="size-4 shrink-0" />
          <span className="flex-1"><PlanLimitMessage message={saveError} /></span>
          <button onClick={() => setSaveError(null)} className="shrink-0 hover:text-red-300">
            <XMarkIcon className="size-4" />
          </button>
        </div>
      )}

      <div className="flex-1 overflow-y-auto">
        <div className="mx-6 mt-4 mb-4 rounded-xl bg-[#141417] light:bg-white overflow-hidden ring-1 ring-white/[0.06] light:ring-gray-950/[0.07] light:shadow-sm">
          <CardHeader title="Ranked Over Time" subtitle={activeList ? activeList.name : undefined} divider={chartOpen}>
            <button
              onClick={toggleChart}
              title={chartOpen ? "Collapse chart" : "Expand chart"}
              className="p-1 rounded text-gray-500 hover:text-white light:hover:text-gray-900 transition-colors"
            >
              {chartOpen ? <ChevronUpIcon className="size-4" /> : <ChevronDownIcon className="size-4" />}
            </button>
          </CardHeader>
          {chartOpen && <RankedChart history={chartHistory} loading={chartLoading} />}
        </div>

        {loading || keywords.length === 0 ? (
          <div className="mx-6 mb-6 rounded-xl bg-[#141417] light:bg-white overflow-hidden ring-1 ring-white/[0.06] light:ring-gray-950/[0.07] light:shadow-sm">
            <CardHeader title="Ranked Keywords" />
            {loading ? (
              <div className="flex items-center justify-center py-16 text-xs text-gray-500">
                Loading ranked keywords…
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center py-16 text-center px-6">
                <ChartBarIcon className="size-8 text-gray-700 light:text-gray-300 mb-3" />
                <p className="text-sm font-medium text-gray-400 light:text-gray-600">No ranked keywords found</p>
                <p className="mt-1 text-xs text-gray-600 light:text-gray-400 max-w-xs">
                  Use Live Search on tracked keywords to record which positions your app holds.
                </p>
              </div>
            )}
          </div>
        ) : (
          <RankedTable
            keywords={listKeywords}
            filtered={filtered}
            filters={filters}
            onFiltersChange={(patch) => setFilters((prev) => ({ ...prev, ...patch }))}
            onViewVolumeHistory={setVolumeHistoryTerm}
            onViewRankHistory={setRankHistoryTerm}
            translateToggle={translateToggle && !translateLocked}
            translateLocked={translateLocked}
            onTranslateToggle={() => !translateLocked && setTranslateToggle((v) => !v)}
            keywordLists={{ state: keywordLists, totalCount: keywords.length, countFor: countInList, trackFirst }}
          />
        )}
      </div>

      {volumeHistoryTerm && (
        <VolumeHistoryPanel
          term={volumeHistoryTerm}
          store={activeApp.store ?? "ios"}
          country={activeApp.country ?? "us"}
          onClose={() => setVolumeHistoryTerm(null)}
        />
      )}

      {rankHistoryTerm && activeApp.store_id && (
        <RankHistoryPanel
          term={rankHistoryTerm}
          storeId={activeApp.store_id}
          store={activeApp.store ?? "ios"}
          country={activeApp.country ?? "us"}
          onClose={() => setRankHistoryTerm(null)}
        />
      )}
    </div>
  );
}
