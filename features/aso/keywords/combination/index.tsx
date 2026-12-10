"use client";

import { useState, useEffect, useRef } from "react";
import { PuzzlePieceIcon, ExclamationTriangleIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { AppHeader } from "@/features/aso/AppHeader";
import { useActiveApp, useActiveAppResolving, ActiveAppLoading } from "@/features/dashboard/ActiveAppContext";
import { useWorkspaceId } from "@/features/dashboard/WorkspaceContext";
import { useNavigationGuard } from "@/features/dashboard/NavigationGuardContext";
import { usePlanSlug } from "@/features/dashboard/PlanContext";
import { LiveSearchPanel } from "@/features/aso/keywords/research/LiveSearchPanel";
import { PlanLimitMessage } from "@/features/subscription/PlanLimitMessage";
import { FeatureLocked } from "@/features/subscription/FeatureLocked";
import { isPlanAtLeast } from "@/features/subscription/planTiers";
import { CombinationTable } from "./CombinationTable";
import { LongTailFocus } from "./LongTailFocus";
import { MAX_COMBINATIONS_PER_SEED, COMBINATIONS_PER_ROUND, type CombinationGroup } from "./types";
import type { CombinationsResult } from "@/app/api/keywords/combinations/route";
import type { SavedKeyword } from "@/app/api/keywords/list/route";
import type { SavedCombinationGroup } from "@/app/api/keywords/combination-groups/route";
import { useKeywordLists } from "@/features/aso/keywords/lists/useKeywordLists";
import type { KeywordList, KeywordListColor } from "@/features/aso/keywords/lists/types";
import { normalizeTerm } from "@/libs/keyword-term";

function NoAppSelected() {
  const resolving = useActiveAppResolving();
  if (resolving) return <ActiveAppLoading />;
  return (
    <div className="h-full flex items-center justify-center bg-[#0e0e10] light:bg-[#f7f7f8]">
      <div className="text-center">
        <PuzzlePieceIcon className="size-10 text-gray-700 light:text-gray-300 mx-auto mb-4" />
        <p className="text-sm font-medium text-gray-400 light:text-gray-600">No apps yet</p>
        <p className="mt-1 text-sm text-gray-600 light:text-gray-400">Use the search bar above to find an app.</p>
      </div>
    </div>
  );
}

// Set when Long Tail is docked in Keyword Research's right-hand pane (tabbed
// with the Inspector) instead of being its own page. Research owns the
// tracked list there, so adds go through its add flow and land in its table,
// and the URL/seed-link handling stays page-only.
export type LongTailDock = {
  // Each "Long tail" click from Research's table; the nonce re-runs a repeat
  // of the same seed (it re-expands the group if it's already there).
  seedRequest: { seed: string; nonce: number } | null;
  trackedTerms: Set<string>;
  // Resolves once the keywords are saved.
  onTrack: (terms: string[]) => Promise<void>;
};

export default function KeywordCombinationPage({ dock }: { dock?: LongTailDock } = {}) {
  const activeApp = useActiveApp();
  const workspaceId = useWorkspaceId();
  const planSlug = usePlanSlug();
  const isLocked = !isPlanAtLeast(planSlug, "pro");
  const translateLocked = !isPlanAtLeast(planSlug, "free");
  const [groups, setGroups] = useState<CombinationGroup[]>([]);
  const [groupsLoaded, setGroupsLoaded] = useState(false);
  const [trackedKeywords, setTrackedKeywords] = useState<Set<string>>(new Set());
  const [pendingTerms, setPendingTerms] = useState<Set<string>>(new Set());
  const [translateToggle, setTranslateToggle] = useState(false);
  const { setGuardMessage } = useNavigationGuard();
  const docked = !!dock;
  useEffect(() => {
    // Docked, Research's own guard covers adds (they go through it).
    if (docked) return;
    setGuardMessage(pendingTerms.size > 0 ? "A keyword is still being saved. Leaving now may lose it." : null);
    return () => setGuardMessage(null);
  }, [docked, pendingTerms, setGuardMessage]);
  const [researchTerms, setResearchTerms] = useState<string[]>([]);
  const [liveSearchTerm, setLiveSearchTerm] = useState<string | null>(null);
  const [appSubtitle, setAppSubtitle] = useState<string>("");
  const [saveError, setSaveError] = useState<string | null>(null);
  const trackedSet = dock ? dock.trackedTerms : trackedKeywords;

  // Keyword lists, shared with the other keyword pages. Docked in Keyword
  // Research, that page's list handles it (adds go through dock.onTrack), so
  // only the full page loads them.
  const keywordLists = useKeywordLists(activeApp, workspaceId, setSaveError, !docked && !isLocked);
  const activeList = docked ? null : keywordLists.activeList;
  const listTerms = activeList ? new Set(activeList.terms) : null;
  const inList = (term: string) => !listTerms || listTerms.has(normalizeTerm(term));
  const countInList = (list: KeywordList) => list.terms.filter((t) => trackedSet.has(t)).length;

  // From the bulk bar: track, then add. The new list is created empty first
  // (it only accepts tracked keywords), then filled once they're saved.
  function addToList(listId: string, terms: string[]) {
    void addTermsToTracked(terms, listId);
  }
  async function createListWithTerms(name: string, color: KeywordListColor, terms: string[]) {
    const list = await keywordLists.createList(name, color);
    if (list) await addTermsToTracked(terms, list.id);
  }

  // Shared identity for resolving/creating the apps row server-side — mirrors
  // the fallback used by /api/keywords/save so this works for a previewed
  // app that isn't formally tracked yet (no activeApp.id).
  function combinationIdentity() {
    return {
      workspaceId,
      appId: activeApp?.id,
      bundleId: activeApp?.bundle_id,
      storeId: activeApp?.store_id,
      appName: activeApp?.name,
      store: activeApp?.store,
      country: activeApp?.country ?? "us",
    };
  }

  // Every visit starts with all groups collapsed, whatever was open last
  // time (including groups opened from Keyword Research's side pane); a
  // ?seed= link or the pane opens just the one it asked for.
  function toCombinationGroup(g: SavedCombinationGroup): CombinationGroup {
    return {
      seed: g.seed, expanded: false, loading: false,
      children: g.children.map((c) => ({ ...c, starred: false, tracked: false })),
    };
  }

  async function saveGroupToDb(seed: string, children: CombinationGroup["children"], expandedState: boolean) {
    if (!workspaceId) return;
    try {
      await fetch("/api/keywords/combination-groups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          seed, expanded: expandedState,
          children: children.map(({ term, volume, results, difficulty, chance }) => ({ term, volume, results, difficulty, chance })),
          ...combinationIdentity(),
        }),
      });
    } catch {}
  }

  function patchExpandInDb(seed: string, expandedState: boolean) {
    fetch("/api/keywords/combination-groups", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ seed, expanded: expandedState, ...combinationIdentity() }),
    }).catch(() => {});
  }

  function deleteGroupFromDb(seed: string) {
    const { appId, workspaceId: ws, bundleId, store, country } = combinationIdentity();
    const params: Record<string, string> = { seed };
    if (appId) params.appId = appId;
    else if (ws && bundleId && store) { params.workspaceId = ws; params.bundleId = bundleId; params.store = store; params.country = country; }
    else return;
    fetch(`/api/keywords/combination-groups?${new URLSearchParams(params)}`, { method: "DELETE" }).catch(() => {});
  }

  // Load combination groups from the DB. Falls back to workspaceId+bundleId
  // lookup for a previewed app not yet formally tracked, same as the tracked
  // keywords list below.
  useEffect(() => {
    if (!activeApp) return;

    const params: Record<string, string> | null = activeApp.id
      ? { appId: activeApp.id }
      : workspaceId && activeApp.bundle_id && activeApp.store
        ? { workspaceId, bundleId: activeApp.bundle_id, store: activeApp.store, country: activeApp.country ?? "us" }
        : null;
    if (!params) return;

    // Only the latest load writes: an older one (the app switched, or
    // StrictMode's re-run in dev) resolving late would otherwise overwrite
    // whatever happened since, e.g. the docked pane opening a seed's group.
    let cancelled = false;
    (async () => {
      await loadGroups(params, () => cancelled);
      if (!cancelled) setGroupsLoaded(true);
    })();
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeApp?.id, activeApp?.store_id, activeApp?.bundle_id, activeApp?.store, workspaceId]);

  async function loadGroups(params: Record<string, string>, isCancelled: () => boolean) {
    if (!activeApp) return;
    try {
      const res = await fetch(`/api/keywords/combination-groups?${new URLSearchParams(params)}`);
      const data: { groups: SavedCombinationGroup[] } = await res.json();
      if (isCancelled()) return;
      if (data.groups?.length) {
        setGroups(data.groups.map(toCombinationGroup));
        return;
      }
    } catch {
      if (!isCancelled()) setGroups([]);
      return;
    }

    // DB has nothing yet — this app may have groups sitting in this
    // browser's localStorage from before groups were persisted server-side.
    // Recover them once, push them up to the DB, then stop relying on
    // localStorage entirely (a different appId, e.g. after this preview
    // gets formally tracked, would otherwise "lose" them again).
    const legacyIds = [activeApp.id, activeApp.store_id].filter(Boolean) as string[];
    for (const id of legacyIds) {
      try {
        const raw = localStorage.getItem(`combinations-${id}`);
        if (!raw) continue;
        const legacy = JSON.parse(raw) as CombinationGroup[];
        if (!legacy.length) continue;
        setGroups(legacy.map((g) => ({ ...g, expanded: false })));
        legacy.forEach((g) => { void saveGroupToDb(g.seed, g.children, g.expanded); });
        localStorage.removeItem(`combinations-${id}`);
        return;
      } catch { /* ignore malformed legacy entry */ }
    }
    setGroups([]);
  }

  // A "Long tail" link from Keyword Research (?seed=) adds that keyword as a
  // seed once the saved groups are in, so an existing group isn't duplicated.
  // Read from window.location rather than useSearchParams so the page doesn't
  // need a Suspense boundary (same as the Keyword Inspector).
  const linkSeedHandled = useRef(false);
  useEffect(() => {
    if (docked || !groupsLoaded || isLocked || linkSeedHandled.current) return;
    linkSeedHandled.current = true;
    const seed = new URLSearchParams(window.location.search).get("seed")?.trim();
    if (!seed) return;
    // Drop the param so a refresh doesn't re-add a group the user removed.
    window.history.replaceState(null, "", window.location.pathname);
    void handleAddSeeds([seed]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupsLoaded, isLocked]);

  // Docked: each "Long tail" click in Research's table shows just that
  // seed's group, open at the top of the pane: every other group collapses,
  // and the seed is added (or its existing group moved up and re-opened).
  // Waits for the saved groups like the ?seed= link above, so an existing
  // group isn't duplicated.
  const seedRequest = dock?.seedRequest;
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!docked || !groupsLoaded || isLocked || !seedRequest) return;
    const seed = seedRequest.seed.trim().toLowerCase();
    const target = groups.find((g) => g.seed === seed);
    const rest = groups.filter((g) => g.seed !== seed).map((g) => ({ ...g, expanded: false }));
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setGroups(target ? [{ ...target, expanded: true }, ...rest] : rest);
    // A new seed's placeholder goes on top too (handleAddSeeds prepends).
    if (!target) void handleAddSeeds([seed]);
    scrollRef.current?.scrollTo({ top: 0 });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docked, groupsLoaded, isLocked, seedRequest?.nonce]);

  // Fetch app subtitle/short-description for AI context
  const loadedSubtitleFor = useRef<string | undefined>(undefined);
  useEffect(() => {
    const storeId = activeApp?.store_id;
    const store = activeApp?.store;
    if (!storeId || !store || isLocked || loadedSubtitleFor.current === storeId) return;
    loadedSubtitleFor.current = storeId;
    const country = activeApp?.country ?? "us";
    let cancelled = false, settled = false;
    fetch(`/api/keywords/app-metadata?storeId=${storeId}&store=${store}&country=${country}`)
      .then((r) => r.json())
      .then((d) => { if (!cancelled) setAppSubtitle(d?.subtitle ?? ""); })
      .catch(() => {})
      .finally(() => { settled = true; });
    // Dropped before it landed: let the next run fetch it again.
    return () => { cancelled = true; if (!settled) loadedSubtitleFor.current = undefined; };
  }, [activeApp?.store_id, activeApp?.store, activeApp?.country, isLocked]);

  // Load tracked keywords from DB. Also re-fetches on window focus so that
  // keywords added from other pages (research, performance) are reflected without
  // requiring a full page reload.
  // Falls back to workspaceId+bundleId lookup when activeApp.id is undefined
  // (e.g. app shown via savedPreview cookie rather than a formal tracked-app route).
  useEffect(() => {
    // Docked, Research's list is the source (dock.trackedTerms).
    if (docked || !activeApp || isLocked) return;

    const listUrl = activeApp.id
      ? `/api/keywords/list?appId=${activeApp.id}`
      : workspaceId && activeApp.bundle_id
        ? `/api/keywords/list?workspaceId=${workspaceId}&bundleId=${activeApp.bundle_id}&store=${activeApp.store}&country=${activeApp.country ?? "us"}`
        : null;

    if (!listUrl) return;

    let cancelled = false;
    function refreshTracked() {
      fetch(listUrl!)
        .then((r) => r.json())
        .then(({ keywords: saved }: { keywords: SavedKeyword[] }) => {
          if (cancelled) return;
          setTrackedKeywords(new Set((saved ?? []).map((s) => s.term.toLowerCase())));
          // Distinct keyword rows can carry the same displayed term — collapse
          // those so term-keyed UI (seed suggestion pills) doesn't choke on duplicates.
          setResearchTerms([...new Map((saved ?? []).map((s) => [s.term.toLowerCase(), s.term])).values()]);
        })
        .catch(() => {});
    }

    refreshTracked();
    window.addEventListener("focus", refreshTracked);
    return () => { cancelled = true; window.removeEventListener("focus", refreshTracked); };
  }, [docked, activeApp?.id, activeApp?.bundle_id, workspaceId, isLocked]);

  async function handleAddSeeds(seeds: string[]) {
    const existing = new Set(groups.map((g) => g.seed.toLowerCase()));
    const fresh = [...new Set(seeds.map((s) => s.toLowerCase().trim()).filter(Boolean))]
      .filter((s) => !existing.has(s));
    if (!fresh.length) return;

    const placeholders: CombinationGroup[] = fresh.map((seed) => ({
      seed, expanded: true, loading: true, children: [],
    }));
    setGroups((prev) => [...placeholders, ...prev]);

    const country = activeApp?.country ?? "us";
    try {
      const params = new URLSearchParams({
        // Percent-encode each seed before joining — one containing a literal
        // comma would otherwise be indistinguishable from the between-seeds
        // delimiter and get split in two server-side (see the matching
        // decode in /api/keywords/combinations).
        seeds: fresh.map(encodeURIComponent).join(","),
        country,
        appName: activeApp?.name ?? "",
        appSubtitle,
      });
      const res = await fetch(`/api/keywords/combinations?${params}`);
      const data: CombinationsResult = await res.json();

      setGroups((prev) => prev.map((g) => {
        const match = data.groups.find((d) => d.seed === g.seed);
        if (!match || !fresh.includes(g.seed)) return g;
        const children = match.children.map((c) => ({
          term: c.term, volume: c.volume, results: c.results,
          difficulty: c.difficulty, chance: c.chance,
          starred: false, tracked: false,
        }));
        void saveGroupToDb(g.seed, children, g.expanded);
        return { ...g, loading: false, children };
      }));
    } catch {
      setGroups((prev) => prev.map((g) => fresh.includes(g.seed) ? { ...g, loading: false } : g));
    }
  }

  // "Generate more": one more round for a seed, appended below what it
  // already has (so the new rows show up next to the button) and never
  // repeating it. Stops at MAX_COMBINATIONS_PER_SEED.
  async function handleGenerateMore(seed: string) {
    const group = groups.find((g) => g.seed === seed);
    if (!group || group.loading || group.loadingMore) return;
    const room = MAX_COMBINATIONS_PER_SEED - group.children.length;
    if (room <= 0) return;

    const patch = (fields: Partial<CombinationGroup>) =>
      setGroups((prev) => prev.map((g) => g.seed === seed ? { ...g, ...fields } : g));
    patch({ loadingMore: true, exhausted: false });

    try {
      const params = new URLSearchParams({
        seeds: encodeURIComponent(seed),
        exclude: group.children.map((c) => encodeURIComponent(c.term)).join(","),
        perSeed: String(Math.min(COMBINATIONS_PER_ROUND, room)),
        country: activeApp?.country ?? "us",
        appName: activeApp?.name ?? "",
        appSubtitle,
      });
      const res = await fetch(`/api/keywords/combinations?${params}`);
      const data: CombinationsResult = await res.json();
      const existing = new Set(group.children.map((c) => c.term.toLowerCase()));
      const fresh = (data.groups.find((d) => d.seed === seed)?.children ?? [])
        .filter((c) => !existing.has(c.term.toLowerCase()))
        .slice(0, room)
        .map((c) => ({
          term: c.term, volume: c.volume, results: c.results,
          difficulty: c.difficulty, chance: c.chance,
          starred: false, tracked: false,
        }));
      if (!fresh.length) {
        patch({ loadingMore: false, exhausted: true });
        return;
      }
      // Only this handler changes a loaded group's children, and loadingMore
      // blocks a second round, so the group read above is still current.
      const children = [...group.children, ...fresh];
      patch({ loadingMore: false, children });
      void saveGroupToDb(seed, children, group.expanded);
    } catch {
      patch({ loadingMore: false });
    }
  }

  function handleToggleExpand(seed: string) {
    const nextExpanded = !groups.find((g) => g.seed === seed)?.expanded;
    setGroups(groups.map((g) => g.seed === seed ? { ...g, expanded: nextExpanded } : g));
    patchExpandInDb(seed, nextExpanded);
  }

  function handleRemoveGroup(seed: string) {
    setGroups(groups.filter((g) => g.seed !== seed));
    deleteGroupFromDb(seed);
  }

  // listId: also put the terms into this keyword list (once they're saved).
  // On the full page, defaults to the open list.
  async function addTermsToTracked(terms: string[], listId: string | undefined = activeList?.id) {
    if (listId && !dock) {
      const already = terms.filter((t) => trackedSet.has(t.toLowerCase()));
      if (already.length) keywordLists.addTerms(listId, already);
    }
    // Filter out already tracked AND currently in-flight terms to prevent duplicates
    const fresh = terms.filter((t) => {
      const lower = t.toLowerCase();
      return !trackedSet.has(lower) && !pendingTerms.has(lower);
    });
    if (!fresh.length) return;

    const freshLower = fresh.map((t) => t.toLowerCase());

    // Mark as pending immediately — blocks duplicate clicks and bulk re-adds
    setPendingTerms((prev) => new Set([...prev, ...freshLower]));

    // Docked: Research adds them (metrics, save, its table). Its banner shows
    // any save error.
    if (dock) {
      try {
        await dock.onTrack(fresh);
      } finally {
        setPendingTerms((prev) => { const next = new Set(prev); freshLower.forEach((t) => next.delete(t)); return next; });
      }
      return;
    }

    const store = activeApp?.store ?? "ios";
    const country = activeApp?.country ?? "us";

    const baseParams = {
      // Percent-encode each term before joining — see the matching comment
      // on the /api/keywords/combinations seeds param above.
      terms: fresh.map(encodeURIComponent).join(","),
      store,
      country,
      appName: activeApp?.name ?? "",
      storeId: activeApp?.store_id ?? "",
      ...(activeApp?.id ? { appId: activeApp.id } : {}),
      ...(workspaceId ? { workspaceId } : {}),
    };

    async function saveKeywords(metrics: Record<string, unknown>): Promise<{ ok: boolean; error?: string }> {
      if (!workspaceId) return { ok: true };
      try {
        const res = await fetch("/api/keywords/save", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            terms: fresh,
            workspaceId,
            metrics,
            appId: activeApp?.id,
            bundleId: activeApp?.bundle_id,
            storeId: activeApp?.store_id,
            appName: activeApp?.name,
            iconUrl: activeApp?.icon_url ?? undefined,
            store,
            country,
          }),
        });
        if (!res.ok) {
          const body: { error?: string } = await res.json().catch(() => ({}));
          return { ok: false, error: body.error ?? "Couldn't save this keyword." };
        }
        return { ok: true };
      } catch {
        return { ok: true };
      }
    }

    // Save immediately with empty metrics so the keyword is persisted even if
    // the user navigates away before Phase 1 metrics fetch completes.
    // Await it (don't fire-and-forget) so we confirm it's in the DB before
    // updating local tracked state — prevents phantom "tracked" entries that
    // disappear after a reload because the save actually failed silently.
    //
    // Only this first call is checked: it's the one that creates the apps
    // row (if this app isn't tracked yet), so a rejection here (e.g. the
    // workspace's plan app limit) will reject identically on every later
    // call too — there's nothing to gain from re-attempting.
    const firstSave = await saveKeywords({});
    if (!firstSave.ok) {
      setPendingTerms((prev) => { const next = new Set(prev); freshLower.forEach((t) => next.delete(t)); return next; });
      setSaveError(firstSave.error ?? "Couldn't save this keyword.");
      return;
    }
    setTrackedKeywords((prev) => new Set([...prev, ...freshLower]));
    if (listId) keywordLists.addTerms(listId, fresh);

    try {
      // Phase 1: fast metrics (no LLM) — update the saved record with real data
      const res = await fetch(`/api/keywords/metrics?${new URLSearchParams({ ...baseParams, fast: "1" })}`);
      const data = await res.json();
      await saveKeywords(data);

      // Clear pending now that metrics are saved
      setPendingTerms((prev) => { const next = new Set(prev); freshLower.forEach((t) => next.delete(t)); return next; });

      // Phase 2: full metrics (LLM relevancy + opportunity) — re-save to update
      try {
        const res2 = await fetch(`/api/keywords/metrics?${new URLSearchParams(baseParams)}`);
        const data2 = await res2.json();
        await saveKeywords(data2);
      } catch {}

      // Both platforms' metrics fetch above already wrote today's
      // keyword_rankings_history on success (fetchIosMetrics / fetchAndroidMetrics),
      // so there's no separate live-search backfill left to do here.
    } catch {
      // Phase 1 failed — keyword is already saved with empty metrics, just clear pending
      setPendingTerms((prev) => { const next = new Set(prev); freshLower.forEach((t) => next.delete(t)); return next; });
    }
  }

  if (isLocked) {
    return (
      <div className="h-full flex flex-col overflow-hidden bg-[#0e0e10] light:bg-[#f7f7f8]">
        {!docked && <AppHeader app={activeApp ?? null} title="Long Tail Keywords" />}
        <FeatureLocked
          minPlan="pro"
          icon={PuzzlePieceIcon}
          title="Long Tail Keywords is a Pro feature"
          description="Upgrade to Pro or above to expand seed keywords into combinations."
          benefits={[
            "Turn one seed keyword into dozens of long-tail combinations",
            "See search volume and difficulty for every combination instantly",
            "Add winning combinations straight to your tracked keywords",
          ]}
        />
      </div>
    );
  }

  if (!activeApp) {
    return <NoAppSelected />;
  }

  return (
    <div className="h-full flex flex-col overflow-hidden bg-[#0e0e10] light:bg-[#f7f7f8]">
      {!docked && <AppHeader app={activeApp ?? null} title="Long Tail Keywords" />}

      {saveError && (
        <div className="flex items-center gap-2 px-4 py-2.5 bg-red-500/10 border-b border-red-500/20 text-red-400 light:text-red-600 text-xs">
          <ExclamationTriangleIcon className="size-4 shrink-0" />
          <span className="flex-1"><PlanLimitMessage message={saveError} /></span>
          <button onClick={() => setSaveError(null)} className="shrink-0 hover:text-red-300">
            <XMarkIcon className="size-4" />
          </button>
        </div>
      )}

      {docked ? (
        <div ref={scrollRef} className="flex-1 overflow-y-auto">
          <LongTailFocus
            seed={seedRequest?.seed.trim().toLowerCase() ?? null}
            group={groups.find((g) => g.seed === seedRequest?.seed.trim().toLowerCase())}
            trackedSet={trackedSet}
            pendingSet={pendingTerms}
            onAdd={addTermsToTracked}
            onGenerateMore={handleGenerateMore}
          />
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto pt-4">
          <CombinationTable
            groups={groups.filter((g) => inList(g.seed))}
            trackedSet={trackedSet}
            pendingSet={pendingTerms}
            availableSeeds={researchTerms.filter(
              (t) => inList(t) && !groups.some((g) => g.seed === t.toLowerCase())
            )}
            onAddSeeds={handleAddSeeds}
            onToggleExpand={handleToggleExpand}
            onGenerateMore={handleGenerateMore}

            onAddTerm={(term) => addTermsToTracked([term])}
            onAddTerms={(terms) => addTermsToTracked(terms)}

            onRemoveGroup={handleRemoveGroup}
            onLiveSearch={(term) => setLiveSearchTerm(term)}
            store={activeApp?.store ?? "ios"}
            country={activeApp?.country ?? "us"}
            translateToggle={translateToggle && !translateLocked}
            translateLocked={translateLocked}
            onTranslateToggle={() => !translateLocked && setTranslateToggle((v) => !v)}
            keywordLists={{
              state: keywordLists,
              totalCount: researchTerms.length,
              countFor: countInList,
              onAddToList: addToList,
              onCreateWithTerms: createListWithTerms,
            }}
          />
        </div>
      )}

      {liveSearchTerm && (
        <LiveSearchPanel
          keyword={liveSearchTerm}
          store={activeApp.store ?? "ios"}
          country={activeApp.country ?? "us"}
          onClose={() => setLiveSearchTerm(null)}
        />
      )}
    </div>
  );
}
