"use client";

import { useState, useMemo, useEffect, useRef, type ReactNode } from "react";
import Link from "next/link";
import { createPortal } from "react-dom";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  PlusIcon,
  XMarkIcon,
  StarIcon,
  CheckIcon,
  MagnifyingGlassIcon,
  TableCellsIcon,
  ArrowsUpDownIcon,
  SparklesIcon,
  ClockIcon,
  ArrowTrendingUpIcon,
  LockClosedIcon,
  ExclamationTriangleIcon,
  DocumentMagnifyingGlassIcon,
  NoSymbolIcon,
} from "@heroicons/react/24/outline";
import { TranslateToggle, VolumeBar, downloadsAsOfTitle } from "./ui";
import { VolumeHistoryPanel } from "@/features/aso/keywords/performance/VolumeHistoryPanel";
import { CardHeader } from "@/features/dashboard/CardHeader";
import { SelectionActionBar } from "@/features/aso/keywords/SelectionActionBar";
import { downloadCsv } from "@/features/aso/keywords/csvExport";
import { KeywordListSelector, ListDialog, defaultListName } from "./KeywordListSelector";
import type { KeywordListsState } from "@/features/aso/keywords/lists/useKeywordLists";
import type { KeywordList } from "@/features/aso/keywords/lists/types";
import { ColumnTooltip, HoverTooltip } from "@/features/aso/keywords/ColumnTooltip";
import { ProLockedHint } from "@/features/aso/keywords/ProLockedHint";
import { usePlanSlug, useTrialEndsAt } from "@/features/dashboard/PlanContext";
import { isPlanAtLeast } from "@/features/subscription/planTiers";
import { estimateDailyImpressions, estimateDailySearches, estimatePotentialImpressions, formatEstimate, POTENTIAL_RANK } from "@/libs/keyword-impressions";
import { getVisibleColumns, saveVisibleColumns, getSeenColumns, saveSeenColumns, hasHiddenBeatableOnce, markHiddenBeatableOnce } from "@/libs/keyword-table-columns";
import { TourTooltip, TourPulse } from "@/features/onboarding/TourTooltip";
import { TOUR_STEPS, type TourStep } from "@/features/onboarding/tour";
import type { Keyword, DownloadsConnection } from "./types";
import { unrankedLabel } from "@/features/aso/keywords/performance/types";
import { isRestrictedSearch, RESTRICTED_SEARCH_HINT } from "@/libs/keyword-restricted";
import { BeatableCell } from "@/features/aso/keywords/KeywordSignals";
import { beatableAbove } from "@/libs/keyword-beatable";

// Hard plan-tier lock: Est. Downloads, Potential Impressions, and (on Free,
// which has no scoring pool) Relevancy & Opportunity all need Pro — same emerald/violet tier coloring as nameColor() in
// features/subscription/SubscriptionPage.tsx, just down to the one variant
// still in use.
function LockedCell({ plan, title }: { plan: "Pro"; title: string }) {
  return (
    <Link
      href="/dashboard/subscription"
      className="inline-flex items-center gap-1 shrink-0 rounded-full bg-violet-500/10 px-1.5 py-px text-[10px] font-semibold text-violet-400 light:text-violet-700 transition-opacity hover:opacity-75"
      title={title}
    >
      <LockClosedIcon className="size-2.5" />
      {plan}
    </Link>
  );
}

// Distinct from LockedCell (below-Pro tier gate, red): this keyword is on a
// plan with relevancy/opportunity access, but scored after the plan's
// lifetime pool (relevancy_limit) was already used up — it will never
// resolve, so it must not look like the ClockIcon "still computing" state
// below.
function PoolLimitCell() {
  const trialEndsAt = useTrialEndsAt();
  return (
    <Link
      href="/dashboard/subscription"
      className="inline-flex items-center gap-1 shrink-0 rounded-full bg-amber-500/10 px-1.5 py-px text-[10px] font-semibold text-amber-500 light:text-amber-700 transition-opacity hover:opacity-75"
      title={trialEndsAt
        ? "Your Pro trial includes 200 scored keywords. Upgrade to Pro to score up to 1,000."
        : "Your plan's relevancy & opportunity scoring pool is used up. Click to upgrade for a bigger pool."}
    >
      <LockClosedIcon className="size-2.5" />
      Limit
    </Link>
  );
}

const BULK_ADD_WARN_THRESHOLD = 30;
const BULK_ADD_MAX = 50;
const PAGE_SIZE = 25;

function BulkAddConfirmDialog({ count, onCancel, onConfirm }: { count: number; onCancel: () => void; onConfirm: () => void }) {
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onCancel();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onCancel]);

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center px-4">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onCancel} />
      <div className="relative w-full max-w-md rounded-2xl bg-gray-900 light:bg-white shadow-2xl p-6">
        <div className="flex items-start gap-3 mb-5">
          <div className="shrink-0 flex size-9 items-center justify-center rounded-full bg-amber-500/10 ring-1 ring-amber-500/20">
            <ExclamationTriangleIcon className="size-5 text-amber-400 light:text-amber-700" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-white light:text-gray-900">Add {count} keywords?</h2>
            <p className="mt-1 text-sm text-gray-400 light:text-gray-600">
              Adding this many keywords at once may take a while to load.
            </p>
          </div>
        </div>

        <div className="flex justify-end gap-3 pt-2">
          <button
            type="button"
            onClick={onCancel}
            autoFocus
            className="rounded-lg px-4 py-2 text-sm text-gray-400 light:text-gray-600 hover:bg-white/5 light:hover:bg-black/[0.04] hover:text-white light:hover:text-gray-900 transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-400 transition-colors"
          >
            Continue
          </button>
        </div>
      </div>
    </div>
  );
}

// The store hides this term's results, so its Diff/Chance mean nothing
// (see libs/keyword-restricted.ts).
function RestrictedBadge() {
  return (
    <HoverTooltip text={RESTRICTED_SEARCH_HINT}>
      <span className="inline-flex items-center gap-1 shrink-0 rounded-full bg-red-500/10 px-1.5 py-px text-[10px] font-semibold text-red-400 light:text-red-600 cursor-help">
        <NoSymbolIcon className="size-2.5" />
        Restricted
      </span>
    </HoverTooltip>
  );
}

function isRestrictedRow(row: Keyword) {
  return isRestrictedSearch(row.results, row.volume);
}

function PausedBadge() {
  return (
    <Link
      href="/dashboard/subscription"
      className="inline-flex items-center gap-1 shrink-0 rounded-full bg-amber-500/10 px-1.5 py-px text-[10px] font-semibold text-amber-500 light:text-amber-700 transition-opacity hover:opacity-75"
      title="This keyword is over your plan's limit — rank and volume stopped updating. Click to upgrade and resume tracking."
    >
      <LockClosedIcon className="size-2.5" />
      Paused
    </Link>
  );
}

type Props = {
  keywords: Keyword[];
  store: "ios" | "android";
  country: string;
  downloadsConnection?: DownloadsConnection;
  translateToggle: boolean;
  translateLocked?: boolean;
  onTranslateToggle: () => void;
  adding?: boolean;
  onAddKeywords: (keywords: string[]) => void;
  onToggleStar: (index: number) => void;
  onStarSelected: (keywords: string[]) => void;
  onRemoveSelected: (keywords: string[]) => void;
  onRemoveKeyword: (keyword: string) => void;
  /** Opens a keyword in the side pane docked beside the table. `viaDetails`: from the row's Details button, which always opens its Inspector tab (a row click keeps the pane's current tab). */
  onInspect?: (keyword: string, viaDetails?: boolean) => void;
  /** The keyword showing in that pane, highlighted in the table. */
  inspectedKeyword?: string | null;
  /** The "opportunity" and "details" steps of the onboarding coach mark — see TOUR_STEPS in @/features/onboarding/tour. */
  tourStep?: TourStep | null;
  onAdvanceTour?: () => void;
  /** Keyword lists. `keywords` is already narrowed to the open list. */
  keywordLists?: { state: KeywordListsState; totalCount: number; countFor: (list: KeywordList) => number; locked: boolean };
};

