"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  PlusIcon,
  XMarkIcon,
  StarIcon,
  MagnifyingGlassIcon,
  ArrowPathIcon,
  ArrowTrendingUpIcon,
  ArrowTrendingDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronDoubleLeftIcon,
  ChevronDoubleRightIcon,
  ChevronUpIcon,
  ChevronDownIcon,
  ArrowsUpDownIcon,
  InformationCircleIcon,
  LockClosedIcon,
  DocumentMagnifyingGlassIcon,
} from "@heroicons/react/24/outline";
import { VolumeBar, TranslateToggle, downloadsAsOfTitle } from "@/features/aso/keywords/research/ui";
import { effectiveRank, effectiveRankDate, formatRank, formatSnapshotDate, rankGrowth, unrankedLabel, volumeGrowth } from "./types";
import type { Filters, PerformanceKeyword, TermSnapshot, RankValue } from "./types";
import type { ActiveApp } from "@/features/dashboard/ActiveAppContext";
import type { CompetitorApp } from "@/features/aso/keywords/research/ManageCompetitorsModal";
import type { DownloadsConnection } from "@/features/aso/keywords/research/types";
import { usePlanSlug } from "@/features/dashboard/PlanContext";
import { isPlanAtLeast } from "@/features/subscription/planTiers";
import { CardHeader } from "@/features/dashboard/CardHeader";
import { HoverTooltip } from "@/features/aso/keywords/ColumnTooltip";
import { ProLockedHint } from "@/features/aso/keywords/ProLockedHint";
import { estimateDailySearches, formatEstimate } from "@/libs/keyword-impressions";
import { PerformanceFilters } from "./PerformanceFilters";
import { SelectionActionBar } from "@/features/aso/keywords/SelectionActionBar";
import { downloadCsv } from "@/features/aso/keywords/csvExport";
import { KeywordListSelector, ListDialog, defaultListName } from "@/features/aso/keywords/research/KeywordListSelector";
import type { KeywordListsState } from "@/features/aso/keywords/lists/useKeywordLists";
import type { KeywordList } from "@/features/aso/keywords/lists/types";
import type { MonthCoverage } from "@/app/api/keywords/month-coverage/route";

type Props = {
  keywords: PerformanceKeyword[];
  filtered: PerformanceKeyword[];
  appName: string;
  appIcon: string;
  activeApp: ActiveApp;
  competitors: CompetitorApp[];
  filters: Filters;
  onFiltersChange: (patch: Partial<Filters>) => void;
  snapshots: Record<string, TermSnapshot>;
  snapshotsLoading: boolean;
  adding?: boolean;
  onAddKeywords: (terms: string[]) => void;
  onToggleStar: (term: string) => void;
  onStarSelected: (terms: string[]) => void;
  onRemoveKeyword: (term: string) => void;
  onRemoveSelected: (terms: string[]) => void;
  /** Opens a keyword in the docked side pane. `viaDetails`: from the row's Details button, which always opens its Inspector tab (a row click keeps the pane's current tab). */
  onInspect: (term: string, viaDetails?: boolean) => void;
  // The keyword open in the side pane, to highlight its row.
  inspectedKeyword?: string | null;
  onViewVolumeHistory: (term: string) => void;
  onViewRankHistory: (term: string, storeId: string) => void;
  onViewDownloadsHistory: (term: string) => void;
  downloadsConnection?: DownloadsConnection;
  onRefetchRanks: () => void;
  refetchingRanks: boolean;
  stuckRankCount: number;
  translateToggle: boolean;
  translateLocked?: boolean;
  onTranslateToggle: () => void;
  onExportReport: () => void;
  exportingReport?: boolean;
  monthCoverage?: MonthCoverage | null;
  /** Keyword lists. `keywords` is already narrowed to the open list. */
  keywordLists?: { state: KeywordListsState; totalCount: number; countFor: (list: KeywordList) => number; locked: boolean };
};

const PAGE_SIZE = 25;

// Fixed-width columns (px), matching their Tailwind col widths below —
// used to compute how much room is left for the Keyword column to grow into.
const CHECKBOX_COL_W = 40; // w-10
const VOLUME_COL_W = 208; // w-52
const DOWNLOADS_COL_W = 144; // w-36
const RANK_GROUP_W = 288; // w-40 + w-32
const ACTIONS_COL_W = 120;
const KEYWORD_MIN_W = 320; // w-80

const DOWNLOADS_FORMATTER = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

type SortKey = "keyword" | "volume" | "rank" | "change" | `rank:${string}` | `change:${string}`;

function SortIcon({ active, dir }: { active: boolean; dir: "asc" | "desc" }) {
  if (!active) return <ArrowsUpDownIcon className="size-3 text-gray-700 light:text-gray-300" />;
  return dir === "asc"
    ? <ChevronUpIcon className="size-3 text-indigo-400 light:text-indigo-600" />
    : <ChevronDownIcon className="size-3 text-indigo-400 light:text-indigo-600" />;
}

// Shown on each app's Rank/Change group header while rank history reloads —
// on the columns that are actually changing, rather than loose in the
// toolbar where it read as the Add button being busy.
function RankHistorySpinner() {
  return (
    <span
      role="status"
      title="Updating rank history…"
      className="size-3 rounded-full border-2 border-gray-600 light:border-gray-300 border-t-indigo-400 light:border-t-indigo-500 animate-spin shrink-0"
    >
      <span className="sr-only">Updating rank history…</span>
    </span>
  );
}

