"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { MagnifyingGlassIcon, ArrowTrendingUpIcon, ChevronDownIcon, ChevronUpIcon, ExclamationTriangleIcon, InformationCircleIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { AppHeader } from "@/features/aso/AppHeader";
import { useActiveApp, useActiveAppResolving, ActiveAppLoading } from "@/features/dashboard/ActiveAppContext";
import { useWorkspaceId } from "@/features/dashboard/WorkspaceContext";
import { useNavigationGuard } from "@/features/dashboard/NavigationGuardContext";
import { usePlanSlug } from "@/features/dashboard/PlanContext";
import { isPlanAtLeast } from "@/features/subscription/planTiers";
import { useDockedInspector, InspectorSplit } from "@/features/aso/keywords/inspector/InspectorSplit";
import { canUseInspector } from "@/features/aso/keywords/inspector/limits";
import { fetchLiveSearchResults, resolveIpadOnlyClient } from "@/features/aso/keywords/research/liveSearch";
import { PlanLimitMessage } from "@/features/subscription/PlanLimitMessage";
import { FeatureLocked } from "@/features/subscription/FeatureLocked";
import { CardHeader } from "@/features/dashboard/CardHeader";
import { usePersistedOpen } from "@/features/dashboard/usePersistedOpen";
import { PerformanceTable } from "./PerformanceTable";
import { useKeywordLists } from "@/features/aso/keywords/lists/useKeywordLists";
import type { KeywordList } from "@/features/aso/keywords/lists/types";
import { normalizeTerm } from "@/libs/keyword-term";
import { RelevancyLimitBanner, useRelevancyPoolExhausted } from "@/features/aso/keywords/RelevancyLimitBanner";
import { CompetitorsStrip } from "./CompetitorsStrip";
import { exportPerformanceReport } from "./exportReport";
import { VisibilityScoreChart, LockedVisibilityPreview, type ChartApp } from "./VisibilityScoreChart";
import { useCoalescedFetch, postJson } from "./useCoalescedFetch";
import { VolumeHistoryPanel } from "./VolumeHistoryPanel";
import { RankHistoryPanel } from "./RankHistoryPanel";
import { DownloadsHistoryPanel } from "./DownloadsHistoryPanel";
import {
  DEFAULT_FILTERS, wordCount,
  type Filters, type PerformanceKeyword, type TermSnapshot, type VisibilityHistoryResult,
} from "./types";
import { getStarred, toggleStarred, starTerms } from "@/libs/starred-keywords";
import type { SavedKeyword } from "@/app/api/keywords/list/route";
import type { DownloadsConnection, Keyword } from "@/features/aso/keywords/research/types";
import type { TrackedRowRefresh } from "@/app/api/keywords/inspect/route";
import type { PerformanceSnapshotResult } from "@/app/api/keywords/performance-snapshots/route";
import type { PerformanceReportResult } from "@/app/api/keywords/performance-report/route";
import type { MonthCoverage } from "@/app/api/keywords/month-coverage/route";
import type { CompetitorApp } from "@/features/aso/keywords/research/ManageCompetitorsModal";

// Caps how many automatic background retries a stuck ("Unknown" rank)
// keyword gets before we stop nagging Apple/Google for it — a genuinely
// gone/renamed keyword would otherwise get retried forever.
const MAX_AUTO_RETRIES = 5;

// See monthCoverage in the component.
const COVERAGE_POLL_MS = 5 * 60 * 1000;
// UTC, matching the month key the Export Report's tabs and the server use.
const CURRENT_MONTH_NAME = new Intl.DateTimeFormat("en", { month: "long", timeZone: "UTC" });
const AUTO_RETRY_INTERVAL_MS = 2 * 60 * 1000;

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