type ColumnDef = {
  key: string;
  label: string;
  tableLabel?: string;
  smart?: boolean;
  isNew?: boolean;
  defaultVisible: boolean;
  tooltip: string;
};

const COLUMN_DEFS: ColumnDef[] = [
  { key: "volume", label: "Volume", defaultVisible: true, tooltip: "Estimated search demand (0–100), based on App Store and Google Play search signals. Higher = more demand. Most precise in larger markets, and best for comparing keywords within the same country." },
  { key: "results", label: "Results", defaultVisible: false, tooltip: "How many apps show up for this keyword. More results = more competition." },
  { key: "diff", label: "Difficulty", defaultVisible: true, tableLabel: "Diff.", tooltip: "How hard it is to rank for this keyword (0–100). Higher = harder." },
  { key: "beatable", label: "Beatable Spots", tableLabel: "Beatable", defaultVisible: false, tooltip: "How many top-10 apps ranked above yours are easy to outrank: under 5K ratings, under 3.5 stars, no update in a year, or not highly relevant to the keyword. More beatable spots = easier to climb, even when Difficulty is high." },
  { key: "chance", label: "Chance", defaultVisible: true, tooltip: "Your likelihood of ranking for this keyword (0–100). Higher = better." },
  { key: "relevancy", label: "Relevancy", defaultVisible: true, smart: true, tooltip: "How well your app serves what people searching this keyword want (0–100), judged on what your app does, not on which words are in your listing. Higher = better fit." },
  { key: "opportunity", label: "Opportunity", defaultVisible: true, smart: true, tooltip: "How valuable this keyword is for your app, combining demand, ranking chance and relevancy. Higher = better." },
  { key: "potentialImpressions", label: "Potential Impressions", tableLabel: "Potential Impr.", defaultVisible: false, tooltip: `Estimated times a day your app would be shown in search results for this keyword if it ranked #${POTENTIAL_RANK}, based on volume. A ballpark for comparing keywords, not a store-reported count.` },
  { key: "estimatedDownloads", label: "Est. Daily Downloads", defaultVisible: true, tooltip: "Estimated daily downloads from this keyword, based on your app's connected store data." },
  { key: "rank", label: "App Rank", defaultVisible: true, tooltip: "Your app's current position for this keyword. Lower = better. Google Play search only shows its top results (about 15-30 apps), so \"Not in top N\" means your app wasn't among them, not that it doesn't rank at all." },
];

const DEFAULT_VISIBLE = new Set(
  COLUMN_DEFS.filter((c) => c.defaultVisible).map((c) => c.key)
);

const DOWNLOADS_FORMATTER = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

// Hover text on the Rank cell (and the Potential Impressions column): the
// app's estimated daily search impressions at its current rank. See
// libs/keyword-impressions.ts for how these are modeled.
function impressionsTitle(row: Keyword): string {
  if (row.rank === null) return "Est. impressions: none (not ranking)";
  return `Est. impressions: ${formatEstimate(estimateDailyImpressions(row.volume, row.rank))}/day`;
}

// Hover text on the Volume cell: the 0-100 score translated into daily
// counts, which are easier to picture than a log-scaled score. Pro-only,
// same as the Keyword Inspector that shows the same estimate.
function volumeTitle(row: Keyword, searchesLocked: boolean): ReactNode {
  if (searchesLocked) return <ProLockedHint label="Est. searches per day" footer="Click to view volume history" />;
  const searches = formatEstimate(estimateDailySearches(row.volume));
  const impressions = formatEstimate(estimatePotentialImpressions(row.volume, row.rank));
  const target = row.rank !== null && row.rank >= 1 && row.rank < POTENTIAL_RANK ? row.rank : POTENTIAL_RANK;
  return `Est. searches: ${searches}/day\nEst. impressions at #${target}: ${impressions}/day\nClick to view volume history`;
}

function PendingSyncCell() {
  return <ClockIcon className="size-4 text-gray-600 light:text-gray-400 animate-pulse" />;
}

function ConnectDownloadsCell({ bundleHasCredential, syncError }: { bundleHasCredential?: boolean; syncError?: string | null }) {
  if (syncError) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-amber-500 light:text-amber-600">
        Sync error
        <ColumnTooltip text={`${syncError} Use the settings (gear) icon next to the app name in the header above to reconnect.`} />
      </span>
    );
  }
  if (bundleHasCredential) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-gray-500">
        Follow to enable
        <ColumnTooltip text="This app is already connected to App Store Connect / Play Console under another country. Just follow this app (button in the header above) to start seeing real download data — no credentials needed." />
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-gray-500">
      Not connected
      <ColumnTooltip text="First follow this app, then use the settings (gear) icon next to the app name in the header above to connect it and see real download data." />
    </span>
  );
}

function SortIcon({ active, dir }: { active: boolean; dir: "asc" | "desc" }) {
  if (!active) return <ArrowsUpDownIcon className="size-3 text-gray-700 light:text-gray-300" />;
  return dir === "asc"
    ? <ChevronUpIcon className="size-3 text-indigo-400 light:text-indigo-600" />
    : <ChevronDownIcon className="size-3 text-indigo-400 light:text-indigo-600" />;
}