// Unranked/unknown sort to the bottom regardless of direction — there's no
// meaningful position to compare them against a real rank.
function rankSortValue(v: RankValue | null | undefined): number {
  return typeof v === "number" ? v : Infinity;
}

function GrowthCell({ value }: { value: number | null }) {
  if (value === null) return <span className="text-xs text-gray-600 light:text-gray-400">-</span>;
  if (value === 0) return <span className="text-xs text-gray-500">0</span>;
  const up = value > 0;
  return (
    <span className={`text-xs font-medium ${up ? "text-emerald-400 light:text-emerald-700" : "text-red-400 light:text-red-600"}`}>
      {up ? "▲" : "▼"}{Math.abs(value)}
    </span>
  );
}

// Free plan: your own rank stays visible; rank movement and competitor ranks are Pro.
function LockedProCell({ title }: { title: string }) {
  return (
    <Link
      href="/dashboard/subscription"
      title={title}
      className="inline-flex items-center gap-1 shrink-0 rounded-full bg-violet-500/10 px-1.5 py-px text-[10px] font-semibold text-violet-400 light:text-violet-700 transition-opacity hover:opacity-75"
    >
      <LockClosedIcon className="size-2.5" />
      Pro
    </Link>
  );
}

function RankCell({ value, date, store, onClick }: { value: TermSnapshot["rankPrev"] | undefined; date?: string | null; store: string; onClick: () => void }) {
  const label = formatRank(value, store);
  const muted = typeof value !== "number";
  return (
    <button onClick={onClick} title="View rank history" className="flex flex-col items-start rounded px-1 -mx-1 py-0.5 hover:bg-white/[0.05] light:hover:bg-black/[0.04] transition-colors text-left">
      <span className={`inline-flex items-center gap-1 text-sm tabular-nums ${muted ? "text-gray-600 light:text-gray-400" : "text-gray-300 light:text-gray-700"}`}>
        {label}
        <ArrowTrendingUpIcon className="size-3 text-gray-600 light:text-gray-400 shrink-0" />
      </span>
      {date && <p className="text-[10px] text-gray-600 light:text-gray-400">{formatSnapshotDate(date)}</p>}
    </button>
  );
}

// Hover shows the 0-100 score as daily searches, same as the Volume cell in
// Keyword Research. Pro-only there too.
function VolumeCell({ value, growth, searchesLocked, onClick }: { value: number | null | undefined; growth: number | null; searchesLocked: boolean; onClick: () => void }) {
  if (value == null) return <span className="text-sm text-gray-600 light:text-gray-400">-</span>;
  const hint = searchesLocked
    ? <ProLockedHint label="Est. searches per day" footer="Click to view volume history" />
    : `Est. searches: ${formatEstimate(estimateDailySearches(value))}/day\nClick to view volume history`;
  return (
    <HoverTooltip text={hint}>
      <button onClick={onClick} aria-label="View volume history" className="flex items-center gap-2 rounded px-1 -mx-1 py-0.5 hover:bg-white/[0.05] light:hover:bg-black/[0.04] transition-colors">
        <VolumeBar value={value} hoverHint />
        {growth !== null && growth < 0
          ? <ArrowTrendingDownIcon className="size-3.5 text-red-400 light:text-red-600 shrink-0" />
          : <ArrowTrendingUpIcon className={`size-3.5 shrink-0 ${growth ? "text-indigo-400 light:text-indigo-600" : "text-gray-600 light:text-gray-400"}`} />
        }
      </button>
    </HoverTooltip>
  );
}

// Real total app downloads (from a connected App Store Connect / Play
// Console account) apportioned across tracked keywords — see
// libs/keyword-downloads-apportionment.ts. Not connected / still syncing
// read as plain muted text rather than a clickable value, since there's
// nothing to drill into yet.
function DownloadsCell({ value, connected, pending, locked, bundleHasCredential, syncError, asOf, onClick }: { value: number | null | undefined; connected: boolean; pending: boolean; locked: boolean; bundleHasCredential?: boolean; syncError?: string | null; asOf?: string | null; onClick: () => void }) {
  if (locked) {
    return (
      <span
        className="inline-flex items-center gap-1 shrink-0 rounded-full bg-violet-500/10 px-1.5 py-px text-[10px] font-semibold text-violet-400 light:text-violet-700"
        title="Est. Downloads requires the Pro plan"
      >
        <LockClosedIcon className="size-2.5" />
        Pro
      </span>
    );
  }
  if (!connected && syncError) {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-amber-500 light:text-amber-600">
        Sync error
        <InformationCircleIcon
          className="size-3.5 shrink-0"
          title={`${syncError} Use the settings (gear) icon next to the app name in the header above to reconnect.`}
        />
      </span>
    );
  }
  if (!connected) {
    return bundleHasCredential ? (
      <span className="inline-flex items-center gap-1 text-xs text-gray-600 light:text-gray-400">
        Follow to enable
        <InformationCircleIcon
          className="size-3.5 text-gray-600 light:text-gray-400 shrink-0"
          title="This app is already connected to App Store Connect / Play Console under another country. Just follow this app (button in the header above) to start seeing real download data — no credentials needed."
        />
      </span>
    ) : (
      <span className="inline-flex items-center gap-1 text-xs text-gray-600 light:text-gray-400">
        Not connected
        <InformationCircleIcon
          className="size-3.5 text-gray-600 light:text-gray-400 shrink-0"
          title="First follow this app, then use the settings (gear) icon next to the app name in the header above to connect it and see real download data."
        />
      </span>
    );
  }
  if (pending) return <span className="text-xs text-gray-600 light:text-gray-400">Syncing…</span>;
  if (value == null) return <span className="text-sm text-gray-600 light:text-gray-400">-</span>;
  return (
    <button onClick={onClick} className="flex items-center gap-1.5 rounded px-1 -mx-1 py-0.5 hover:bg-white/[0.05] light:hover:bg-black/[0.04] transition-colors" title={`${downloadsAsOfTitle(asOf)}. Click for history.`}>
      <span className="text-sm text-gray-300 light:text-gray-700">~{DOWNLOADS_FORMATTER.format(value)}</span>
      <ArrowTrendingUpIcon className="size-3.5 text-gray-600 light:text-gray-400 shrink-0" />
    </button>
  );
}