export default function KeywordPerformancePage() {
  const activeApp = useActiveApp();
  const workspaceId = useWorkspaceId();
  const planSlug = usePlanSlug();
  const isLocked = !isPlanAtLeast(planSlug, "free");
  const translateLocked = !isPlanAtLeast(planSlug, "free");
  // Below Pro sees its own Search Visibility line; competitor lines need Pro.
  const competitorLinesLocked = !isPlanAtLeast(planSlug, "pro");
  // Free doesn't get the Search Visibility chart at all (not even its own line).
  const visibilityLocked = planSlug === "free";
  const [keywords, setKeywords] = useState<PerformanceKeyword[]>([]);
  // No Relevancy/Opportunity columns here, so no "Limit" badges to go by:
  // ask the usage instead, so a used-up pool is explained on this page too.
  const relevancyPoolExhausted = useRelevancyPoolExhausted(workspaceId);
  const [relevancyLimitDismissed, setRelevancyLimitDismissed] = useState(false);
  const [competitors, setCompetitors] = useState<CompetitorApp[]>([]);
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [translateToggle, setTranslateToggle] = useState(false);
  const [snapshots, setSnapshots] = useState<Record<string, TermSnapshot>>({});
  const [snapshotsLoading, setSnapshotsLoading] = useState(false);
  // Distinct from snapshotsLoading: stays false until the very first fetch
  // resolves, so the "stuck"/unranked count below doesn't treat the empty
  // initial snapshots state as every keyword having failed to rank.
  const [snapshotsLoadedOnce, setSnapshotsLoadedOnce] = useState(false);
  // Only surfaces the spinner if a snapshots fetch is still running after a
  // beat — this data's usually cached and resolves near-instantly, so
  // showing it unconditionally just flashes a dot on and off every load.
  const [showSnapshotsLoading, setShowSnapshotsLoading] = useState(false);
  useEffect(() => {
    if (!snapshotsLoading) { setShowSnapshotsLoading(false); return; }
    const t = setTimeout(() => setShowSnapshotsLoading(true), 300);
    return () => clearTimeout(t);
  }, [snapshotsLoading]);
  // People who live in the table can close the chart once and keep it closed.
  const [chartOpen, toggleChart] = usePersistedOpen("performance:visibility-chart-open");
  const [visibility, setVisibility] = useState<VisibilityHistoryResult>({});
  const [visibilityLoading, setVisibilityLoading] = useState(false);
  // The same side pane as Keyword Research (Inspector, Long Tail,
  // Performance), opened from a row's Details button or a row click.
  const inspector = useDockedInspector(activeApp, !canUseInspector(planSlug));
  const [volumeHistoryTerm, setVolumeHistoryTerm] = useState<string | null>(null);
  const [rankHistory, setRankHistory] = useState<{ term: string; storeId: string } | null>(null);
  const [downloadsHistoryTerm, setDownloadsHistoryTerm] = useState<string | null>(null);
  const [downloadsConnection, setDownloadsConnection] = useState<DownloadsConnection | undefined>(undefined);
  // Counts in-flight adds (fast metrics → Supabase save) — keeps the Add
  // button in a loading state until the keyword is actually persisted, so
  // users don't refresh mid-add and lose it.
  const [pendingAdds, setPendingAdds] = useState(0);
  // Lowercased terms some handleAddKeywords call is adding right now.
  const addingTermsRef = useRef<Set<string>>(new Set());
  const [saveError, setSaveError] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  // Keyword lists, shared with Keyword Research (same lists, same open list
  // per app). Pro and up; Free sees a locked selector.
  const listsLocked = !isPlanAtLeast(planSlug, "pro");
  const keywordLists = useKeywordLists(activeApp, workspaceId, setSaveError, !listsLocked);
  const { setGuardMessage } = useNavigationGuard();
  useEffect(() => {
    setGuardMessage(pendingAdds > 0 ? "A keyword is still being added. Leaving now may lose it." : null);
    return () => setGuardMessage(null);
  }, [pendingAdds, setGuardMessage]);

  // Competitors are shared with the Research tab — same app, same comparison
  // set — and persisted server-side in app_competitors (not localStorage) so
  // the workspace's plan limit can actually be enforced.
  const competitorsAppId = useRef<string | undefined>(undefined);

  useEffect(() => {
    competitorsAppId.current = undefined;
    const key = activeApp?.id ?? activeApp?.bundle_id;
    if (!key || isLocked) return;
    const params = activeApp?.id
      ? new URLSearchParams({ appId: activeApp.id })
      : new URLSearchParams({
          workspaceId: workspaceId ?? "",
          bundleId: activeApp?.bundle_id ?? "",
          store: activeApp?.store ?? "ios",
          country: activeApp?.country ?? "us",
        });
    let cancelled = false;
    fetch(`/api/competitors?${params}`)
      .then((r) => r.json())
      .then((data: { appId: string | null; competitors: CompetitorApp[] }) => {
        if (cancelled) return;
        competitorsAppId.current = data.appId ?? undefined;
        setCompetitors(data.competitors ?? []);
      })
      .catch(() => { if (!cancelled) setCompetitors([]); });
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeApp?.id, activeApp?.bundle_id, isLocked]);

  async function handleCompetitorsChange(updated: CompetitorApp[]) {
    const previous = competitors;
    setCompetitors(updated);

    const additions = updated.filter((u) => !previous.some((p) => p.storeId === u.storeId));
    const removals = previous.filter((p) => !updated.some((u) => u.storeId === p.storeId));

    // Awaited so a swap's removal frees the slot before its addition is checked
    // against the plan limit.
    if (competitorsAppId.current) {
      await Promise.all(
        removals.map((removed) =>
          fetch("/api/competitors", {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ appId: competitorsAppId.current, storeId: removed.storeId }),
          }).catch(() => {})
        )
      );
    }

    for (const added of additions) {
      const res = await fetch("/api/competitors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId,
          appId: competitorsAppId.current,
          bundleId: activeApp?.bundle_id,
          storeId: activeApp?.store_id,
          appName: activeApp?.name,
          iconUrl: activeApp?.icon_url ?? undefined,
          store: activeApp?.store,
          country: activeApp?.country,
          competitor: added,
        }),
      }).catch(() => null);

      if (!res || !res.ok) {
        const body: { error?: string } = res ? await res.json().catch(() => ({})) : {};
        setSaveError(body.error ?? "Couldn't save this competitor.");
        setCompetitors((prev) => prev.filter((c) => c.storeId !== added.storeId));
        continue;
      }

      const data: { appId: string } = await res.json();
      competitorsAppId.current = data.appId;
    }
  }

  // Tracked keywords are shared with Research — this view is a different lens
  // on the same pool. Keyed on bundle_id rather than the internal id: a
  // previewed-but-not-yet-tracked app never gets an `id` from
  // ActiveAppContext, so gating on it would skip loading entirely and make a
  // refresh look like the add never saved, even though it did.
  const loadedAppId = useRef<string | undefined>(undefined);

  // silent: true for the mount-time backfill of metrics on already-tracked
  // keywords (index.tsx:204) — that's not a user-initiated add, so it
  // shouldn't flip the "+Add" button into its spinner state or warn on
  // navigation away, both of which are about *this* add completing.
  // Adds from the page's controls also go into the open list, if any. The
  // mount-time backfill calls handleAddKeywords directly so it never does.
  function handleUserAddKeywords(terms: string[]) {
    const listId = keywordLists.activeList?.id;
    if (listId) {
      const tracked = new Set(keywords.map((k) => normalizeTerm(k.term)));
      const already = terms.map(normalizeTerm).filter((t) => t && tracked.has(t));
      if (already.length) keywordLists.addTerms(listId, already);
    }
    return handleAddKeywords(terms, { listId });
  }

  async function handleAddKeywords(newTerms: string[], { silent = false, listId }: { silent?: boolean; listId?: string } = {}) {
    // Skips terms already in the table or still being added by another
    // call. The ref, not `keywords`: the mount-time backfill calls this from
    // a stale closure, and a term mid-add has no row until its reserve
    // returns, so a second add in that window would show it twice.
    const existing = new Set(keywords.filter((k) => !k.loading).map((k) => k.term.toLowerCase()));
    const fresh = [...new Map(
      newTerms
        .filter((t) => !existing.has(t.toLowerCase()) && !addingTermsRef.current.has(t.toLowerCase()))
        .map((t) => [t.toLowerCase(), t])
    ).values()];
    if (!fresh.length) return;
    newTerms = fresh;
    const claimed = newTerms.map((t) => t.toLowerCase());
    claimed.forEach((t) => addingTermsRef.current.add(t));
    const release = () => claimed.forEach((t) => addingTermsRef.current.delete(t));

    const store = activeApp?.store ?? "ios";
    const country = activeApp?.country ?? "us";

    if (!silent) setPendingAdds((n) => n + 1);

    // Reserve the keyword(s) server-side before showing anything — this is
    // what actually creates/links the app row, so a plan-limit rejection
    // (e.g. this app can't be tracked because the workspace's app limit is
    // already used) surfaces before a row ever appears, instead of one
    // flashing in with real metrics and then vanishing.
    if (workspaceId) {
      const reserveRes = await fetch("/api/keywords/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          terms: newTerms,
          workspaceId,
          appId: activeApp?.id,
          bundleId: activeApp?.bundle_id,
          storeId: activeApp?.store_id,
          appName: activeApp?.name,
          iconUrl: activeApp?.icon_url ?? undefined,
          store,
          country,
        }),
      }).catch(() => null);

      if (reserveRes && !reserveRes.ok) {
        const body: { error?: string } = await reserveRes.json().catch(() => ({}));
        setSaveError(body.error ?? "Couldn't save this keyword.");
        if (!silent) setPendingAdds((n) => n - 1);
        release();
        return;
      }
      // Tracked now, so the list can take them.
      if (listId) keywordLists.addTerms(listId, newTerms);
    }

    const starred = getStarred(activeApp?.id ?? activeApp?.store_id ?? "");
    setKeywords((prev) => [
      ...newTerms.map((term) => ({ term, volume: 0, rank: null, starred: starred.has(term.toLowerCase()), loading: true })),
      ...prev,
    ]);

    const params = new URLSearchParams({
      // Percent-encode each term before joining — a keyword containing a
      // literal comma would otherwise be indistinguishable from the
      // between-terms delimiter and get split in two server-side (see the
      // matching decode in /api/keywords/metrics).
      terms: newTerms.map(encodeURIComponent).join(","),
      store,
      country,
      appName: activeApp?.name ?? "",
      storeId: activeApp?.store_id ?? "",
      // Performance only ever reads volume/rank — skip the slow LLM relevancy
      // pass entirely rather than computing values nothing here displays.
      fast: "1",
      ...(activeApp?.id ? { appId: activeApp.id } : {}),
    });

    try {
      const res = await fetch(`/api/keywords/metrics?${params}`);
      const data: Record<string, { volume: number; rank: number | null; diff?: number; chance?: number; opportunity?: number | null; results?: number | null }> = await res.json();

      setKeywords((prev) =>
        prev.map((k) => {
          if (!k.loading || !newTerms.includes(k.term)) return k;
          const m = data[k.term];
          return m
            ? { ...k, volume: m.volume, rank: m.rank, diff: m.diff, chance: m.chance, opportunity: m.opportunity, results: m.results, loading: false }
            : { ...k, loading: false };
        })
      );

      if (workspaceId) {
        const saveRes = await fetch("/api/keywords/save", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            terms: newTerms,
            workspaceId,
            metrics: data,
            appId: activeApp?.id,
            bundleId: activeApp?.bundle_id,
            storeId: activeApp?.store_id,
            appName: activeApp?.name,
            iconUrl: activeApp?.icon_url ?? undefined,
            store,
            country,
          }),
        });

        // A non-OK response means the save was rejected server-side (e.g.
        // this app can't be tracked because the workspace's plan app limit
        // is already used) — pull the keyword back out instead of leaving it
        // showing as successfully added.
        if (!saveRes.ok) {
          const body: { error?: string } = await saveRes.json().catch(() => ({}));
          setSaveError(body.error ?? "Couldn't save this keyword.");
          setKeywords((prev) => prev.filter((k) => !newTerms.includes(k.term)));
          return;
        }
      }

      // Quietly back-fill a rank for each newly tracked keyword — same one
      // request a user would've made by hand via the per-row Live Search button,
      // just automatic. Not awaited so it doesn't hold up the Add button.
      // iOS is skipped here: the metrics fetch above already ran its own iTunes
      // search and wrote today's rankings on success, so firing a second,
      // separate iTunes call right after would just double the request volume
      // against Apple's rate limit for no new information. Android's metrics
      // fetch also persists rankings now (fetchAndroidMetrics), but only for
      // apps that actually appear in the top-250 results — this call passes
      // trackedApp so a rank outside that window still gets a "checked, not
      // found" row instead of staying indistinguishable from "never checked".
      if (store === "android") {
        runLiveSearchInBackground(newTerms, store, country);
      }
    } catch {
      setKeywords((prev) =>
        prev.map((k) => (k.loading && newTerms.includes(k.term) ? { ...k, loading: false } : k))
      );
    } finally {
      if (!silent) setPendingAdds((n) => n - 1);
      release();
    }
  }

  // Loads this app's tracked keywords once per app (loadedAppId, above), then
  // backfills metrics for any that have none. Declared after handleAddKeywords,
  // which it calls.
  useEffect(() => {
    const key = activeApp?.id ?? activeApp?.bundle_id;
    if (!key || isLocked || loadedAppId.current === key) return;
    loadedAppId.current = key;
    setKeywords([]);
    setDownloadsConnection(undefined);
    const params = activeApp?.id
      ? new URLSearchParams({ appId: activeApp.id })
      : new URLSearchParams({
          workspaceId: workspaceId ?? "",
          bundleId: activeApp?.bundle_id ?? "",
          store: activeApp?.store ?? "ios",
          country: activeApp?.country ?? "us",
        });
    // A late response for the previous app must not land here: it would
    // show that app's keywords and backfill metrics for them under this one.
    let cancelled = false, settled = false;
    fetch(`/api/keywords/list?${params}`)
      .then((r) => r.json())
      .then(({ keywords: savedRaw, downloadsConnection: dc }: { keywords: SavedKeyword[]; downloadsConnection?: DownloadsConnection }) => {
        if (cancelled) return;
        setDownloadsConnection(dc);
        if (!savedRaw?.length) return;
        // Distinct keyword rows can carry the same displayed term (e.g. a
        // stray duplicate created before normalization was tightened) —
        // collapse those here so callers relying on term as a unique key
        // (e.g. table row keys) don't choke on duplicates.
        const seen = new Set<string>();
        const saved = savedRaw.filter((s) => {
          const key = s.term.toLowerCase();
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
        const withMetrics = saved.filter((s) => s.hasCachedMetrics);
        const needsMetrics = saved.filter((s) => !s.hasCachedMetrics).map((s) => s.term);

        // Set cached keywords immediately — these are complete, no loading state.
        // Keywords without cached metrics go through handleAddKeywords instead of
        // being included here: it's the one that creates their loading placeholder
        // rows, so setting them here too would double them up (handleAddKeywords
        // reads keywords state from its own closure, not this callback's, so it
        // can't tell they were already added a moment ago).
        const starred = getStarred(activeApp?.id ?? activeApp?.store_id ?? "");
        setKeywords(
          withMetrics.map((s) => ({
            term: s.term,
            volume: s.volume,
            rank: s.rank,
            starred: starred.has(s.term.toLowerCase()),
            loading: false,
            estimatedDownloads: s.estimatedDownloads,
            diff: s.diff,
            chance: s.chance,
            opportunity: s.opportunity,
            relevancy: s.relevancy,
            results: s.results,
            frozen: s.frozen,
          }))
        );
        if (needsMetrics.length) handleAddKeywords(needsMetrics, { silent: true });
      })
      .catch(() => {})
      .finally(() => { settled = true; });
    // Dropped before it landed (app switched, or the dev double-run): let the
    // next run for this app load again instead of skipping it as loaded.
    return () => { cancelled = true; if (!settled) loadedAppId.current = undefined; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeApp?.id, activeApp?.bundle_id, isLocked]);

  // trackedApp identifies which app's rank to record a "checked, not found"
  // marker for when it's absent from a search's results — omitted when the
  // app has no store_id yet (previewed but not fully tracked), matching what
  // "unranked" already means elsewhere in this file (falls back to "").
  const trackedApp = activeApp?.store_id
    ? { id: activeApp.store_id, name: activeApp.name ?? "", icon: activeApp.icon_url ?? "" }
    : undefined;

  async function runLiveSearchInBackground(terms: string[], store: "ios" | "android", country: string) {
    // Spacing between calls is enforced centrally in liveSearch.ts (shared
    // across every caller app-wide), so this just fires them in order.
    // iPad-only apps rank against iPad search (see TrackedApp in liveSearch.ts).
    const ipadOnly = store === "ios" && await resolveIpadOnlyClient(activeApp);
    const tracked = trackedApp && { ...trackedApp, ipadOnly };
    for (const term of terms) {
      try {
        await fetchLiveSearchResults(term, store, country, tracked);
        // Refresh after each term (not just once at the end) so a keyword
        // that resolves early in a long batch drops off "N unranked"
        // immediately instead of the count sitting frozen until every term
        // in the batch has been attempted.
        setSnapshotsRefreshKey((k) => k + 1);
      } catch (err) {
        console.warn(`Live search failed for "${term}" — rank will stay "Unknown" until retried`, err);
      }
    }
  }

  // Manual escape hatch: forces an immediate retry for everything stuck on
  // "Unknown", bypassing the periodic auto-retry cadence/cap below, for a
  // user who doesn't want to wait for the next automatic pass.
  const [refetchingRanks, setRefetchingRanks] = useState(false);
  const refetchingRanksRef = useRef(refetchingRanks);
  useEffect(() => { refetchingRanksRef.current = refetchingRanks; }, [refetchingRanks]);
  const stuckTerms = useMemo(
    () => snapshotsLoadedOnce
      ? keywords.filter((k) => !k.loading && !snapshots[k.term]?.rankLatestDate).map((k) => k.term)
      : [],
    [keywords, snapshots, snapshotsLoadedOnce]
  );
  const stuckTermsRef = useRef(stuckTerms);
  useEffect(() => { stuckTermsRef.current = stuckTerms; }, [stuckTerms]);

  async function handleRefetchRanks() {
    if (!stuckTerms.length || refetchingRanks) return;
    setRefetchingRanks(true);
    try {
      await runLiveSearchInBackground(stuckTerms, activeApp?.store ?? "ios", activeApp?.country ?? "us");
    } finally {
      setRefetchingRanks(false);
    }
  }

  function handleToggleStar(term: string) {
    const appId = activeApp?.id ?? activeApp?.store_id ?? "";
    const nowStarred = toggleStarred(appId, term);
    setKeywords((prev) => prev.map((k) => (k.term === term ? { ...k, starred: nowStarred } : k)));
  }

  function handleStarSelected(terms: string[]) {
    const appId = activeApp?.id ?? activeApp?.store_id ?? "";
    starTerms(appId, terms);
    const termSet = new Set(terms.map((t) => t.toLowerCase()));
    setKeywords((prev) => prev.map((k) => termSet.has(k.term.toLowerCase()) ? { ...k, starred: true } : k));
  }

  function persistRemoval(terms: string[]) {
    if (!terms.length || (!activeApp?.id && !activeApp?.bundle_id)) return;
    fetch("/api/keywords/remove", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        terms,
        appId: activeApp?.id,
        workspaceId: workspaceId,
        bundleId: activeApp?.bundle_id,
        store: activeApp?.store,
        country: activeApp?.country,
      }),
    }).catch(() => {});
  }

  function handleRemoveKeyword(term: string) {
    setKeywords((prev) => prev.filter((k) => k.term !== term));
    keywordLists.forgetTerms([term]);
    persistRemoval([term]);
  }

  function handleRemoveSelected(terms: string[]) {
    const removedSet = new Set(terms.map((t) => t.toLowerCase()));
    setKeywords((prev) => prev.filter((k) => !removedSet.has(k.term.toLowerCase())));
    keywordLists.forgetTerms(terms);
    persistRemoval(terms);
  }

  // The Inspector's "add as competitor" button saves directly via
  // /api/competitors (it doesn't go through handleCompetitorsChange), so
  // mirror the addition here to keep this page's competitor list in sync
  // without a reload.
  function handleCompetitorAdded(competitor: CompetitorApp) {
    setCompetitors((prev) =>
      prev.some((c) => c.storeId === competitor.storeId) ? prev : [...prev, competitor]
    );
  }

  // An inspection rewrites the tracked row with fresh numbers and records
  // today's rank, so pick both up: the row here, the snapshots via a reload.
  function handleRowRefreshed(term: string, row: TrackedRowRefresh) {
    setKeywords((prev) => prev.map((k) => k.term.toLowerCase() === term ? { ...k, ...row } : k));
    setSnapshotsRefreshKey((k) => k + 1);
  }

  // The pane reads Keyword Research's row shape (Performance tab, chance).
  const paneKeywords: Keyword[] = useMemo(() => keywords.map((k) => ({
    keyword: k.term,
    volume: k.volume,
    diff: k.diff ?? 0,
    chance: k.chance ?? 0,
    opportunity: k.opportunity,
    relevancy: k.relevancy,
    rank: k.rank,
    results: k.results,
    starred: k.starred,
    loading: k.loading,
    frozen: k.frozen,
    estimatedDownloads: k.estimatedDownloads,
  })), [keywords]);
  const paneTrackedTerms = useMemo(() => new Set(keywords.map((k) => k.term.toLowerCase())), [keywords]);

  // Prev vs Latest performance: the two most recent real Volume/Rank snapshots
  // we have for each keyword, whatever dates those happen to be — snapshots
  // land irregularly, so comparing two user-picked calendar dates mostly
  // returns gaps. Refetched whenever the tracked-keyword set changes.
  // Each term is percent-encoded before joining — one containing a literal
  // comma would otherwise be indistinguishable from the between-terms
  // delimiter. Callers decode it back to an array before sending.
  const trackedTerms = useMemo(
    () => keywords.filter((k) => !k.loading).map((k) => k.term).sort().map(encodeURIComponent).join(","),
    [keywords]
  );

  // The Search Visibility chart's terms: the open keyword list's, else all.
  const chartListTerms = keywordLists.activeList?.terms;
  const chartTerms = useMemo(() => {
    if (!chartListTerms) return trackedTerms;
    const inList = new Set(chartListTerms);
    return keywords
      .filter((k) => !k.loading && inList.has(normalizeTerm(k.term)))
      .map((k) => k.term).sort().map(encodeURIComponent).join(",");
  }, [trackedTerms, chartListTerms, keywords]);

  // "Export Report": full month-by-month volume/rank history (not just
  // prev-vs-latest) for every tracked keyword, as an Excel workbook.
  const [exportingReport, setExportingReport] = useState(false);
  async function handleExportReport() {
    if (!activeApp || !trackedTerms || exportingReport) return;
    setExportingReport(true);
    try {
      const terms = keywords.filter((k) => !k.loading).map((k) => k.term).sort();
      // POST with terms in the body, not a query string — tracked-keyword
      // count is uncapped on every paid plan (20260721000001_unlimited_paid_
      // keywords.sql), and a query string carrying thousands of keywords
      // blows past request-line/header size limits well before it blows
      // past anything about actual keyword volume (verified: a GET here
      // started failing outright somewhere between 800-1000 real keywords).
      const res = await fetch("/api/keywords/performance-report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          terms,
          store: activeApp.store ?? "ios",
          country: activeApp.country ?? "us",
          storeId: activeApp.store_id ?? "",
          appId: activeApp.id ?? "",
        }),
      });
      if (!res.ok) throw new Error("Export failed");
      const data: PerformanceReportResult & { _catchingUp?: string[]; _downloadsAccess?: boolean } = await res.json();
      await exportPerformanceReport(activeApp.name, terms, data, planSlug, activeApp.created_at, data._downloadsAccess, activeApp.store);

      // A handful of keywords had nothing for this month yet at the moment
      // of export — they're being filled in behind the scenes now, kept in
      // plain, non-technical terms for the user.
      // Same "X of Y so far" framing as the progress line by the Export
      // button (monthCoverage below): a count of what's still missing reads
      // like a failure, when it's really the normal start-of-month fill.
      const missing = data._catchingUp?.length ?? 0;
      const monthName = CURRENT_MONTH_NAME.format(new Date());
      setExportNotice(
        missing
          ? `${monthName} data so far: ${terms.length - missing} of ${terms.length} keywords. The rest fill in over the next day, so export again later for the full month.`
          : null
      );
    } catch {
      setSaveError("Couldn't export the report. Try again in a moment.");
    } finally {
      setExportingReport(false);
      setCoverageRefreshKey((k) => k + 1);
    }
  }

  // How many tracked keywords already have this month's reading, shown by
  // the Export button so users see the current-month tab is still filling
  // before they download it, not after. A keyword gets this month's reading
  // at its next store-worker refresh (daily on Pro and above, weekly on
  // Free/Basic), so this is normal for the first days of each month.
  // Re-checked every few minutes while incomplete and after each export,
  // since the export's own catch-up pass fills some in. Only with a
  // store_id, same as performance-report's catchingUp list. Stored with the
  // app + term set it was fetched for, so switching apps never shows the
  // previous app's count while the new one loads.
  const coverageKey = activeApp?.store_id && trackedTerms && !isLocked
    ? `${activeApp.store_id}|${activeApp.store}|${activeApp.country}|${trackedTerms}`
    : null;
  const [coverageResult, setCoverageResult] = useState<{ key: string; data: MonthCoverage | null } | null>(null);
  const [coverageRefreshKey, setCoverageRefreshKey] = useState(0);
  const monthCoverage = coverageKey && coverageResult?.key === coverageKey ? coverageResult.data : null;
  const coverageIncomplete = !!monthCoverage && monthCoverage.covered < monthCoverage.total;

  useEffect(() => {
    if (!coverageKey || !activeApp || !trackedTerms) return;
    let cancelled = false;
    fetch("/api/keywords/month-coverage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        terms: trackedTerms.split(",").map(decodeURIComponent),
        store: activeApp.store ?? "ios",
        country: activeApp.country ?? "us",
      }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: MonthCoverage | null) => { if (!cancelled) setCoverageResult({ key: coverageKey, data }); })
      .catch(() => { if (!cancelled) setCoverageResult({ key: coverageKey, data: null }); });
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- coverageKey already captures the activeApp fields read here
  }, [coverageKey, coverageRefreshKey]);

  useEffect(() => {
    if (!coverageIncomplete) return;
    const t = setInterval(() => setCoverageRefreshKey((k) => k + 1), COVERAGE_POLL_MS);
    return () => clearInterval(t);
  }, [coverageIncomplete]);

  // Bumped after the Inspector refreshes a row, so a freshly recorded rank
  // shows up without the user having to leave and re-enter the page.
  const [snapshotsRefreshKey, setSnapshotsRefreshKey] = useState(0);

  // POST: 800+ terms in a query string overflow the URL limit. A failed
  // load keeps what's on screen and doesn't count as loaded: treating it as
  // "no keyword has a rank" would queue a Live Search for every keyword.
  const competitorIdsKey = competitors.map((c) => c.storeId).join(",");
  useCoalescedFetch<PerformanceSnapshotResult>({
    enabled: !!activeApp && !!trackedTerms && !isLocked,
    scope: [activeApp?.id, activeApp?.store, activeApp?.country, activeApp?.store_id, trackedTerms, competitorIdsKey].join("|"),
    refreshKey: snapshotsRefreshKey,
    load: () => postJson("/api/keywords/performance-snapshots", {
      terms: trackedTerms.split(",").map(decodeURIComponent),
      store: activeApp?.store ?? "ios",
      country: activeApp?.country ?? "us",
      storeId: activeApp?.store_id ?? "",
      competitorIds: competitorIdsKey ? competitorIdsKey.split(",") : [],
    }),
    onData: (data) => {
      setSnapshots(data);
      setSnapshotsLoadedOnce(true);
    },
    onLoading: setSnapshotsLoading,
  });

  // Keywords with no rank history at all (rankLatestDate null) never got a
  // successful Live Search. Rather than requiring the user to notice "N
  // unranked" and click Refetch, retry those automatically — capped per
  // "<appId>:<term>" pair (autoRetryCountRef) so a genuinely gone/renamed
  // keyword doesn't get hammered forever. Every retry still goes through the
  // same shared rate-limited queue (liveSearch.ts) as the manual button and
  // every other caller, so this adds retries over time rather than extra
  // concurrent load.
  const autoRetryCountRef = useRef<Map<string, number>>(new Map());

  function attemptAutoRetry(appId: string, store: string | null | undefined, country: string | null | undefined) {
    if (refetchingRanksRef.current) return;
    const eligible = stuckTermsRef.current.filter(
      (term) => (autoRetryCountRef.current.get(`${appId}:${term}`) ?? 0) < MAX_AUTO_RETRIES
    );
    if (!eligible.length) return;
    eligible.forEach((term) => {
      const k = `${appId}:${term}`;
      autoRetryCountRef.current.set(k, (autoRetryCountRef.current.get(k) ?? 0) + 1);
    });
    runLiveSearchInBackground(eligible, (store as "ios" | "android" | undefined) ?? "ios", country ?? "us");
  }

  // Fires a retry pass as soon as the real stuck-term set is known (e.g. once
  // performance-snapshots finishes loading) or changes (e.g. shrinks after a
  // successful retry). Reacting to the actual data — instead of a blind
  // fixed-delay timer — avoids racing ahead of the snapshots fetch above and
  // finding nothing to do.
  const stuckKey = stuckTerms.join(",");
  useEffect(() => {
    const key = activeApp?.id ?? activeApp?.bundle_id;
    if (!key || isLocked || !stuckKey) return;
    attemptAutoRetry(activeApp?.id ?? "", activeApp?.store, activeApp?.country);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stuckKey, activeApp?.id, activeApp?.bundle_id, isLocked]);

  // Backstop: if a retry fails, the stuck-term set's *content* doesn't
  // change, so the reactive effect above won't fire again on its own. This
  // periodically re-attempts it for as long as the page stays open, still
  // subject to the same cap.
  useEffect(() => {
    const key = activeApp?.id ?? activeApp?.bundle_id;
    if (!key || isLocked) return;
    const appId = activeApp?.id ?? "";
    const store = activeApp?.store;
    const country = activeApp?.country;
    const interval = setInterval(() => attemptAutoRetry(appId, store, country), AUTO_RETRY_INTERVAL_MS);
    return () => clearInterval(interval);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeApp?.id, activeApp?.bundle_id, activeApp?.store, activeApp?.country, isLocked]);

  // Search Visibility: our own derived metric (estimated daily impressions from
  // real Volume x real Rank, summed across tracked keywords), not an
  // Apple/Google-reported number.
  const chartApps = useMemo<ChartApp[]>(() => {
    if (!activeApp) return [];
    const ourId = activeApp.store_id ?? activeApp.id;
    if (!ourId) return [];
    return [
      { id: ourId, name: activeApp.name, icon: activeApp.icon_url ?? "" },
      // Free doesn't request competitor visibility at all, so there's nothing to blur.
      ...(planSlug === "free" ? [] : competitors.map((c) => ({ id: c.storeId, name: c.name, icon: c.icon }))),
    ];
  }, [activeApp, competitors, planSlug]);

  // Reloads quietly as rank checks land (see useCoalescedFetch). The range
  // starts no earlier than the day the app was followed (apps.created_at, the
  // same "tracked since" the Export Report uses). Before that, the only
  // checks of its keywords are whatever other users happened to run, too
  // sparse to score fairly.
  const chartAppIdsKey = chartApps.map((a) => a.id).join(",");
  useCoalescedFetch<VisibilityHistoryResult>({
    enabled: !!activeApp && !!chartTerms && !!chartAppIdsKey && !isLocked && !visibilityLocked,
    scope: [activeApp?.store_id ?? activeApp?.id, activeApp?.store, activeApp?.country, activeApp?.created_at, chartTerms, chartAppIdsKey].join("|"),
    refreshKey: snapshotsRefreshKey,
    load: () => {
      const today = new Date();
      const from30 = new Date(today); from30.setDate(today.getDate() - 29);
      const last30 = from30.toISOString().split("T")[0];
      const trackedSince = activeApp?.created_at?.slice(0, 10);
      return postJson("/api/keywords/visibility-history", {
        terms: chartTerms.split(",").map(decodeURIComponent),
        appIds: chartAppIdsKey.split(","),
        store: activeApp?.store ?? "ios",
        country: activeApp?.country ?? "us",
        from: trackedSince && trackedSince > last30 ? trackedSince : last30,
        to: today.toISOString().split("T")[0],
      });
    },
    onData: setVisibility,
    onLoading: setVisibilityLoading,
    onFreshError: () => setVisibility({}),
  });

  // The open list narrows the table (stats, filters, export) and the Search
  // Visibility chart (chartTerms above).
  const activeList = keywordLists.activeList;
  const listKeywords = useMemo(() => {
    if (!activeList) return keywords;
    const terms = new Set(activeList.terms);
    return keywords.filter((k) => terms.has(normalizeTerm(k.term)));
  }, [keywords, activeList]);
  const trackedNormalized = new Set(keywords.map((k) => normalizeTerm(k.term)));
  const countInList = (list: KeywordList) => list.terms.filter((t) => trackedNormalized.has(t)).length;

  const filtered = useMemo(() => {
    if (!activeApp) return [];
    const q = filters.query.trim().toLowerCase();
    return listKeywords.filter((k) => {
      if (q && !k.term.toLowerCase().includes(q)) return false;
      if (k.volume < filters.volumeMin || k.volume > filters.volumeMax) return false;
      if (filters.starredOnly && !k.starred) return false;
      if (k.rank !== null && (k.rank < filters.rankMin || k.rank > filters.rankMax)) return false;

      if (filters.wordCount !== "all" && wordCount(k.term) !== filters.wordCount) return false;
      return true;
    });
  }, [listKeywords, filters, activeApp]);

  if (!activeApp) {
    return <NoAppSelected />;
  }

  if (isLocked) {
    return (
      <div className="h-full flex flex-col overflow-hidden bg-[#0e0e10] light:bg-[#f7f7f8]">
        <AppHeader app={activeApp} title="Monitor Performance" />
        <FeatureLocked
          minPlan="free"
          icon={ArrowTrendingUpIcon}
          title="Keyword Performance is a Free feature"
          description="Upgrade to Basic or above to monitor keyword rankings and visibility over time."
          benefits={[
            "Track search volume and rank for every tracked keyword",
            "See your Search Visibility trend across the last 30 days",
            "Compare performance against competitor apps",
          ]}
        />
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col overflow-hidden bg-[#0e0e10] light:bg-[#f7f7f8]">
      <AppHeader app={activeApp ?? null} title="Monitor Performance" />

      {saveError && (
        <div className="flex items-center gap-2 px-4 py-2.5 bg-red-500/10 border-b border-red-500/20 text-red-400 light:text-red-600 text-xs">
          <ExclamationTriangleIcon className="size-4 shrink-0" />
          <span className="flex-1"><PlanLimitMessage message={saveError} /></span>
          <button onClick={() => setSaveError(null)} className="shrink-0 hover:text-red-300">
            <XMarkIcon className="size-4" />
          </button>
        </div>
      )}

      {relevancyPoolExhausted && !relevancyLimitDismissed && (
        <RelevancyLimitBanner onDismiss={() => setRelevancyLimitDismissed(true)} />
      )}

      {exportNotice && (
        <div className="flex items-center gap-2 px-4 py-2.5 bg-indigo-500/10 border-b border-indigo-500/20 text-indigo-400 light:text-indigo-600 text-xs">
          <InformationCircleIcon className="size-4 shrink-0" />
          <span className="flex-1">{exportNotice}</span>
          <button onClick={() => setExportNotice(null)} className="shrink-0 hover:text-indigo-300">
            <XMarkIcon className="size-4" />
          </button>
        </div>
      )}

      <InspectorSplit
        inspector={inspector}
        trackedTerms={paneTrackedTerms}
        onTrack={handleUserAddKeywords}
        app={activeApp}
        keywords={paneKeywords}
        downloadsConnection={downloadsConnection}
        competitors={competitors}
        onCompetitorAdded={handleCompetitorAdded}
        onRowRefreshed={handleRowRefreshed}
        tourStep={null}
        onAdvanceTour={() => {}}
      >
      <div className="flex-1 min-w-0 overflow-y-auto">
        <CompetitorsStrip
          activeApp={activeApp}
          competitors={competitors}
          onCompetitorsChange={handleCompetitorsChange}
        />

        <div className="mx-6 mt-4 mb-4 rounded-xl bg-[#141417] light:bg-white overflow-hidden ring-1 ring-white/[0.06] light:ring-gray-950/[0.07] light:shadow-sm">
          <CardHeader
            title="Search Visibility"
            subtitle={keywordLists.activeList ? `Est. impressions per day · ${keywordLists.activeList.name}` : "Est. impressions per day"}
            info={`Estimated times a day your app is shown in search results, across your tracked keywords. It goes up when you rank higher, especially for keywords more people search for.${planSlug === "free" ? "" : " Add competitors to see their visibility on the same keywords and compare."}`}
            divider={chartOpen}
          >
            <button
              onClick={toggleChart}
              title={chartOpen ? "Collapse chart" : "Expand chart"}
              className="p-1 rounded text-gray-500 hover:text-white light:hover:text-gray-900 transition-colors"
            >
              {chartOpen ? <ChevronUpIcon className="size-4" /> : <ChevronDownIcon className="size-4" />}
            </button>
          </CardHeader>
          {chartOpen && (visibilityLocked ? (
            <LockedVisibilityPreview />
          ) : (
            <VisibilityScoreChart apps={chartApps} data={chartTerms ? visibility : {}} loading={visibilityLoading && !!chartTerms} competitorsLocked={competitorLinesLocked} />
          ))}
        </div>

        <PerformanceTable
          keywords={listKeywords}
          filtered={filtered}
          appName={activeApp.name}
          appIcon={activeApp.icon_url ?? ""}
          activeApp={activeApp}
          competitors={competitors}
          filters={filters}
          onFiltersChange={(patch) => setFilters((prev) => ({ ...prev, ...patch }))}
          snapshots={snapshots}
          snapshotsLoading={showSnapshotsLoading}
          adding={pendingAdds > 0}
          onAddKeywords={handleUserAddKeywords}
          onToggleStar={handleToggleStar}
          onStarSelected={handleStarSelected}
          onRemoveKeyword={handleRemoveKeyword}
          onRemoveSelected={handleRemoveSelected}
          onInspect={inspector.selectKeyword}
          inspectedKeyword={inspector.inspectedKeyword}
          onViewVolumeHistory={setVolumeHistoryTerm}
          onViewRankHistory={(term, storeId) => setRankHistory({ term, storeId })}
          onViewDownloadsHistory={setDownloadsHistoryTerm}
          downloadsConnection={downloadsConnection}
          onRefetchRanks={handleRefetchRanks}
          refetchingRanks={refetchingRanks}
          stuckRankCount={stuckTerms.length}
          translateToggle={translateToggle && !translateLocked}
          translateLocked={translateLocked}
          onTranslateToggle={() => !translateLocked && setTranslateToggle((v) => !v)}
          onExportReport={handleExportReport}
          exportingReport={exportingReport}
          monthCoverage={coverageIncomplete ? monthCoverage : null}
          keywordLists={{ state: keywordLists, totalCount: keywords.length, countFor: countInList, locked: listsLocked }}
        />
      </div>
      </InspectorSplit>

      {volumeHistoryTerm && (
        <VolumeHistoryPanel
          term={volumeHistoryTerm}
          store={activeApp.store ?? "ios"}
          country={activeApp.country ?? "us"}
          onClose={() => setVolumeHistoryTerm(null)}
        />
      )}

      {rankHistory && (
        <RankHistoryPanel
          term={rankHistory.term}
          storeId={rankHistory.storeId}
          store={activeApp.store ?? "ios"}
          country={activeApp.country ?? "us"}
          onClose={() => setRankHistory(null)}
        />
      )}

      {downloadsHistoryTerm && activeApp.id && (
        <DownloadsHistoryPanel
          term={downloadsHistoryTerm}
          appId={activeApp.id}
          store={activeApp.store}
          onClose={() => setDownloadsHistoryTerm(null)}
        />
      )}
    </div>
  );
}