export function KeywordTable({
  keywords,
  store,
  country,
  downloadsConnection,
  translateToggle,
  translateLocked = false,
  onTranslateToggle,
  adding = false,
  onAddKeywords,
  onToggleStar,
  onStarSelected,
  onRemoveSelected,
  onRemoveKeyword,
  onInspect,
  inspectedKeyword = null,
  tourStep = null,
  onAdvanceTour = () => {},
  keywordLists,
}: Props) {
  const planSlug = usePlanSlug();
  const downloadsLocked = !isPlanAtLeast(planSlug, "pro");
  // Free has no relevancy pool (plans.relevancy_limit = 0). Retired Basic
  // still has one, so this is a Free check rather than a below-Pro one.
  const scoresLocked = planSlug === "free";
  const [keywordInput, setKeywordInput] = useState("");
  const [pendingBulkAdd, setPendingBulkAdd] = useState<string[] | null>(null);
  const [addError, setAddError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  // Selection holds row indices, which mean nothing in another list.
  const activeListId = keywordLists?.state.activeList?.id ?? null;
  const [newListFromSelection, setNewListFromSelection] = useState<string[] | null>(null);
  const [tableFilter, setTableFilter] = useState<"all" | "checked" | "starred">("all");
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(0);
  // Switching lists: row indices in `selected` mean nothing in the new list.
  const [shownListId, setShownListId] = useState(activeListId);
  if (shownListId !== activeListId) {
    setShownListId(activeListId);
    setSelected(new Set());
    setPage(0);
  }
  // Always starts from the static defaults, not a previously-saved
  // selection — reading localStorage inside the useState initializer would
  // run identically during SSR (where it's unavailable, so it'd silently
  // fall back anyway) and the client's first render (where a real saved
  // value can differ from what the server rendered), producing a hydration
  // mismatch. The effect below restores the saved selection one tick after
  // mount instead, once hydration has already settled.
  const [visibleCols, setVisibleCols] = useState<Set<string>>(new Set(DEFAULT_VISIBLE));

  useEffect(() => {
    const saved = getVisibleColumns();
    // Beatable shipped visible by default, then was hidden by default
    // (2026-12-09): take it out of selections saved before then, once.
    // Marked done even with no saved selection, so a later opt-in sticks.
    const beatableHiddenAlready = hasHiddenBeatableOnce();
    markHiddenBeatableOnce();
    if (!saved) return;
    // A saved selection predates any column added since: show the new
    // default-visible ones once, then remember they've been offered.
    // No seen list yet (saved before it existed): everything but the
    // columns flagged new counts as already offered.
    const seen = getSeenColumns() ?? new Set(COLUMN_DEFS.filter((c) => !c.isNew).map((c) => c.key));
    const added = COLUMN_DEFS.filter((c) => c.defaultVisible && !seen.has(c.key)).map((c) => c.key);
    const next = added.length ? new Set([...saved, ...added]) : saved;
    const hideBeatable = !beatableHiddenAlready && next.delete("beatable");
    if (added.length || hideBeatable) saveVisibleColumns(next);
    saveSeenColumns(COLUMN_DEFS.map((c) => c.key));
    queueMicrotask(() => setVisibleCols(next));
  }, []);

  const [colPickerOpen, setColPickerOpen] = useState(false);
  const [colSearch, setColSearch] = useState("");
  const [volumeHistoryKeyword, setVolumeHistoryKeyword] = useState<string | null>(null);
  const [translations, setTranslations] = useState<Record<string, string>>({});
  // Terms already sent for translation (done or in flight).
  const requestedTranslations = useRef(new Set<string>());

  // Filter state
  const [kwSearch, setKwSearch] = useState("");
  const [volumeFilter, setVolumeFilter] = useState<"any"|"low"|"medium"|"high">("any");
  const [rankFilter, setRankFilter] = useState<"any"|"ranked"|"unranked"|"top3"|"top10">("any");
  const [relevancyFilter, setRelevancyFilter] = useState<"any"|"low"|"medium"|"high">("any");
  const [openFilter, setOpenFilter] = useState<string|null>(null);
  const filterDropdownRef = useRef<HTMLDivElement>(null);
  const [filterPos, setFilterPos] = useState<{ top: number; left: number } | null>(null);

  const colPickerRef = useRef<HTMLDivElement>(null);
  const colPickerMenuRef = useRef<HTMLDivElement>(null);
  const [pickerRect, setPickerRect] = useState<{ top: number; right: number } | null>(null);

  // The coach mark's "opportunity" and "details" steps (see TOUR_STEPS in
  // @/features/onboarding/tour and the `tourStep`/`onAdvanceTour` props
  // above). The other steps live in KeywordSuggestionsPanel, the Keyword
  // Inspector and the sidebar, which is why the step state itself is owned
  // by the parent page instead of here. Each ref below is a target the
  // TourTooltip instances further down point at.
  const opportunityThRef = useRef<HTMLTableCellElement>(null);
  // The top row's Details button: after the Opportunity sort, the best
  // keyword to look at.
  const detailsButtonRef = useRef<HTMLButtonElement>(null);

  // The "opportunity" step sorts the table for them (best first) rather than
  // asking them to, so "details" always lands on the strongest keyword even
  // if they just click Next. Done once, during render (React's "adjust state
  // on prop change" pattern), so a later re-sort of their own sticks. Skipped
  // where Opportunity sorting is locked, as a click would be.
  const [tourSorted, setTourSorted] = useState(false);
  if (tourStep === "opportunity" && !tourSorted && !scoresLocked) {
    setTourSorted(true);
    setSortKey("opportunity");
    setSortDir("desc");
  }

  useEffect(() => {
    if (!colPickerOpen) return;
    function onMouseDown(e: MouseEvent) {
      if (
        colPickerRef.current?.contains(e.target as Node) ||
        colPickerMenuRef.current?.contains(e.target as Node)
      ) return;
      setColPickerOpen(false);
      setColSearch("");
    }
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, [colPickerOpen]);

  useEffect(() => {
    if (!openFilter) return;
    function onMouseDown(e: MouseEvent) {
      if (filterDropdownRef.current?.contains(e.target as Node)) return;
      setOpenFilter(null);
    }
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, [openFilter]);

  useEffect(() => {
    if (!translateToggle) return;
    const terms = [...new Set(keywords.map((k) => k.keyword))].filter((t) => !requestedTranslations.current.has(t));
    if (!terms.length) return;
    terms.forEach((t) => requestedTranslations.current.add(t));
    // Every requested term gets an entry, itself if the API skipped it or
    // failed, so the spinner below always stops.
    const untranslated = Object.fromEntries(terms.map((t) => [t, t]));
    fetch("/api/keywords/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ terms }),
    })
      .then((r) => r.json())
      .then(({ translations: fresh }: { translations: Record<string, string> }) => {
        setTranslations((prev) => ({ ...prev, ...untranslated, ...fresh }));
      })
      .catch(() => setTranslations((prev) => ({ ...untranslated, ...prev })));
  }, [translateToggle, keywords]);

  const translating = Boolean(translateToggle) && keywords.some((k) => !(k.keyword in translations));

  function toggleFilterDropdown(key: string, e: React.MouseEvent<HTMLButtonElement>) {
    if (openFilter === key) { setOpenFilter(null); return; }
    const r = e.currentTarget.getBoundingClientRect();
    setFilterPos({ top: r.bottom + 6, left: r.left });
    setOpenFilter(key);
  }

  function clearAllFilters() {
    setTableFilter("all");
    setKwSearch("");
    setVolumeFilter("any");
    setRankFilter("any");
    setRelevancyFilter("any");
  }

  const hasActiveFilters = tableFilter !== "all" || kwSearch !== "" || volumeFilter !== "any" || rankFilter !== "any" || relevancyFilter !== "any";

  function openColPicker() {
    if (colPickerRef.current) {
      const r = colPickerRef.current.getBoundingClientRect();
      setPickerRect({ top: r.bottom + 6, right: window.innerWidth - r.right });
    }
    setColPickerOpen((v) => !v);
    if (colPickerOpen) setColSearch("");
  }

  const visibleColDefs = useMemo(
    () => COLUMN_DEFS.filter((c) => visibleCols.has(c.key)),
    [visibleCols]
  );

  const filteredColDefs = useMemo(
    () =>
      colSearch
        ? COLUMN_DEFS.filter((c) =>
            c.label.toLowerCase().includes(colSearch.toLowerCase())
          )
        : COLUMN_DEFS,
    [colSearch]
  );

  function toggleCol(key: string) {
    setVisibleCols((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      saveVisibleColumns(next);
      return next;
    });
  }

  function handleAdd() {
    const parts = keywordInput.split(",").map((s) => s.trim()).filter(Boolean);
    if (!parts.length) return;

    if (parts.length >= BULK_ADD_MAX) {
      setAddError(`You're trying to add ${parts.length} keywords at once — please add fewer than ${BULK_ADD_MAX} at a time.`);
      return;
    }

    setAddError(null);

    if (parts.length >= BULK_ADD_WARN_THRESHOLD) {
      setPendingBulkAdd(parts);
      return;
    }

    onAddKeywords(parts);
    setKeywordInput("");
  }

  function confirmBulkAdd() {
    if (!pendingBulkAdd) return;
    onAddKeywords(pendingBulkAdd);
    setKeywordInput("");
    setPendingBulkAdd(null);
  }

  function toggleSelect(i: number) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i); else next.add(i);
      return next;
    });
  }

  // Sorting a Pro-locked column would still reveal its values through the
  // row order, so those headers aren't sortable below Pro.
  function isSortLocked(key: string) {
    return (downloadsLocked && (key === "potentialImpressions" || key === "estimatedDownloads" || key === "beatable"))
      || (scoresLocked && (key === "relevancy" || key === "opportunity"));
  }

  function handleSort(key: string) {
    if (isSortLocked(key)) return;
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("desc");
    }
  }

  const displayed = useMemo(() => {
    let rows = keywords;
    if (tableFilter === "starred") rows = rows.filter((k) => k.starred);
    else if (tableFilter === "checked") rows = rows.filter((_, i) => selected.has(i));

    if (kwSearch) rows = rows.filter((k) => k.keyword.toLowerCase().includes(kwSearch.toLowerCase()));

    if (volumeFilter === "low") rows = rows.filter((k) => (k.volume ?? 0) < 20);
    else if (volumeFilter === "medium") rows = rows.filter((k) => (k.volume ?? 0) >= 20 && (k.volume ?? 0) <= 60);
    else if (volumeFilter === "high") rows = rows.filter((k) => (k.volume ?? 0) > 60);

    if (rankFilter === "ranked") rows = rows.filter((k) => k.rank !== null);
    else if (rankFilter === "unranked") rows = rows.filter((k) => k.rank === null);
    else if (rankFilter === "top3") rows = rows.filter((k) => k.rank !== null && k.rank <= 3);
    else if (rankFilter === "top10") rows = rows.filter((k) => k.rank !== null && k.rank <= 10);

    if (relevancyFilter === "low") rows = rows.filter((k) => (k.relevancy ?? 0) < 40);
    else if (relevancyFilter === "medium") rows = rows.filter((k) => (k.relevancy ?? 0) >= 40 && (k.relevancy ?? 0) <= 70);
    else if (relevancyFilter === "high") rows = rows.filter((k) => (k.relevancy ?? 0) > 70);

    if (!sortKey) return rows;

    return [...rows].sort((a, b) => {
      let av: number | string | null | undefined;
      let bv: number | string | null | undefined;

      if (sortKey === "keyword") {
        av = a.keyword.toLowerCase();
        bv = b.keyword.toLowerCase();
      } else if (sortKey === "potentialImpressions") {
        av = estimatePotentialImpressions(a.volume, a.rank);
        bv = estimatePotentialImpressions(b.volume, b.rank);
      } else if (sortKey === "diff" || sortKey === "chance") {
        // Restricted terms have no real Diff/Chance: always at the end.
        const ar = isRestrictedRow(a), br = isRestrictedRow(b);
        if (ar && br) return 0;
        if (ar) return 1;
        if (br) return -1;
        av = a[sortKey]; bv = b[sortKey];
      } else if (sortKey === "beatable") {
        // No signals yet always sorts to the end.
        // Counted above the app's own rank, as the cell shows it.
        const an = a.signals?.beatableChecked ? beatableAbove(a.signals, a.rank).beatableCount : null;
        const bn = b.signals?.beatableChecked ? beatableAbove(b.signals, b.rank).beatableCount : null;
        if (an === null && bn === null) return 0;
        if (an === null) return 1;
        if (bn === null) return -1;
        av = an; bv = bn;
      } else if (sortKey === "rank") {
        // null (unranked) always sorts to the end
        if (a.rank === null && b.rank === null) return 0;
        if (a.rank === null) return 1;
        if (b.rank === null) return -1;
        av = a.rank; bv = b.rank;
      } else {
        av = (a as Record<string, unknown>)[sortKey] as number ?? 0;
        bv = (b as Record<string, unknown>)[sortKey] as number ?? 0;
      }

      if (av === bv) return 0;
      const cmp = (av ?? 0) < (bv ?? 0) ? -1 : 1;
      return sortDir === "asc" ? cmp : -cmp;
    });
  }, [keywords, tableFilter, selected, sortKey, sortDir, kwSearch, volumeFilter, rankFilter, relevancyFilter]);

  // A filter/sort change invalidates whatever page the user was on — jump
  // back to the first page rather than clamping to a now-confusing "last
  // page" of a differently-filtered result.
  // Done during render (React's "adjust state on prop change" pattern)
  // rather than in an effect, so the stale page never renders.
  const viewKey = JSON.stringify([tableFilter, kwSearch, volumeFilter, rankFilter, relevancyFilter, sortKey, sortDir]);
  const [pagedViewKey, setPagedViewKey] = useState(viewKey);
  if (pagedViewKey !== viewKey) {
    setPagedViewKey(viewKey);
    setPage(0);
  }

  // Clamp rather than reset here — if `keywords` itself shrinks (e.g. a
  // removal) this just settles on the last valid page next render.
  const pageCount = Math.max(1, Math.ceil(displayed.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const pageStart = safePage * PAGE_SIZE;
  const pageRows = displayed.slice(pageStart, pageStart + PAGE_SIZE);

  const allSelected =
    displayed.length > 0 && displayed.every((_, i) => selected.has(i));

  // `selected` holds indices into `displayed` (post sort/filter), not into
  // the `keywords` prop — resolve to terms here so callers can match
  // unambiguously regardless of what sort/filter was active when checked.
  const selectedTerms = useMemo(
    () => displayed.filter((_, i) => selected.has(i)).map((k) => k.keyword),
    [displayed, selected]
  );

  function handleRemoveSelected() {
    onRemoveSelected(selectedTerms);
    setSelected(new Set());
  }

  function handleCopySelected() {
    navigator.clipboard.writeText(selectedTerms.join(", ")).catch(() => {});
  }

  function cellValue(colKey: string, row: Keyword): string | number {
    switch (colKey) {
      case "rank": return row.rank ?? unrankedLabel(store, row.results);
      case "relevancy": return row.relevancy ?? "";
      case "opportunity": return row.opportunity ?? "";
      case "potentialImpressions": return downloadsLocked ? "" : estimatePotentialImpressions(row.volume, row.rank);
      case "results": return row.results ?? "";
      case "beatable": {
        if (downloadsLocked || !row.signals?.beatableChecked) return "";
        const s = beatableAbove(row.signals, row.rank);
        return `${s.beatableCount}/${s.beatableChecked}`;
      }
      case "diff":
      case "chance": return isRestrictedRow(row) ? "" : row[colKey];
      default: return (row as unknown as Record<string, number>)[colKey] ?? "";
    }
  }

  function handleExportSelected() {
    const rows = displayed.filter((_, i) => selected.has(i));
    const headers = ["Keyword", ...visibleColDefs.map((c) => c.label)];
    const data = rows.map((row) => [row.keyword, ...visibleColDefs.map((c) => cellValue(c.key, row))]);
    downloadCsv(`keywords-${Date.now()}.csv`, headers, data);
  }

  // The list selector's export: every row in the current view (open list,
  // filters and sort applied), not just the checked ones.
  function handleExportView() {
    const headers = ["Keyword", ...visibleColDefs.map((c) => c.label)];
    const data = displayed.map((row) => [row.keyword, ...visibleColDefs.map((c) => cellValue(c.key, row))]);
    const listName = keywordLists?.state.activeList?.name;
    const slug = listName ? listName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") : "";
    downloadCsv(`keywords${slug ? `-${slug}` : ""}-${Date.now()}.csv`, headers, data);
  }

  function renderCell(colKey: string, row: Keyword) {
    switch (colKey) {
      case "volume": return (
        <HoverTooltip text={volumeTitle(row, downloadsLocked)}>
          <button
            onClick={() => setVolumeHistoryKeyword(row.keyword)}
            aria-label="View volume history"
            className="flex items-center gap-2 rounded px-1 -mx-1 py-0.5 hover:bg-white/[0.05] light:hover:bg-black/[0.04] transition-colors"
          >
            <VolumeBar value={row.volume} hoverHint />
            <ArrowTrendingUpIcon className="size-3.5 text-gray-600 light:text-gray-400 shrink-0" />
          </button>
        </HoverTooltip>
      );
      case "diff":
      case "chance":
        if (isRestrictedRow(row)) return (
          <HoverTooltip text={RESTRICTED_SEARCH_HINT}>
            <span className="text-sm text-gray-600 light:text-gray-400 cursor-help">–</span>
          </HoverTooltip>
        );
        return colKey === "diff" ? (
        <span className={`text-sm ${row.diff > 60 ? "text-red-400 light:text-red-600" : row.diff > 40 ? "text-yellow-400" : "text-emerald-400 light:text-emerald-700"}`}>
          {row.diff}
        </span>
      ) : (
        <span className={`text-sm ${row.chance > 15 ? "text-emerald-400 light:text-emerald-700" : "text-gray-400 light:text-gray-600"}`}>
          {row.chance}
        </span>
      );
      case "opportunity": return (
        scoresLocked
          ? <LockedCell plan="Pro" title="Opportunity scoring requires the Pro plan" />
          : row.aiDown && row.opportunity == null
          ? <span className="inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums bg-red-500/15 text-red-400 light:text-red-600">Error</span>
          : row.opportunity === null
          ? <PoolLimitCell />
          : row.opportunity !== undefined
          ? (
            <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${
              row.opportunity >= 70 ? "bg-emerald-500/15 text-emerald-400 light:text-emerald-700" :
              row.opportunity >= 40 ? "bg-yellow-500/15 text-yellow-400" :
                                      "bg-gray-500/10 text-gray-500"
            }`}>
              {row.opportunity}
            </span>
          )
          : <ClockIcon className="size-4 text-gray-600 light:text-gray-400 animate-pulse" />
      );
      case "rank": {
        const playNote = row.rank === null && store === "android" && row.results
          ? `Google Play showed ${row.results} apps for this keyword and yours wasn't among them.`
          : undefined;
        const label = row.rank !== null
          ? <span className={`text-sm font-medium tabular-nums cursor-help ${row.rank <= 3 ? "text-emerald-400 light:text-emerald-700" : row.rank <= 10 ? "text-yellow-400" : "text-gray-300 light:text-gray-700"}`}>#{row.rank}</span>
          : <span className="text-xs text-gray-600 light:text-gray-400 italic cursor-help">{unrankedLabel(store)}</span>;
        // Impressions are Pro-only (same as Potential Impressions), so Free
        // gets the locked hint in their place.
        return downloadsLocked
          ? <HoverTooltip text={<ProLockedHint label="Est. impressions per day" footer={playNote} />}>{label}</HoverTooltip>
          : <span title={playNote ? `${playNote}\n${impressionsTitle(row)}` : impressionsTitle(row)}>{label}</span>;
      }
      case "beatable": return (
        downloadsLocked
          ? <LockedCell plan="Pro" title="Beatable Spots requires the Pro plan" />
          : row.signals === undefined
          ? <ClockIcon className="size-4 text-gray-600 light:text-gray-400 animate-pulse" />
          : <BeatableCell signals={row.signals} rank={row.rank} />
      );
      case "results": return (
        row.results != null
          ? <span className="text-sm text-gray-300 light:text-gray-700">{row.results.toLocaleString()}</span>
          : <span className="text-sm text-gray-600 light:text-gray-400">—</span>
      );
      case "potentialImpressions": return (
        downloadsLocked
          ? <LockedCell plan="Pro" title="Potential Impressions requires the Pro plan" />
          : <span className="text-sm text-gray-300 light:text-gray-700 tabular-nums" title={impressionsTitle(row)}>
              {formatEstimate(estimatePotentialImpressions(row.volume, row.rank))}
            </span>
      );
      case "estimatedDownloads": return (
        downloadsLocked
          ? <LockedCell plan="Pro" title="Est. Downloads requires the Pro plan" />
          : !downloadsConnection?.connected
          ? <ConnectDownloadsCell bundleHasCredential={downloadsConnection?.bundleHasCredential} syncError={downloadsConnection?.syncError} />
          : downloadsConnection.pending
          ? <PendingSyncCell />
          : row.estimatedDownloads != null
          ? <span className="text-sm text-gray-300 light:text-gray-700" title={downloadsAsOfTitle(downloadsConnection.asOf)}>~{DOWNLOADS_FORMATTER.format(row.estimatedDownloads)}</span>
          : <span className="text-sm text-gray-600 light:text-gray-400">—</span>
      );
      case "relevancy": return (
        scoresLocked
          ? <LockedCell plan="Pro" title="Relevancy scoring requires the Pro plan" />
          : row.aiDown && row.relevancy == null
          ? <span className="inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums bg-red-500/15 text-red-400 light:text-red-600">Error</span>
          : row.relevancy === null
          ? <PoolLimitCell />
          : row.relevancy !== undefined
          ? (
            <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${
              row.relevancy >= 70 ? "bg-emerald-500/15 text-emerald-400 light:text-emerald-700" :
              row.relevancy >= 40 ? "bg-yellow-500/15 text-yellow-400" :
                                    "bg-gray-500/10 text-gray-500"
            }`}>
              {row.relevancy}
            </span>
          )
          : <ClockIcon className="size-4 text-gray-600 light:text-gray-400 animate-pulse" />
      );
      default: return <span className="text-sm text-gray-600 light:text-gray-400">—</span>;
    }
  }

  return (
    <div className="mx-6 mb-6 rounded-xl bg-[#141417] light:bg-white overflow-hidden ring-1 ring-white/[0.06] light:ring-gray-950/[0.07] light:shadow-sm transition-all">
      <CardHeader title="Tracked keywords" count={keywordLists?.locked ? keywords.length : undefined}>
        {keywordLists && (
          <KeywordListSelector
            lists={keywordLists.state}
            totalCount={keywordLists.totalCount}
            countFor={keywordLists.countFor}
            onExport={handleExportView}
            copyTerms={() => displayed.map((k) => k.keyword)}
            exportLocked={!isPlanAtLeast(planSlug, "basic")}
            locked={keywordLists.locked}
          />
        )}
      </CardHeader>

      {/* Filter toolbar */}
      <div className="flex items-center gap-2 px-4 py-3 border-b border-white/[0.07] light:border-black/[0.08] flex-wrap gap-y-2">
        {/* Keyword search */}
        <button
          onClick={(e) => toggleFilterDropdown("keyword", e)}
          className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs ring-1 transition-colors ${kwSearch ? "bg-indigo-500/10 ring-indigo-500/40 text-indigo-300 light:text-indigo-600" : openFilter === "keyword" ? "bg-[#0a0a0c] light:bg-gray-50 ring-indigo-500/40 text-white light:text-gray-900" : "bg-[#0a0a0c] light:bg-gray-50 ring-white/[0.08] light:ring-black/[0.08] text-gray-400 light:text-gray-600 hover:text-white light:hover:text-gray-900"}`}
        >
          <MagnifyingGlassIcon className="size-3.5" />
          {kwSearch ? `"${kwSearch}"` : "Keyword"}
          <ChevronDownIcon className="size-3 text-gray-600 light:text-gray-400" />
        </button>

        {/* Volume filter */}
        <button
          onClick={(e) => toggleFilterDropdown("volume", e)}
          className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs ring-1 transition-colors ${volumeFilter !== "any" ? "bg-indigo-500/10 ring-indigo-500/40 text-indigo-300 light:text-indigo-600" : openFilter === "volume" ? "bg-[#0a0a0c] light:bg-gray-50 ring-indigo-500/40 text-white light:text-gray-900" : "bg-[#0a0a0c] light:bg-gray-50 ring-white/[0.08] light:ring-black/[0.08] text-gray-400 light:text-gray-600 hover:text-white light:hover:text-gray-900"}`}
        >
          {volumeFilter !== "any" ? `Volume: ${volumeFilter.charAt(0).toUpperCase() + volumeFilter.slice(1)}` : "Volume"}
          <ChevronDownIcon className="size-3 text-gray-600 light:text-gray-400" />
        </button>

        {/* Rank filter */}
        <button
          onClick={(e) => toggleFilterDropdown("rank", e)}
          className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs ring-1 transition-colors ${rankFilter !== "any" ? "bg-indigo-500/10 ring-indigo-500/40 text-indigo-300 light:text-indigo-600" : openFilter === "rank" ? "bg-[#0a0a0c] light:bg-gray-50 ring-indigo-500/40 text-white light:text-gray-900" : "bg-[#0a0a0c] light:bg-gray-50 ring-white/[0.08] light:ring-black/[0.08] text-gray-400 light:text-gray-600 hover:text-white light:hover:text-gray-900"}`}
        >
          {rankFilter === "any" ? "Rank" : rankFilter === "ranked" ? "Ranked" : rankFilter === "unranked" ? unrankedLabel(store) : rankFilter === "top3" ? "Top 3" : "Top 10"}
          <ChevronDownIcon className="size-3 text-gray-600 light:text-gray-400" />
        </button>

        {/* Relevancy filter — hidden on Free, which has no scores to filter by */}
        {!scoresLocked && (
        <button
          onClick={(e) => toggleFilterDropdown("relevancy", e)}
          className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs ring-1 transition-colors ${relevancyFilter !== "any" ? "bg-indigo-500/10 ring-indigo-500/40 text-indigo-300 light:text-indigo-600" : openFilter === "relevancy" ? "bg-[#0a0a0c] light:bg-gray-50 ring-indigo-500/40 text-white light:text-gray-900" : "bg-[#0a0a0c] light:bg-gray-50 ring-white/[0.08] light:ring-black/[0.08] text-gray-400 light:text-gray-600 hover:text-white light:hover:text-gray-900"}`}
        >
          <SparklesIcon className="size-3 text-violet-400 light:text-violet-700" />
          {relevancyFilter !== "any" ? `Relevancy: ${relevancyFilter.charAt(0).toUpperCase() + relevancyFilter.slice(1)}` : "Relevancy"}
          <ChevronDownIcon className="size-3 text-gray-600 light:text-gray-400" />
        </button>
        )}

        {/* All / checked / starred segment */}
        <div className="flex items-center rounded-lg bg-[#0a0a0c] light:bg-gray-50 p-0.5">
          <button
            onClick={() => setTableFilter("all")}
            className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${tableFilter === "all" ? "bg-white/10 light:bg-indigo-50 text-white light:text-indigo-700" : "text-gray-500 hover:text-white light:hover:text-gray-900"}`}
          >
            All
          </button>
          <button
            onClick={() => setTableFilter("checked")}
            className={`rounded-md p-1.5 transition-colors ${tableFilter === "checked" ? "bg-white/10 light:bg-indigo-50 text-white light:text-indigo-700" : "text-gray-500 hover:text-white light:hover:text-gray-900"}`}
          >
            <CheckIcon className="size-3.5" />
          </button>
          <button
            onClick={() => setTableFilter("starred")}
            className={`rounded-md p-1.5 transition-colors ${tableFilter === "starred" ? "bg-white/10 light:bg-amber-50 text-yellow-400 light:text-amber-600" : "text-gray-500 hover:text-white light:hover:text-gray-900"}`}
          >
            <StarIcon className="size-3.5" />
          </button>
        </div>

        {hasActiveFilters && (
          <button
            onClick={clearAllFilters}
            className="flex items-center gap-1 text-xs text-gray-500 hover:text-gray-300 light:hover:text-gray-700 transition-colors"
          >
            <XMarkIcon className="size-3.5" />
            Clear
          </button>
        )}

        <div className="ml-auto flex items-center gap-2">
          {translateToggle && translating && (
            <span className="size-3 rounded-full border-2 border-gray-500/40 border-t-gray-300 animate-spin" />
          )}
          <TranslateToggle checked={translateToggle} onChange={onTranslateToggle} locked={translateLocked} />
        </div>
      </div>

      {/* Filter dropdowns (portal) */}
      {openFilter && filterPos && createPortal(
        <div
          ref={filterDropdownRef}
          style={{ position: "fixed", top: filterPos.top, left: filterPos.left, zIndex: 9999 }}
          className="bg-[#141417] light:bg-white rounded-xl overflow-hidden shadow-2xl"
        >
          {openFilter === "keyword" && (
            <div className="p-2 w-56">
              <div className="flex items-center gap-2 rounded-lg bg-[#0a0a0c] light:bg-gray-50 focus-within:ring-indigo-500/40 px-2.5 py-1.5 transition-all">
                <MagnifyingGlassIcon className="size-3.5 text-gray-600 light:text-gray-400 shrink-0" />
                <input
                  autoFocus
                  value={kwSearch}
                  onChange={(e) => setKwSearch(e.target.value)}
                  placeholder="Search keywords…"
                  className="flex-1 bg-transparent text-xs text-gray-300 light:text-gray-700 placeholder-gray-600 light:placeholder-gray-400 outline-none"
                />
                {kwSearch && (
                  <button onClick={() => setKwSearch("")}>
                    <XMarkIcon className="size-3 text-gray-600 light:text-gray-400 hover:text-gray-300 light:hover:text-gray-700" />
                  </button>
                )}
              </div>
            </div>
          )}
          {openFilter === "volume" && (
            <div className="py-1 w-44">
              {([["any","Any"],["low","Low (< 20)"],["medium","Medium 20–60"],["high","High (> 60)"]] as const).map(([val, label]) => (
                <button key={val} onClick={() => { setVolumeFilter(val); setOpenFilter(null); }}
                  className={`flex items-center gap-2 w-full text-left px-3 py-2 text-xs transition-colors hover:bg-white/[0.04] light:hover:bg-black/[0.04] ${volumeFilter === val ? "text-indigo-400 light:text-indigo-600" : "text-gray-400 light:text-gray-600"}`}>
                  {volumeFilter === val && <CheckIcon className="size-3 shrink-0" />}
                  <span className={volumeFilter === val ? "" : "ml-5"}>{label}</span>
                </button>
              ))}
            </div>
          )}
          {openFilter === "rank" && (
            <div className="py-1 w-44">
              {([["any","Any"],["ranked","Ranked"],["unranked",unrankedLabel(store)],["top3","Top 3"],["top10","Top 10"]] as const).map(([val, label]) => (
                <button key={val} onClick={() => { setRankFilter(val); setOpenFilter(null); }}
                  className={`flex items-center gap-2 w-full text-left px-3 py-2 text-xs transition-colors hover:bg-white/[0.04] light:hover:bg-black/[0.04] ${rankFilter === val ? "text-indigo-400 light:text-indigo-600" : "text-gray-400 light:text-gray-600"}`}>
                  {rankFilter === val && <CheckIcon className="size-3 shrink-0" />}
                  <span className={rankFilter === val ? "" : "ml-5"}>{label}</span>
                </button>
              ))}
            </div>
          )}
          {openFilter === "relevancy" && (
            <div className="py-1 w-44">
              {([["any","Any"],["low","Low (< 40)"],["medium","Medium 40–70"],["high","High (> 70)"]] as const).map(([val, label]) => (
                <button key={val} onClick={() => { setRelevancyFilter(val); setOpenFilter(null); }}
                  className={`flex items-center gap-2 w-full text-left px-3 py-2 text-xs transition-colors hover:bg-white/[0.04] light:hover:bg-black/[0.04] ${relevancyFilter === val ? "text-indigo-400 light:text-indigo-600" : "text-gray-400 light:text-gray-600"}`}>
                  {relevancyFilter === val && <CheckIcon className="size-3 shrink-0" />}
                  <span className={relevancyFilter === val ? "" : "ml-5"}>{label}</span>
                </button>
              ))}
            </div>
          )}
        </div>,
        document.body
      )}

      {/* Add keyword error */}
      {addError && (
        <div className="flex items-center gap-2 px-4 py-2.5 bg-red-500/10 border-b border-red-500/20 text-red-400 light:text-red-600 text-xs">
          <ExclamationTriangleIcon className="size-4 shrink-0" />
          <span className="flex-1">{addError}</span>
          <button onClick={() => setAddError(null)} className="shrink-0 hover:text-red-300">
            <XMarkIcon className="size-4" />
          </button>
        </div>
      )}

      {/* Add keyword input + Edit columns */}
      <div className="flex items-center gap-3 px-4 py-3 border-b border-white/[0.07] light:border-black/[0.08]">
        <div
          className="relative flex-1 flex items-center rounded-lg bg-[#0a0a0c] light:bg-gray-50 px-3 py-2 transition-all focus-within:ring-indigo-500/40 light:ring-black/[0.08]"
        >
          <input
            value={keywordInput}
            onChange={(e) => setKeywordInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleAdd()}
            placeholder="Enter comma-separated keywords to add…"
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

        {/* Column picker */}
        <div className="shrink-0" ref={colPickerRef}>
          <button
            onClick={openColPicker}
            className={`flex items-center gap-1.5 rounded-lg bg-[#0a0a0c] light:bg-gray-50 ring-1 px-3 py-2 text-xs text-gray-400 light:text-gray-600 hover:text-white light:hover:text-gray-900 transition-colors ${colPickerOpen ? "ring-indigo-500/50 text-white" : "ring-white/[0.08] light:ring-black/[0.08]"}`}
          >
            <TableCellsIcon className="size-3.5" />
            Edit columns
            <ChevronDownIcon className={`size-3 text-gray-600 light:text-gray-400 transition-transform duration-150 ${colPickerOpen ? "rotate-180" : ""}`} />
          </button>
        </div>

        {colPickerOpen && pickerRect && createPortal(
          <div
            ref={colPickerMenuRef}
            style={{ position: "fixed", top: pickerRect.top, right: pickerRect.right, zIndex: 9999 }}
            className="w-60 bg-[#141417] light:bg-white rounded-xl overflow-hidden shadow-2xl"
          >
            {/* Search */}
            <div className="flex items-center gap-2 px-3 py-2.5 border-b border-white/[0.07] light:border-black/[0.08]">
              <MagnifyingGlassIcon className="size-3.5 text-gray-600 light:text-gray-400 shrink-0" />
              <input
                value={colSearch}
                onChange={(e) => setColSearch(e.target.value)}
                placeholder="Search…"
                autoFocus
                className="flex-1 bg-transparent text-xs text-gray-300 light:text-gray-700 placeholder-gray-600 light:placeholder-gray-400 outline-none"
              />
            </div>

            {/* Add all / Remove all */}
            <div className="flex items-center gap-1 px-3 py-2 border-b border-white/[0.07] light:border-black/[0.08]">
              <button
                onClick={() => {
                  const next = new Set(COLUMN_DEFS.map((c) => c.key));
                  setVisibleCols(next);
                  saveVisibleColumns(next);
                }}
                className="flex items-center gap-1 text-xs text-gray-400 light:text-gray-600 hover:text-white light:hover:text-gray-900 transition-colors"
              >
                <PlusIcon className="size-3" />
                Add all
              </button>
              <span className="text-gray-700 light:text-gray-300 mx-1">·</span>
              <button
                onClick={() => {
                  setVisibleCols(new Set());
                  saveVisibleColumns(new Set());
                }}
                className="flex items-center gap-1 text-xs text-gray-400 light:text-gray-600 hover:text-white light:hover:text-gray-900 transition-colors"
              >
                <XMarkIcon className="size-3" />
                Remove all
              </button>
            </div>

            {/* Column list */}
            <div className="overflow-y-auto max-h-72">
              {filteredColDefs.map((col) => {
                const active = visibleCols.has(col.key);
                return (
                  <button
                    key={col.key}
                    onClick={() => toggleCol(col.key)}
                    className={`flex items-center gap-2.5 w-full px-3 py-2.5 text-left transition-colors hover:bg-white/[0.04] light:hover:bg-black/[0.04] ${active ? "bg-white/[0.03] light:bg-black/[0.03]" : ""}`}
                  >
                    <span
                      className={`flex-shrink-0 w-4 h-4 rounded border flex items-center justify-center transition-colors ${active ? "border-indigo-500 bg-indigo-500" : "border-gray-600"}`}
                    >
                      {active && <CheckIcon className="size-2.5 text-white" />}
                    </span>
                    <span className={`flex-1 text-xs ${active ? "text-white light:text-gray-900" : "text-gray-400 light:text-gray-600"}`}>
                      {col.label}
                    </span>
                    {col.isNew && (
                      <span className="rounded px-1.5 py-0.5 text-[9px] font-bold bg-red-500 text-white leading-none">
                        NEW
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>,
          document.body
        )}
      </div>

      {/* Points at the Opportunity column header below, and introduces the
          table along the way. The table is already sorted by it (see
          tourSorted above), so this step only explains the score, in the
          same terms as the column's hover tooltip (volume, ranking chance,
          relevancy). */}
      <TourTooltip
        targetRef={opportunityThRef}
        active={tourStep === "opportunity"}
        step={TOUR_STEPS.indexOf("opportunity") + 1}
        total={TOUR_STEPS.length}
        icon={<SparklesIcon className="size-4 text-indigo-400 light:text-indigo-600 shrink-0 mt-0.5" />}
        message={
          <>This is your <span className="font-semibold text-white light:text-gray-900">Keyword Table</span>, sorted by <span className="font-semibold text-white light:text-gray-900">Opportunity</span>: one score combining search volume, your chance to rank, and how well the keyword fits what your app does.</>
        }
        buttonLabel="Next"
        onAdvance={onAdvanceTour}
      />

      {/* Points at the top row's Details button, which opens the side pane
          for the tour's remaining steps. No Next button: the click is the
          step. Dismissing it opens the pane on that row anyway, so those
          steps still have something to point at. Shows once the row has
          loaded (TourTooltip waits for its target to exist). */}
      <TourTooltip
        targetRef={detailsButtonRef}
        active={tourStep === "details"}
        step={TOUR_STEPS.indexOf("details") + 1}
        total={TOUR_STEPS.length}
        icon={<DocumentMagnifyingGlassIcon className="size-4 text-indigo-400 light:text-indigo-600 shrink-0 mt-0.5" />}
        message={
          <>Click <span className="font-semibold text-white light:text-gray-900">Details</span> to see how many people search for &ldquo;{displayed[0]?.keyword}&rdquo; every day, and whether your app can rank for it.</>
        }
        onAdvance={() => (onInspect && displayed[0] ? onInspect(displayed[0].keyword, true) : onAdvanceTour())}
      />

      {/* Table */}
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr className="border-b border-white/[0.07] light:border-black/[0.08]">
              <th className="w-10 px-4 py-3 text-left">
                <input
                  type="checkbox"
                  checked={allSelected}
                  onChange={() =>
                    setSelected(
                      allSelected ? new Set() : new Set(displayed.map((_, i) => i))
                    )
                  }
                  className="rounded border-gray-700 bg-[#0a0a0c] light:bg-gray-50 text-indigo-500 accent-indigo-500"
                />
              </th>
              <th className="px-4 py-3 text-left text-[10px] font-semibold uppercase tracking-wider text-gray-600 light:text-gray-400 whitespace-nowrap">
                <button
                  onClick={() => handleSort("keyword")}
                  className={`flex items-center gap-1 hover:text-gray-400 light:hover:text-gray-600 transition-colors ${sortKey === "keyword" ? "text-gray-300 light:text-gray-700" : ""}`}
                >
                  Keywords
                  <SortIcon active={sortKey === "keyword"} dir={sortDir} />
                </button>
              </th>
              {visibleColDefs.map((col) => (
                <th
                  key={col.key}
                  ref={col.key === "opportunity" ? opportunityThRef : undefined}
                  className={`px-4 py-3 text-left text-[10px] font-semibold uppercase tracking-wider text-gray-600 light:text-gray-400 whitespace-nowrap ${
                    col.key === "opportunity" && tourStep === "opportunity"
                      ? "rounded-t-lg ring-2 ring-inset ring-indigo-400/70 bg-indigo-500/10"
                      : ""
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    <button
                      disabled={isSortLocked(col.key)}
                      onClick={() => handleSort(col.key)}
                      className={`relative flex items-center gap-1 transition-colors ${isSortLocked(col.key) ? "cursor-default" : "hover:text-gray-400 light:hover:text-gray-600"} ${sortKey === col.key ? "text-gray-300 light:text-gray-700" : ""}`}
                    >
                      {col.tableLabel ?? col.label}
                      {!isSortLocked(col.key) && <SortIcon active={sortKey === col.key} dir={sortDir} />}
                    </button>
                    <ColumnTooltip text={col.tooltip} />
                  </div>
                </th>
              ))}
              {/* Pinned right (with its cells below) so Details and Remove are
                  reachable without scrolling a narrowed table sideways. */}
              <th className="sticky right-0 w-4 pr-4 bg-[#141417] light:bg-white" />
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.04] light:divide-black/[0.06]">
            {pageRows.map((row, j) => {
              const i = pageStart + j;
              const tourDetails = tourStep === "details" && i === 0 && !row.loading;
              const inspected = !!inspectedKeyword && row.keyword.toLowerCase() === inspectedKeyword.toLowerCase();
              return (
              <tr
                key={i}
                // With the side pane wired up, the whole row opens its
                // details, so nothing needs a sideways scroll to reach.
                // Clicks on the row's own controls (checkbox, star, volume
                // chart, buttons) keep doing their own thing.
                onClick={onInspect ? (e) => {
                  if ((e.target as HTMLElement).closest("button, a, input, label")) return;
                  onInspect(row.keyword);
                } : undefined}
                className={`transition-colors group ${onInspect ? "cursor-pointer" : ""} ${inspected ? "bg-indigo-500/[0.08] light:bg-indigo-50/70" : "hover:bg-white/[0.02] light:hover:bg-black/[0.02]"} ${row.frozen ? "opacity-60" : ""}`}
              >
                <td className="px-4 py-3.5">
                  <input
                    type="checkbox"
                    checked={selected.has(i)}
                    onChange={() => toggleSelect(i)}
                    className="rounded border-gray-700 bg-[#0a0a0c] light:bg-gray-50 text-indigo-500 accent-indigo-500"
                  />
                </td>
                <td className="px-4 py-3.5">
                  <div className="flex items-center gap-1.5 group/kw">
                    <button
                      onClick={() => onToggleStar(keywords.indexOf(row))}
                      className="shrink-0 transition-colors"
                    >
                      <StarIcon className={`size-3.5 ${row.starred ? "fill-yellow-400 text-yellow-400" : "text-gray-600 light:text-gray-400"}`} />
                    </button>
                    <div className="flex flex-col gap-0.5">
                      <div className="flex items-center gap-1.5">
                        <span className="text-sm text-gray-200 light:text-gray-800">{row.keyword}</span>
                        {isRestrictedRow(row) && <RestrictedBadge />}
                        {row.frozen && <PausedBadge />}
                      </div>
                      {translateToggle && (
                        translations[row.keyword]
                          ? translations[row.keyword].toLowerCase() !== row.keyword.toLowerCase() && (
                            <span className="text-[11px] text-gray-500">(en) {translations[row.keyword]}</span>
                          )
                          : <span className="h-2.5 w-16 rounded bg-white/[0.06] light:bg-black/[0.05] animate-pulse" />
                      )}
                    </div>
                  </div>
                </td>
                {row.loading ? (
                  visibleColDefs.map((col) => (
                    <td key={col.key} className="px-4 py-3.5">
                      <div className="h-3 w-10 rounded bg-white/[0.06] light:bg-black/[0.05] animate-pulse" />
                    </td>
                  ))
                ) : (
                  visibleColDefs.map((col) => (
                    <td key={col.key} className="px-4 py-3.5">
                      {renderCell(col.key, row)}
                    </td>
                  ))
                )}
                {/* Opaque so scrolled columns pass under it; the overlay
                    repeats the row's own highlight/hover tint on top. */}
                <td className="sticky right-0 pl-3 pr-4 py-3.5 bg-[#141417] light:bg-white">
                  <span
                    aria-hidden="true"
                    className={`pointer-events-none absolute inset-0 transition-colors ${inspected ? "bg-indigo-500/[0.08] light:bg-indigo-50/70" : "group-hover:bg-white/[0.02] light:group-hover:bg-black/[0.02]"}`}
                  />
                  <div className={`relative flex items-center gap-1.5 transition-opacity ${tourDetails || inspected ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`}>
                    {onInspect ? (
                      <button
                        ref={tourDetails ? detailsButtonRef : undefined}
                        onClick={() => onInspect(row.keyword, true)}
                        title="Results, long tail and performance for this keyword"
                        className={`relative flex items-center gap-1 rounded px-2 py-1 text-[10px] font-medium bg-indigo-500/15 light:bg-indigo-50 text-indigo-300 light:text-indigo-700 hover:bg-indigo-500/25 light:hover:bg-indigo-100 hover:text-white light:hover:text-indigo-900 transition-colors whitespace-nowrap ${
                          tourDetails ? "ring-1 ring-indigo-400/70 text-white light:text-indigo-900" : ""
                        }`}
                      >
                        {tourDetails && <TourPulse />}
                        <DocumentMagnifyingGlassIcon className="size-3" />
                        Details
                      </button>
                    ) : (
                      <Link
                        href={`/dashboard/keywords/inspector?${new URLSearchParams({ term: row.keyword, store, country: country.toLowerCase() })}`}
                        title="Open in Keyword Inspector"
                        className="flex items-center gap-1 rounded px-2 py-1 text-[10px] font-medium bg-indigo-500/15 light:bg-indigo-50 text-indigo-300 light:text-indigo-700 hover:bg-indigo-500/25 light:hover:bg-indigo-100 hover:text-white light:hover:text-indigo-900 transition-colors whitespace-nowrap"
                      >
                        <DocumentMagnifyingGlassIcon className="size-3" />
                        Inspect
                      </Link>
                    )}
                    <button
                      onClick={() => onRemoveKeyword(row.keyword)}
                      title="Stop tracking this keyword"
                      className="rounded px-2 py-1 text-[10px] font-medium bg-[#0a0a0c] light:bg-gray-100 text-gray-400 light:text-gray-700 hover:text-red-400 light:hover:text-red-600 transition-colors whitespace-nowrap"
                    >
                      Remove
                    </button>
                  </div>
                </td>
              </tr>
              );
            })}
          </tbody>
        </table>

        {displayed.length === 0 && (
          <div className="py-16 text-center">
            <MagnifyingGlassIcon className="size-8 text-gray-700 light:text-gray-300 mx-auto mb-3" />
            <p className="text-sm text-gray-600 light:text-gray-400">
              {keywordLists?.state.activeList && keywords.length === 0
                ? "This list is empty. Add keywords above, or select tracked keywords in All keywords and use Add to list."
                : "No keywords yet — add some above."}
            </p>
          </div>
        )}
      </div>

      {/* Footer */}
      {displayed.length > 0 && (
        <div className="flex items-center justify-between px-4 py-2.5 border-t border-white/[0.07] light:border-black/[0.08]">
          <span className="text-xs text-gray-600 light:text-gray-400">
            {displayed.length} keyword{displayed.length !== 1 ? "s" : ""}
          </span>
          {pageCount > 1 && (
            <div className="flex items-center gap-3">
              <button
                onClick={() => setPage(safePage - 1)}
                disabled={safePage === 0}
                className="text-xs font-medium text-gray-400 light:text-gray-600 hover:text-white light:hover:text-gray-900 disabled:opacity-30 disabled:hover:text-gray-400 light:hover:text-gray-600 transition-colors"
              >
                ‹ Prev
              </button>
              <span className="text-xs text-gray-600 light:text-gray-400 tabular-nums">Page {safePage + 1} of {pageCount}</span>
              <button
                onClick={() => setPage(safePage + 1)}
                disabled={safePage >= pageCount - 1}
                className="text-xs font-medium text-gray-400 light:text-gray-600 hover:text-white light:hover:text-gray-900 disabled:opacity-30 disabled:hover:text-gray-400 light:hover:text-gray-600 transition-colors"
              >
                Next ›
              </button>
            </div>
          )}
        </div>
      )}

      <SelectionActionBar
        count={selected.size}
        total={displayed.length}
        onClear={() => setSelected(new Set())}
        onCopy={handleCopySelected}
        onStar={() => onStarSelected(selectedTerms)}
        onExport={handleExportSelected}
        onDelete={handleRemoveSelected}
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

      {pendingBulkAdd && (
        <BulkAddConfirmDialog
          count={pendingBulkAdd.length}
          onCancel={() => setPendingBulkAdd(null)}
          onConfirm={confirmBulkAdd}
        />
      )}

      {volumeHistoryKeyword && (
        <VolumeHistoryPanel
          term={volumeHistoryKeyword}
          store={store}
          country={country}
          onClose={() => setVolumeHistoryKeyword(null)}
        />
      )}
    </div>
  );
}