export function PerformanceTable({
  keywords, filtered, appName, appIcon, activeApp, competitors,
  filters, onFiltersChange, snapshots, snapshotsLoading, adding = false,
  onAddKeywords, onToggleStar, onStarSelected, onRemoveKeyword, onRemoveSelected,
  onInspect, inspectedKeyword = null, onViewVolumeHistory, onViewRankHistory, onViewDownloadsHistory, downloadsConnection,
  onRefetchRanks, refetchingRanks, stuckRankCount,
  translateToggle, translateLocked = false, onTranslateToggle,
  onExportReport, exportingReport = false, monthCoverage = null,
  keywordLists,
}: Props) {
  const planSlug = usePlanSlug();
  const downloadsLocked = !isPlanAtLeast(planSlug, "pro");
  const changeLocked = planSlug === "free";
  // Includes competitors added during a Pro trial, which stay listed after it ends.
  const competitorRankLocked = planSlug === "free";
  const [input, setInput] = useState("");
  const [page, setPage] = useState(1);
  const [sortKey, setSortKey] = useState<SortKey | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [newListFromSelection, setNewListFromSelection] = useState<string[] | null>(null);
  // Switching lists starts from the first page with nothing checked.
  const activeListId = keywordLists?.state.activeList?.id ?? null;
  const [shownListId, setShownListId] = useState(activeListId);
  if (shownListId !== activeListId) {
    setShownListId(activeListId);
    setSelected(new Set());
    setPage(1);
  }
  const [translations, setTranslations] = useState<Record<string, string>>({});
  const [translating, setTranslating] = useState(false);

  useEffect(() => {
    if (!translateToggle) return;
    const terms = [...new Set(keywords.map((k) => k.term))].filter((t) => !(t in translations));
    if (!terms.length) return;
    setTranslating(true);
    fetch("/api/keywords/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ terms }),
    })
      .then((r) => r.json())
      .then(({ translations: fresh }: { translations: Record<string, string> }) => {
        setTranslations((prev) => ({ ...prev, ...fresh }));
      })
      .catch(() => {})
      .finally(() => setTranslating(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [translateToggle, keywords]);

  function translationFor(term: string): string | undefined {
    if (!translateToggle) return undefined;
    const t = translations[term];
    return t && t.toLowerCase() !== term.toLowerCase() ? t : undefined;
  }

  function handleSort(key: SortKey) {
    if (sortKey === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setSortKey(key); setSortDir("desc"); }
  }

  const sortedFiltered = sortKey ? [...filtered].sort((a, b) => {
    const sa = snapshots[a.term], sb = snapshots[b.term];
    let cmp = 0;
    if (sortKey === "keyword") cmp = a.term.localeCompare(b.term);
    else if (sortKey === "volume") cmp = (sa?.volumeLatest ?? a.volume) - (sb?.volumeLatest ?? b.volume);
    else if (sortKey === "rank") cmp = rankSortValue(effectiveRank(sa?.rankLatest, a.rank)) - rankSortValue(effectiveRank(sb?.rankLatest, b.rank));
    else if (sortKey === "change") cmp = (rankGrowth(sa?.rankPrev, sa?.rankLatest) ?? -Infinity) - (rankGrowth(sb?.rankPrev, sb?.rankLatest) ?? -Infinity);
    else if (sortKey.startsWith("rank:")) {
      const storeId = sortKey.slice("rank:".length);
      const ca = sa?.competitors?.[storeId], cb = sb?.competitors?.[storeId];
      cmp = rankSortValue(ca?.rankLatest) - rankSortValue(cb?.rankLatest);
    } else if (sortKey.startsWith("change:")) {
      const storeId = sortKey.slice("change:".length);
      const ca = sa?.competitors?.[storeId], cb = sb?.competitors?.[storeId];
      cmp = (rankGrowth(ca?.rankPrev, ca?.rankLatest) ?? -Infinity) - (rankGrowth(cb?.rankPrev, cb?.rankLatest) ?? -Infinity);
    }
    return sortDir === "asc" ? cmp : -cmp;
  }) : filtered;

  const pageCount = Math.max(1, Math.ceil(sortedFiltered.length / PAGE_SIZE));
  const clampedPage = Math.min(page, pageCount);
  const pageRows = sortedFiltered.slice((clampedPage - 1) * PAGE_SIZE, clampedPage * PAGE_SIZE);

  function toggleSelect(term: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(term)) next.delete(term); else next.add(term);
      return next;
    });
  }

  const allSelected = filtered.length > 0 && filtered.every((k) => selected.has(k.term));
  const selectedTerms = useMemo(
    () => filtered.filter((k) => selected.has(k.term)).map((k) => k.term),
    [filtered, selected]
  );

  function handleCopySelected() {
    navigator.clipboard.writeText(selectedTerms.join(", ")).catch(() => {});
  }

  function handleExportSelected() {
    const rows = filtered.filter((k) => selected.has(k.term));
    const headers = ["Keyword", "Volume", "Rank", "Est. Daily Downloads"];
    const data = rows.map((k) => [k.term, k.volume, k.rank ?? unrankedLabel(activeApp.store), k.estimatedDownloads ?? "—"]);
    downloadCsv(`keywords-${Date.now()}.csv`, headers, data);
  }

  // The list selector's export: every row in the current view.
  function handleExportView() {
    const headers = ["Keyword", "Volume", "Rank", "Est. Daily Downloads"];
    const data = filtered.map((k) => [k.term, k.volume, k.rank ?? unrankedLabel(activeApp.store), k.estimatedDownloads ?? "-"]);
    const listName = keywordLists?.state.activeList?.name;
    const slug = listName ? listName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") : "";
    downloadCsv(`keywords${slug ? `-${slug}` : ""}-${Date.now()}.csv`, headers, data);
  }

  function handleRemoveSelectedClick() {
    onRemoveSelected(selectedTerms);
    setSelected(new Set());
  }

  // Keyword column grows to fill any leftover width (so there's no dead gap
  // when there are few competitors), but never shrinks below its min — once
  // the fixed columns no longer fit, the table overflows and scrolls instead.
  const scrollRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => setContainerWidth(entries[0].contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const otherColsWidth = CHECKBOX_COL_W + VOLUME_COL_W + DOWNLOADS_COL_W + RANK_GROUP_W * (1 + competitors.length) + ACTIONS_COL_W;
  const keywordWidth = Math.max(KEYWORD_MIN_W, containerWidth - otherColsWidth);

  function handleAdd() {
    const parts = input.split(",").map((s) => s.trim()).filter(Boolean);
    if (!parts.length) return;
    onAddKeywords(parts);
    setInput("");
  }

  const ranked = keywords.filter((k) => k.rank !== null);
  const avgRank = ranked.length ? Math.round(ranked.reduce((s, k) => s + (k.rank ?? 0), 0) / ranked.length) : null;

  const summary = useMemo(() => {
    const volLatests = filtered.map((k) => snapshots[k.term]?.volumeLatest ?? k.volume).filter((v): v is number => v != null);
    const rankLatests = filtered.map((k) => snapshots[k.term]?.rankLatest).filter((v): v is number => typeof v === "number");
    const downloadValues = filtered.map((k) => k.estimatedDownloads).filter((v): v is number => v != null);
    const avg = (arr: number[]) => arr.length ? Math.round(arr.reduce((s, v) => s + v, 0) / arr.length) : null;
    return {
      volumeLatest: avg(volLatests),
      rankLatest: avg(rankLatests),
      // A sum (not an average) — since each keyword's estimate is already a
      // share of the same real total, summing the tracked keywords' shares
      // approximates how much of that total they collectively account for.
      downloadsTotal: downloadValues.length ? downloadValues.reduce((s, v) => s + v, 0) : null,
    };
  }, [filtered, snapshots]);

  return (
    <div className="mx-6 mb-6 rounded-xl bg-[#141417] light:bg-white overflow-hidden ring-1 ring-white/[0.06] light:ring-gray-950/[0.07] light:shadow-sm">
      <CardHeader title="Keyword Performance" count={keywordLists?.locked ? keywords.length : undefined}>
        {keywordLists && (
          <KeywordListSelector
            lists={keywordLists.state}
            totalCount={keywordLists.totalCount}
            countFor={keywordLists.countFor}
            onExport={handleExportView}
            copyTerms={() => filtered.map((k) => k.term)}
            exportLocked={!isPlanAtLeast(planSlug, "basic")}
            locked={keywordLists.locked}
          />
        )}
      </CardHeader>
      {keywords.length > 0 && (
        <div className="grid grid-cols-2 divide-x divide-white/[0.07] light:divide-black/[0.08] border-b border-white/[0.07] light:border-black/[0.08]">
          <div className="px-5 py-3.5">
            <p className="text-[10px] font-bold uppercase tracking-widest text-gray-500">Avg Ranking</p>
            <p className="text-lg font-semibold text-white light:text-gray-900 mt-0.5">{avgRank ?? "—"}</p>
          </div>
          <div className="px-5 py-3.5">
            <p className="text-[10px] font-bold uppercase tracking-widest text-gray-500">Ranked Keywords</p>
            <p className="text-lg font-semibold text-white light:text-gray-900 mt-0.5">{ranked.length} <span className="text-sm text-gray-600 light:text-gray-400">/ {keywords.length}</span></p>
          </div>
        </div>
      )}

      <PerformanceFilters
        filters={filters}
        onChange={onFiltersChange}
        onExportReport={onExportReport}
        exportingReport={exportingReport}
        monthCoverage={monthCoverage}
      />

      <div className="flex flex-wrap items-center gap-3 px-4 py-3 border-b border-white/[0.07] light:border-black/[0.08]">
        <div className="flex-1 flex items-center rounded-lg bg-[#0a0a0c] light:bg-gray-50 focus-within:ring-indigo-500/40 px-3 py-2 transition-all min-w-[200px]">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleAdd()}
            placeholder="Enter comma-separated keywords"
            className="flex-1 bg-transparent text-xs text-gray-300 light:text-gray-700 placeholder-gray-600 light:placeholder-gray-400 outline-none"
          />
        </div>
        <button
          onClick={handleAdd}
          disabled={adding}
          title={adding ? "Saving keyword(s)… don't refresh yet" : undefined}
          className="flex items-center gap-1.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 disabled:bg-indigo-500/50 disabled:cursor-wait px-4 py-2 text-xs font-semibold text-white transition-colors shrink-0"
        >
          {adding
            ? <span className="size-3.5 rounded-full border-2 border-white/40 border-t-white animate-spin" />
            : <PlusIcon className="size-3.5" />}
          {adding ? "Adding…" : "Add"}
        </button>
        {stuckRankCount > 0 && (
          <button
            onClick={onRefetchRanks}
            disabled={refetchingRanks}
            title="These keywords haven't had their first rank check yet. They're checked automatically in the background. Click to check them now."
            className="flex items-center gap-1.5 rounded-lg bg-[#0a0a0c] light:bg-gray-50 disabled:opacity-50 disabled:cursor-wait px-3 py-1.5 text-xs font-medium text-gray-400 light:text-gray-600 hover:text-white light:hover:text-gray-900 transition-colors shrink-0"
          >
            <ArrowPathIcon className="size-3.5 animate-spin" />
            {refetchingRanks ? "Checking now…" : `Checking ranks · ${stuckRankCount} left`}
          </button>
        )}
        {translateToggle && translating && (
          <span className="size-3 rounded-full border-2 border-gray-500/40 border-t-gray-300 animate-spin shrink-0" />
        )}
        <div className="ml-auto">
          <TranslateToggle checked={translateToggle} onChange={onTranslateToggle} locked={translateLocked} />
        </div>
      </div>

      {keywords.length === 0 ? (
        <div className="py-12 text-center px-6">
          <MagnifyingGlassIcon className="size-8 text-gray-700 light:text-gray-300 mx-auto mb-3" />
          <p className="text-sm font-medium text-gray-400 light:text-gray-600">
            {keywordLists?.state.activeList ? "This list is empty" : "Your keyword list is empty"}
          </p>
          <p className="mt-1 text-xs text-gray-600 light:text-gray-400">
            {keywordLists?.state.activeList
              ? "Add keywords above, or select keywords in All keywords and use Add to list."
              : "Add keywords to this list to monitor their performance."}
          </p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="py-12 text-center px-6">
          <MagnifyingGlassIcon className="size-8 text-gray-700 light:text-gray-300 mx-auto mb-3" />
          <p className="text-sm font-medium text-gray-400 light:text-gray-600">No keywords match these filters</p>
        </div>
      ) : (
        <div ref={scrollRef} className="overflow-x-auto">
          <table className="table-fixed w-full border-collapse">
            <colgroup>
              <col className="w-10" />
              <col style={{ width: keywordWidth, minWidth: keywordWidth }} />
              <col className="w-52" />
              <col className="w-36" />
              <col className="w-40" />
              <col className="w-32" />
              {competitors.map((c) => (
                <Fragment key={c.storeId}>
                  <col className="w-40" />
                  <col className="w-32" />
                </Fragment>
              ))}
              <col style={{ width: ACTIONS_COL_W }} />
            </colgroup>
            <thead>
              <tr className="border-b border-white/[0.04] light:border-black/[0.05]">
                <th rowSpan={2} className="sticky left-0 z-20 bg-[#141417] light:bg-white border-r border-white/[0.07] light:border-black/[0.08] w-10 px-2 py-2 align-bottom text-center">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={() => setSelected(allSelected ? new Set() : new Set(filtered.map((k) => k.term)))}
                    className="rounded border-gray-700 bg-[#0a0a0c] light:bg-gray-50 text-indigo-500 accent-indigo-500"
                  />
                </th>
                <th rowSpan={2} style={{ left: CHECKBOX_COL_W }} className="sticky z-20 bg-[#141417] light:bg-white border-r border-white/[0.07] light:border-black/[0.08] px-4 py-2 text-left text-[10px] font-semibold uppercase tracking-wider text-gray-600 light:text-gray-400 align-bottom whitespace-nowrap">
                  <button onClick={() => handleSort("keyword")} className={`flex items-center gap-1 hover:text-gray-400 light:hover:text-gray-600 transition-colors ${sortKey === "keyword" ? "text-gray-300 light:text-gray-700" : ""}`}>
                    Keyword <SortIcon active={sortKey === "keyword"} dir={sortDir} />
                  </button>
                </th>
                <th rowSpan={2} style={{ left: CHECKBOX_COL_W + keywordWidth }} className="sticky z-20 bg-[#141417] light:bg-white px-4 py-2 text-left text-[10px] font-semibold uppercase tracking-wider text-gray-500 align-bottom border-l border-r border-white/[0.07] light:border-black/[0.08] whitespace-nowrap">
                  <button onClick={() => handleSort("volume")} className={`flex items-center gap-1 hover:text-gray-400 light:hover:text-gray-600 transition-colors ${sortKey === "volume" ? "text-gray-300 light:text-gray-700" : ""}`}>
                    Volume <SortIcon active={sortKey === "volume"} dir={sortDir} />
                  </button>
                </th>
                <th rowSpan={2} className="px-4 py-2 text-left text-[10px] font-semibold uppercase tracking-wider text-gray-500 align-bottom whitespace-nowrap">
                  Est. Daily Downloads
                </th>
                <th colSpan={2} className="px-4 py-2 text-center text-[10px] font-semibold uppercase tracking-wider text-gray-500 border-l border-white/[0.07] light:border-black/[0.08] whitespace-nowrap">
                  <div className="flex items-center justify-center gap-1.5 normal-case tracking-normal">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={appIcon} alt="" className="size-4 rounded shrink-0" />
                    <span className="truncate max-w-[140px]">{appName}</span>
                    {snapshotsLoading && <RankHistorySpinner />}
                  </div>
                </th>
                {competitors.map((c) => (
                  <th key={c.storeId} colSpan={2} className="px-4 py-2 text-center text-[10px] font-semibold uppercase tracking-wider text-gray-500 border-l border-white/[0.07] light:border-black/[0.08] whitespace-nowrap">
                    <div className="flex items-center justify-center gap-1.5 normal-case tracking-normal">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={c.icon} alt="" className="size-4 rounded shrink-0" />
                      <span className="truncate max-w-[140px]">{c.name}</span>
                      {snapshotsLoading && <RankHistorySpinner />}
                    </div>
                  </th>
                ))}
                <th rowSpan={2} className="sticky right-0 z-20 bg-[#141417] light:bg-white border-l border-white/[0.07] light:border-black/[0.08] pr-4 py-2 text-right text-[10px] font-semibold uppercase tracking-wider text-gray-600 light:text-gray-400 align-bottom whitespace-nowrap">Actions</th>
              </tr>
              <tr className="border-b border-white/[0.07] light:border-black/[0.08]">
                <th className="px-3 py-2 text-left text-[10px] font-semibold text-gray-600 light:text-gray-400 border-l border-white/[0.07] light:border-black/[0.08] whitespace-nowrap">
                  <button onClick={() => handleSort("rank")} className={`flex items-center gap-1 hover:text-gray-400 light:hover:text-gray-600 transition-colors ${sortKey === "rank" ? "text-gray-300 light:text-gray-700" : ""}`}>
                    Rank <SortIcon active={sortKey === "rank"} dir={sortDir} />
                  </button>
                </th>
                <th className="px-3 py-2 text-left text-[10px] font-semibold text-gray-600 light:text-gray-400 whitespace-nowrap">
                  {/* Sorting a locked column would still reveal its values through row order. */}
                  {changeLocked ? "Change" : (
                    <button onClick={() => handleSort("change")} className={`flex items-center gap-1 hover:text-gray-400 light:hover:text-gray-600 transition-colors ${sortKey === "change" ? "text-gray-300 light:text-gray-700" : ""}`}>
                      Change <SortIcon active={sortKey === "change"} dir={sortDir} />
                    </button>
                  )}
                </th>
                {competitors.map((c) => {
                  const rankKey: SortKey = `rank:${c.storeId}`;
                  const changeKey: SortKey = `change:${c.storeId}`;
                  return (
                    <Fragment key={c.storeId}>
                      <th className="px-3 py-2 text-left text-[10px] font-semibold text-gray-600 light:text-gray-400 border-l border-white/[0.07] light:border-black/[0.08] whitespace-nowrap">
                        {competitorRankLocked ? "Rank" : (
                          <button onClick={() => handleSort(rankKey)} className={`flex items-center gap-1 hover:text-gray-400 light:hover:text-gray-600 transition-colors ${sortKey === rankKey ? "text-gray-300 light:text-gray-700" : ""}`}>
                            Rank <SortIcon active={sortKey === rankKey} dir={sortDir} />
                          </button>
                        )}
                      </th>
                      <th className="px-3 py-2 text-left text-[10px] font-semibold text-gray-600 light:text-gray-400 whitespace-nowrap">
                        {changeLocked ? "Change" : (
                          <button onClick={() => handleSort(changeKey)} className={`flex items-center gap-1 hover:text-gray-400 light:hover:text-gray-600 transition-colors ${sortKey === changeKey ? "text-gray-300 light:text-gray-700" : ""}`}>
                            Change <SortIcon active={sortKey === changeKey} dir={sortDir} />
                          </button>
                        )}
                      </th>
                    </Fragment>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.04] light:divide-black/[0.06]">
              {pageRows.map((k) => {
                const s = snapshots[k.term];
                const inspected = !!inspectedKeyword && inspectedKeyword.toLowerCase() === k.term.toLowerCase();
                // Sticky cells need an opaque background, so the highlight
                // is a solid tint rather than the translucent row overlay.
                const stickyBg = inspected
                  ? "bg-[#1b1b2b] light:bg-indigo-50"
                  : "bg-[#141417] light:bg-white group-hover:bg-[#19191c] light:group-hover:bg-gray-50";
                return (
                  <tr
                    key={k.term}
                    // The whole row opens the side pane, same as Keyword
                    // Research. Clicks on the row's own controls (checkbox,
                    // star, volume/rank/downloads charts, buttons) keep doing
                    // their own thing.
                    onClick={(e) => {
                      if ((e.target as HTMLElement).closest("button, a, input, label")) return;
                      onInspect(k.term);
                    }}
                    className={`cursor-pointer transition-colors group ${inspected ? "bg-indigo-500/[0.08] light:bg-indigo-50/70" : "hover:bg-white/[0.02] light:hover:bg-black/[0.02]"}`}
                  >
                    <td className={`sticky left-0 z-10 ${stickyBg} border-r border-white/[0.04] light:border-black/[0.05] px-2 py-3 text-center`}>
                      <input
                        type="checkbox"
                        checked={selected.has(k.term)}
                        onChange={() => toggleSelect(k.term)}
                        className="rounded border-gray-700 bg-[#0a0a0c] light:bg-gray-50 text-indigo-500 accent-indigo-500"
                      />
                    </td>
                    <td style={{ left: CHECKBOX_COL_W }} className={`sticky z-10 ${stickyBg} border-r border-white/[0.04] light:border-black/[0.05] px-4 py-3`}>
                      <div className="flex items-center gap-1.5 min-w-0">
                        <button onClick={() => onToggleStar(k.term)} className="shrink-0 transition-colors">
                          <StarIcon className={`size-3.5 ${k.starred ? "fill-amber-400 text-amber-400 light:text-amber-700" : "text-gray-600 light:text-gray-400"}`} />
                        </button>
                        <span className="flex flex-col items-start leading-tight py-0.5 min-w-0">
                          <span className="text-sm text-gray-300 light:text-gray-700 truncate">{k.term}</span>
                          {translationFor(k.term) && (
                            <span className="text-[10px] text-gray-500 truncate">(en) {translationFor(k.term)}</span>
                          )}
                        </span>
                      </div>
                    </td>
                    <td style={{ left: CHECKBOX_COL_W + keywordWidth }} className={`sticky z-10 ${stickyBg} border-l border-r border-white/[0.04] light:border-black/[0.05] px-3 py-3`}>
                      {k.loading ? (
                        <div className="h-3 w-16 rounded bg-white/[0.06] light:bg-black/[0.05] animate-pulse" />
                      ) : (
                        <VolumeCell
                          value={s?.volumeLatest ?? k.volume}
                          growth={volumeGrowth(s?.volumePrev, s?.volumeLatest)}
                          searchesLocked={downloadsLocked}
                          onClick={() => onViewVolumeHistory(k.term)}
                        />
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {k.loading ? (
                        <div className="h-3 w-16 rounded bg-white/[0.06] light:bg-black/[0.05] animate-pulse" />
                      ) : (
                        <DownloadsCell
                          value={k.estimatedDownloads}
                          connected={!!downloadsConnection?.connected}
                          pending={!!downloadsConnection?.pending}
                          locked={downloadsLocked}
                          bundleHasCredential={downloadsConnection?.bundleHasCredential}
                          syncError={downloadsConnection?.syncError}
                          asOf={downloadsConnection?.asOf}
                          onClick={() => onViewDownloadsHistory(k.term)}
                        />
                      )}
                    </td>
                    {k.loading ? (
                      <td colSpan={2 + competitors.length * 2} className="px-4 py-3"><div className="h-3 w-full rounded bg-white/[0.06] light:bg-black/[0.05] animate-pulse" /></td>
                    ) : (
                      <>
                        <td className="px-3 py-3 border-l border-white/[0.04] light:border-black/[0.05]">
                          <RankCell
                            value={effectiveRank(s?.rankLatest, k.rank)}
                            date={effectiveRankDate(s?.rankLatest, s?.rankLatestDate)}
                            store={activeApp.store}
                            onClick={() => onViewRankHistory(k.term, activeApp.store_id ?? "")}
                          />
                        </td>
                        <td className="px-3 py-3">{changeLocked ? <LockedProCell title="Rank change requires the Pro plan" /> : <GrowthCell value={rankGrowth(s?.rankPrev, s?.rankLatest)} />}</td>
                        {competitors.map((c) => {
                          const cs = s?.competitors?.[c.storeId];
                          return (
                            <Fragment key={c.storeId}>
                              <td className="px-3 py-3 border-l border-white/[0.04] light:border-black/[0.05]">
                                {competitorRankLocked
                                  ? <LockedProCell title="Competitor rank requires the Pro plan" />
                                  : <RankCell value={cs?.rankLatest} date={cs?.rankLatestDate} store={activeApp.store} onClick={() => onViewRankHistory(k.term, c.storeId)} />}
                              </td>
                              <td className="px-3 py-3">{changeLocked ? <LockedProCell title="Rank change requires the Pro plan" /> : <GrowthCell value={rankGrowth(cs?.rankPrev, cs?.rankLatest)} />}</td>
                            </Fragment>
                          );
                        })}
                      </>
                    )}
                    <td className={`sticky right-0 z-10 ${stickyBg} border-l border-white/[0.04] light:border-black/[0.05] pr-4 py-3`}>
                      <div className={`flex items-center justify-end gap-1 ${inspected ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`}>
                        <button
                          onClick={() => onInspect(k.term, true)}
                          title="Results, long tail and performance for this keyword"
                          className="flex items-center gap-1 rounded px-2 py-1 text-[10px] font-medium bg-indigo-500/15 light:bg-indigo-50 text-indigo-300 light:text-indigo-700 hover:bg-indigo-500/25 light:hover:bg-indigo-100 hover:text-white light:hover:text-indigo-900 transition-colors whitespace-nowrap"
                        >
                          <DocumentMagnifyingGlassIcon className="size-3" />
                          Details
                        </button>
                        <button
                          onClick={() => onRemoveKeyword(k.term)}
                          title="Remove keyword"
                          className="flex items-center justify-center rounded px-2 py-1 text-[10px] font-medium bg-[#0a0a0c] light:bg-gray-100 text-gray-400 light:text-gray-700 hover:text-red-400 light:hover:text-red-600 hover:ring-red-500/30 transition-colors"
                        >
                          <XMarkIcon className="size-3" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t border-white/[0.07] light:border-black/[0.08] bg-white/[0.015]">
                <td className="sticky left-0 z-10 bg-[#18181b] light:bg-gray-50 border-r border-white/[0.07] light:border-black/[0.08]" />
                <td style={{ left: CHECKBOX_COL_W }} className="sticky z-10 bg-[#18181b] light:bg-gray-50 border-r border-white/[0.07] light:border-black/[0.08] px-4 py-3 text-xs text-gray-500 whitespace-nowrap">Average / Total of {filtered.length} keyword{filtered.length === 1 ? "" : "s"}</td>
                <td style={{ left: CHECKBOX_COL_W + keywordWidth }} className="sticky z-10 bg-[#18181b] light:bg-gray-50 border-l border-r border-white/[0.07] light:border-black/[0.08] px-3 py-3 text-sm text-gray-300 light:text-gray-700 tabular-nums">{summary.volumeLatest ?? "-"}</td>
                <td className="px-4 py-3 text-sm text-gray-300 light:text-gray-700 tabular-nums">{summary.downloadsTotal != null ? `~${DOWNLOADS_FORMATTER.format(summary.downloadsTotal)}` : "-"}</td>
                <td className="px-3 py-3 border-l border-white/[0.04] light:border-black/[0.05] text-sm text-gray-300 light:text-gray-700 tabular-nums">{summary.rankLatest ?? "-"}</td>
                <td className="px-3 py-3" />
                {competitors.map((c) => (
                  <td key={c.storeId} colSpan={2} className="px-3 py-3 border-l border-white/[0.04] light:border-black/[0.05]" />
                ))}
                <td className="sticky right-0 z-10 bg-[#18181b] light:bg-gray-50 border-l border-white/[0.07] light:border-black/[0.08] pr-4 py-3" />
              </tr>
            </tfoot>
          </table>

          {pageCount > 1 && (
            <div className="flex items-center justify-center gap-2 px-4 py-3 border-t border-white/[0.07] light:border-black/[0.08]">
              <button onClick={() => setPage(1)} disabled={clampedPage === 1} className="text-gray-500 hover:text-white light:hover:text-gray-900 disabled:opacity-30 disabled:hover:text-gray-500 transition-colors">
                <ChevronDoubleLeftIcon className="size-3.5" />
              </button>
              <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={clampedPage === 1} className="text-gray-500 hover:text-white light:hover:text-gray-900 disabled:opacity-30 disabled:hover:text-gray-500 transition-colors">
                <ChevronLeftIcon className="size-3.5" />
              </button>
              <span className="text-xs text-gray-400 light:text-gray-600">Page {clampedPage} of {pageCount}</span>
              <button onClick={() => setPage((p) => Math.min(pageCount, p + 1))} disabled={clampedPage === pageCount} className="text-gray-500 hover:text-white light:hover:text-gray-900 disabled:opacity-30 disabled:hover:text-gray-500 transition-colors">
                <ChevronRightIcon className="size-3.5" />
              </button>
              <button onClick={() => setPage(pageCount)} disabled={clampedPage === pageCount} className="text-gray-500 hover:text-white light:hover:text-gray-900 disabled:opacity-30 disabled:hover:text-gray-500 transition-colors">
                <ChevronDoubleRightIcon className="size-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      <SelectionActionBar
        count={selectedTerms.length}
        total={filtered.length}
        onClear={() => setSelected(new Set())}
        onCopy={handleCopySelected}
        onStar={() => onStarSelected(selectedTerms)}
        onExport={handleExportSelected}
        onDelete={handleRemoveSelectedClick}
        keywordLists={keywordLists && !keywordLists.locked ? {
          lists: keywordLists.state.lists.filter((l) => l.id !== activeListId),
          onAdd: (listId) => { keywordLists.state.addTerms(listId, selectedTerms); setSelected(new Set()); },
          onCreate: () => setNewListFromSelection(selectedTerms),
          onRemoveFromList: activeListId
            ? () => { keywordLists.state.removeTerms(activeListId, selectedTerms); setSelected(new Set()); }
            : undefined,
        } : undefined}
      />

      {keywordLists && newListFromSelection && (
        <ListDialog
          title={`New list with ${newListFromSelection.length} keyword${newListFromSelection.length === 1 ? "" : "s"}`}
          initialName={defaultListName(keywordLists.state.lists)}
          initialColor={keywordLists.state.nextColor()}
          submitLabel="Create list"
          onCancel={() => setNewListFromSelection(null)}
          onSubmit={(name, color) => {
            keywordLists.state.createList(name, color, newListFromSelection);
            setNewListFromSelection(null);
            setSelected(new Set());
          }}
        />
      )}
    </div>
  );
}
