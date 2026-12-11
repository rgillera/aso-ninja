"use client";

import { useState, useEffect, useCallback } from "react";
import { usePathname, useParams, useSearchParams, useRouter } from "next/navigation";
import { Bars3Icon } from "@heroicons/react/24/outline";
import DashboardSidebar from "./DashboardSidebar";
import type { SidebarSections } from "./sidebarSections";
import { DashboardSearch } from "./DashboardSearch";
import { PromoBanner } from "./PromoBanner";
import { ReviewPromptBanner } from "@/features/review/ReviewPromptBanner";
import { WorkspaceProvider, WorkspaceNameProvider } from "./WorkspaceContext";
import { PlanProvider, CompetitorLimitProvider, TrialEndsAtProvider } from "./PlanContext";
import { ThemeProvider, type Theme } from "./ThemeContext";
import { ActiveAppProvider, ActiveAppResolvingProvider } from "./ActiveAppContext";
import type { ActiveApp } from "./ActiveAppContext";
import { NavigationGuardProvider } from "./NavigationGuardContext";
import { SidebarTourProvider } from "./SidebarTourContext";
import { SelectAppProvider } from "./SelectAppContext";
import { AllAppsProvider } from "./AllAppsContext";
import { LeaveConfirmDialog } from "./LeaveConfirmDialog";
import { Onboarding } from "@/features/onboarding/Onboarding";
import { saveRecentEntry, loadRecent } from "./recentApps";
import type { RecentEntry } from "./recentApps";
import { getWorkspacePlanState } from "@/features/subscription/actions";
import { WorkspaceFrozen } from "@/features/workspace/WorkspaceFrozen";
import type { App, PlanSlug, Workspace, WorkspaceAccess, WorkspaceRole } from "@/libs/contracts";

// Paths that manage the account/plan itself, not a specific workspace's
// content — stay reachable even when the active workspace is frozen, since
// they're how a user actually fixes the situation (or checks another
// workspace's settings).
// Pages that aren't app-scoped, where the app search and upgrade banner are
// just noise.
const NO_SEARCH_OR_BANNER_PREFIXES = [
  "/dashboard/settings",
  "/dashboard/subscription",
  "/dashboard/learn",
  "/dashboard/certification",
];
const WORKSPACE_FREEZE_EXEMPT_PREFIXES = ["/dashboard/settings", "/dashboard/subscription"];

// Route prefixes gated behind each access area — mirrors the "ASO Intelligence"
// / "Market Intelligence" groupings in DashboardSidebar. "My Apps" and Settings
// stay ungated since every member needs those regardless of access.
const ASO_INTELLIGENCE_PREFIXES = [
  "/dashboard/report",
  "/dashboard/preview",
  "/dashboard/metadata",
  "/dashboard/apps",
  "/dashboard/keywords",
  "/dashboard/reviews",
  "/dashboard/ai-visibility",
];
const MARKET_INTELLIGENCE_PREFIXES = ["/dashboard/market"];
const ASA_INTELLIGENCE_PREFIXES = ["/dashboard/asa"];

function requiredAccessFor(pathname: string): WorkspaceAccess | undefined {
  if (ASO_INTELLIGENCE_PREFIXES.some((p) => pathname.startsWith(p))) return "aso_intelligence";
  if (MARKET_INTELLIGENCE_PREFIXES.some((p) => pathname.startsWith(p))) return "market_intelligence";
  if (ASA_INTELLIGENCE_PREFIXES.some((p) => pathname.startsWith(p))) return "asa_intelligence";
  return undefined;
}

// The only pages where picking an app from search should stay put instead of
// navigating: app-agnostic ASO Intelligence tools that just swap their active
// app in place. Every other page (My Apps, App Explorer, Analytics, Settings,
// ...) — including the app-scoped ones above — navigates to the app's Report.
const STAY_IN_PLACE_PREFIXES = ["/dashboard/keywords", "/dashboard/reviews", "/dashboard/ai-visibility"];

type MetaSection = "report" | "preview" | "timeline" | "benchmark" | "settings";

// Which Report/Metadata sub-page the user is currently looking at, so that
// switching apps from search lands on the equivalent page for the new app
// instead of always bouncing to Report.
function sectionFromPath(pathname: string, isOnPreview: boolean, previewPage: string | null): MetaSection {
  if (pathname.startsWith("/dashboard/apps/")) {
    const seg = pathname.split("/")[4];
    if (seg === "timeline" || seg === "benchmark" || seg === "preview" || seg === "settings") return seg;
    return "report";
  }
  if (pathname.startsWith("/dashboard/metadata/timeline")) return "timeline";
  if (pathname.startsWith("/dashboard/metadata/benchmark")) return "benchmark";
  if (pathname.startsWith("/dashboard/metadata/preview")) return "preview";
  if (isOnPreview && (previewPage === "timeline" || previewPage === "benchmark" || previewPage === "preview")) {
    return previewPage;
  }
  return "report";
}

type Props = {
  workspaces: Workspace[];
  allApps: App[];
  lastAppId?: string;
  lastPreview?: string;
  lastWorkspaceId?: string;
  accessByWorkspace: Record<string, WorkspaceAccess[]>;
  roleByWorkspace: Record<string, WorkspaceRole>;
  /** Workspace the initial* plan props belong to. */
  initialWorkspaceId?: string;
  initialPlanSlug?: PlanSlug;
  initialWorkspaceLimit?: number | null;
  initialCompetitorLimit?: number | null;
  initialTrialEndsAt?: string | null;
  initialCanStartTrial?: boolean;
  /** Server's call that this is a brand-new workspace, so the first-run wizard covers the page from the first paint. */
  initialShowOnboarding?: boolean;
  initialTheme: Theme;
  initialSidebarCollapsed: boolean;
  initialSidebarSections: SidebarSections;
  children: React.ReactNode;
};

const COOKIE_MAX_AGE = 60 * 60 * 24 * 30; // 30 days

export function DashboardShell({ workspaces, allApps, lastAppId, lastPreview, lastWorkspaceId, accessByWorkspace, roleByWorkspace, initialWorkspaceId, initialPlanSlug, initialWorkspaceLimit, initialCompetitorLimit, initialTrialEndsAt, initialCanStartTrial, initialShowOnboarding, initialTheme, initialSidebarCollapsed, initialSidebarSections, children }: Props) {
  const pathname = usePathname();
  const router = useRouter();
  const rawParams = useParams<{ id?: string }>();
  const searchParams = useSearchParams();

  // useParams() reflects whatever dynamic route is currently matched — and
  // /dashboard/settings/workspace/[id] also has an `id` param, but it's a
  // workspace id, not an app id. Only treat it as an app id on app routes,
  // otherwise a workspace-settings visit gets misread as an unknown app and
  // the active workspace silently falls back to workspaces[0].
  const params = { id: pathname.startsWith("/dashboard/apps/") ? rawParams.id : undefined };

  const isOnPreview = pathname === "/dashboard/preview";
  const hideSearchAndBanner = NO_SEARCH_OR_BANNER_PREFIXES.some((p) => pathname.startsWith(p));
  const wsParam = searchParams.get("ws");
  const rawSearch = searchParams.size > 0 ? `?${searchParams.toString()}` : "";
  const rawSearchClean = (() => {
    if (!rawSearch) return "";
    const sp = new URLSearchParams(rawSearch.slice(1));
    sp.delete("page");
    return sp.size > 0 ? `?${sp.toString()}` : "";
  })();

  const [savedAppId, setSavedAppId] = useState<string | undefined>(lastAppId);
  // lastPreview is handed to us already url-decoded — Next's cookie parser
  // (next/headers cookies(), via the `cookie` package) calls decodeURIComponent
  // on every cookie value it reads, undoing the single encodeURIComponent()
  // layer applied when this cookie was written below. So savedPreview holds
  // the same plain query-string shape here as it does when set directly from
  // client code (selectApp, the isOnPreview effect) — never re-decode it:
  // doing so turns a name's escaped "&" (%26) into a literal "&", which
  // URLSearchParams then misreads as a second param boundary and silently
  // truncates the value at that point.
  const [savedPreview, setSavedPreview] = useState<string | undefined>(lastPreview);
  const [savedWorkspaceId, setSavedWorkspaceId] = useState<string | undefined>(lastWorkspaceId);

  // Best-guess active workspace, usable before activeWorkspaceId (below) is
  // computed — an explicit ?ws= switch wins, then the persisted choice, then
  // the first workspace. Keeps workspace-scoped localStorage reads/writes
  // (recently-viewed apps, etc.) from ever falling back to the wrong workspace.
  const resolvedWorkspaceId =
    workspaces.find(w => w.id === wsParam)?.id
    ?? workspaces.find(w => w.id === savedWorkspaceId)?.id
    ?? workspaces[0]?.id;

  // Set by pages (e.g. Keywords) while a save is still in flight, so navigating
  // away — sidebar links, search results, any in-app link — asks for confirmation
  // first instead of silently losing the in-progress add.
  const [guardMessage, setGuardMessage] = useState<string | null>(null);
  const [pendingHref, setPendingHref] = useState<string | null>(null);

  // Last step of Keywords Research's onboarding coach mark points at the
  // sidebar — see SidebarTourContext for why this lives here rather than on
  // the page itself.
  const [sidebarTour, setSidebarTour] = useState<{ active: boolean; onAdvance: () => void }>({
    active: false,
    onAdvance: () => {},
  });

  // Off-canvas sidebar toggle for mobile/tablet (< lg) — always closed on desktop,
  // where DashboardSidebar forces itself open via its own lg: classes regardless.
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  useEffect(() => {
    setMobileNavOpen(false);
  }, [pathname]);

  function handleNavClickCapture(e: React.MouseEvent) {
    if (!guardMessage) return;
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const anchor = (e.target as HTMLElement).closest("a[href]");
    if (!anchor) return;
    e.preventDefault();
    e.stopPropagation();
    setPendingHref(anchor.getAttribute("href"));
  }

  // On mount: clear stale cookie if the app was deleted, then fall through to
  // seed recentAppId from localStorage. Both checks share one effect so that
  // a stale-then-cleared savedAppId still triggers the localStorage fallback.
  // Must be in useEffect — localStorage is client-only (hydration safety).
  const [recentAppId, setRecentAppId] = useState<string | undefined>(undefined);
  // Flipped in the same effect that seeds recentAppId, so both land in one
  // render and pages never see "resolved" with the recent app still missing.
  const [appResolved, setAppResolved] = useState(false);
  useEffect(() => {
    setAppResolved(true);
    if (savedAppId) {
      if (allApps.find(a => a.id === savedAppId)) return; // valid — no fallback needed
      // Stale cookie: clear it and fall through to load from localStorage
      document.cookie = `lastAppId=; path=/; max-age=0; SameSite=Lax`;
      setSavedAppId(undefined);
    }
    if (!resolvedWorkspaceId) return;
    const entry = loadRecent(resolvedWorkspaceId).find(r => r.trackedId);
    if (entry?.trackedId) setRecentAppId(entry.trackedId);
  }, [resolvedWorkspaceId]);

  useEffect(() => {
    if (params.id) {
      document.cookie = `lastAppId=${params.id}; path=/; max-age=${COOKIE_MAX_AGE}; SameSite=Lax`;
      document.cookie = `lastPreview=; path=/; max-age=0; SameSite=Lax`;
      setSavedAppId(params.id);
      setSavedPreview(undefined);

      // Track every tracked-app navigation as recently viewed
      const app = allApps.find(a => a.id === params.id);
      if (app) {
        // Following a specific app also follows its workspace, so non-app pages
        // (App Explorer, etc.) visited afterwards stay on the same workspace.
        document.cookie = `lastWorkspaceId=${app.workspace_id}; path=/; max-age=${COOKIE_MAX_AGE}; SameSite=Lax`;
        setSavedWorkspaceId(app.workspace_id);
        saveRecentEntry(app.workspace_id, {
          name: app.name,
          iconUrl: app.icon_url,
          store: app.store,
          bundleId: app.bundle_id,
          storeId: app.store_id,
          country: app.country ?? "US",
          href: `/dashboard/apps/${app.id}/report`,
          trackedId: app.id,
        });
      }
    } else if (isOnPreview && rawSearchClean) {
      document.cookie = `lastPreview=${encodeURIComponent(rawSearchClean)}; path=/; max-age=${COOKIE_MAX_AGE}; SameSite=Lax`;
      setSavedPreview(rawSearchClean);
      // Intentionally do NOT clear savedAppId — the tracked app persists through
      // preview visits so keywords and other pages keep showing the last followed app.

      // Track every preview navigation as recently viewed
      const sp = new URLSearchParams(rawSearchClean.slice(1));
      const bundleId = sp.get("bundleId");
      const store = sp.get("store") as "ios" | "android" | null;
      const name = sp.get("name");
      if (bundleId && store && name) {
        saveRecentEntry(resolvedWorkspaceId ?? "", {
          name,
          iconUrl: sp.get("icon") ?? null,
          store,
          bundleId,
          storeId: sp.get("storeId") ?? bundleId,
          country: sp.get("country") ?? "US",
          href: `/dashboard/preview${rawSearchClean}`,
        });
      }
    }
  }, [params.id, isOnPreview, rawSearchClean, resolvedWorkspaceId]);

  // Resolve sidebar context ─────────────────────────────────────────────────

  const resolvedAppId = params.id ?? savedAppId;
  const activeApp = resolvedAppId ? allApps.find(a => a.id === resolvedAppId) : undefined;

  // Picks up a store-side rename or new icon (throttled server-side); a
  // change re-runs the layout so allApps carries the new name.
  const activeAppId = activeApp?.id;
  useEffect(() => {
    if (!activeAppId) return;
    fetch(`/api/apps/${activeAppId}/sync-identity`, { method: "POST" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d?.changed) router.refresh(); })
      .catch(() => {});
  }, [activeAppId, router]);

  // Persist an explicit workspace switch (the sidebar switcher navigates to
  // /dashboard?ws=<id>) so it sticks on the next navigation — otherwise it's
  // only reflected on that one URL and any link without ?ws= (e.g. App
  // Explorer) falls straight back to whatever workspace the last-viewed app
  // belongs to, undoing the switch.
  useEffect(() => {
    if (!wsParam) return;
    const match = workspaces.find(w => w.id === wsParam);
    if (!match) return;
    document.cookie = `lastWorkspaceId=${match.id}; path=/; max-age=${COOKIE_MAX_AGE}; SameSite=Lax`;
    setSavedWorkspaceId(match.id);
  }, [wsParam, workspaces]);

  // wsParam (freshest explicit switch) wins, then the persisted workspace
  // choice, then the last-viewed app's workspace, then the first workspace.
  const activeWorkspaceId: string | undefined = params.id
    ? (activeApp?.workspace_id ?? workspaces[0]?.id)
    : wsParam
    ? (workspaces.find(w => w.id === wsParam)?.id ?? workspaces[0]?.id)
    : (workspaces.find(w => w.id === savedWorkspaceId)?.id ?? activeApp?.workspace_id ?? workspaces[0]?.id);

  // For the ActiveAppContext: always use the last *tracked* app regardless of preview state,
  // so non-metadata pages (keywords, etc.) always show whichever app was last selected.
  // Falls back to localStorage recently-viewed when no cookie is present.
  //
  // savedAppId/recentAppId are global (a single cookie / a localStorage entry
  // per workspace, respectively) and only trusted here when they resolve to
  // an app in the CURRENTLY active workspace — otherwise, switching workspace
  // via ?ws= without visiting an app there yet would still resolve Reports/
  // Metadata nav links from whatever app was last tracked in the PREVIOUS
  // workspace, silently bouncing the user back into it.
  const savedAppInActiveWorkspace =
    savedAppId && allApps.find(a => a.id === savedAppId)?.workspace_id === activeWorkspaceId ? savedAppId : undefined;
  const recentAppInActiveWorkspace =
    recentAppId && allApps.find(a => a.id === recentAppId)?.workspace_id === activeWorkspaceId ? recentAppId : undefined;
  const lastTrackedApp = (params.id ?? savedAppInActiveWorkspace ?? recentAppInActiveWorkspace)
    ? allApps.find(a => a.id === (params.id ?? savedAppInActiveWorkspace ?? recentAppInActiveWorkspace))
    : undefined;

  const currentAccess = accessByWorkspace[activeWorkspaceId ?? ""] ?? [];
  const currentRole = roleByWorkspace[activeWorkspaceId ?? ""];

  const activeWorkspace = workspaces.find(w => w.id === activeWorkspaceId);
  const isFreezeExemptPath = WORKSPACE_FREEZE_EXEMPT_PREFIXES.some(p => pathname.startsWith(p));
  const isWorkspaceFrozen = activeWorkspace?.status === "frozen" && !isFreezeExemptPath;

  // allApps spans every workspace the user belongs to (needed to resolve an
  // app id from the URL regardless of which workspace it lives in) — but the
  // search dropdown's "Followed Apps"/"Recently Viewed" lists must only ever
  // show the active workspace's apps, or a follow/click there would tag the
  // recent-apps entry with the wrong workspace and leak it across workspaces.
  const activeWorkspaceApps = allApps.filter(a => a.workspace_id === activeWorkspaceId);

  // Plan state per workspace, so switching workspaces reads the new one's
  // plan straight from here instead of showing the previous workspace's plan
  // until a server round trip lands (the sidebar badge visibly flickered).
  // Seeded with the server's pick, then every workspace is loaded on mount.
  type PlanInfo = {
    slug: PlanSlug;
    workspaceLimit: number | null;
    competitorLimit: number | null;
    trialEndsAt: string | null;
    canStartTrial: boolean;
  };
  const [planCache, setPlanCache] = useState<Record<string, PlanInfo>>(() =>
    initialWorkspaceId && initialPlanSlug
      ? {
          [initialWorkspaceId]: {
            slug: initialPlanSlug,
            workspaceLimit: initialWorkspaceLimit ?? 1,
            competitorLimit: initialCompetitorLimit === undefined ? 1 : initialCompetitorLimit,
            trialEndsAt: initialTrialEndsAt ?? null,
            canStartTrial: initialCanStartTrial ?? false,
          },
        }
      : {}
  );
  // Until the active workspace's plan loads (rare once warmed), gating falls
  // back to the server's initial plan and the sidebar hides its plan pill.
  const shownPlan = activeWorkspaceId ? planCache[activeWorkspaceId] : undefined;
  const planLoading = !shownPlan;
  const planSlug: PlanSlug = shownPlan?.slug ?? initialPlanSlug ?? "free";
  const workspaceLimit = shownPlan ? shownPlan.workspaceLimit : (initialWorkspaceLimit ?? 1);
  const competitorLimit = shownPlan ? shownPlan.competitorLimit : (initialCompetitorLimit === undefined ? 1 : initialCompetitorLimit);
  const trialEndsAt = shownPlan ? shownPlan.trialEndsAt : (initialTrialEndsAt ?? null);
  const canStartTrial = shownPlan ? shownPlan.canStartTrial : (initialCanStartTrial ?? false);

  const storePlan = useCallback((workspaceId: string, result: Awaited<ReturnType<typeof getWorkspacePlanState>>) => {
    if ("error" in result) return;
    setPlanCache((prev) => ({
      ...prev,
      [workspaceId]: {
        slug: result.plan.slug,
        workspaceLimit: result.plan.workspace_limit,
        competitorLimit: result.plan.competitor_limit,
        trialEndsAt: result.trialEndsAt,
        canStartTrial: result.canStartTrial,
      },
    }));
  }, []);

  // Warm every workspace's plan so a later switch has nothing to wait for.
  const workspaceIdsKey = workspaces.map((w) => w.id).join(",");
  useEffect(() => {
    for (const id of workspaceIdsKey ? workspaceIdsKey.split(",") : []) {
      if (id !== activeWorkspaceId) getWorkspacePlanState(id).then((r) => storePlan(id, r));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per workspace list
  }, [workspaceIdsKey, storePlan]);

  // Bumped after the opt-in trial starts, to reload the plan it unlocked.
  const [planVersion, setPlanVersion] = useState(0);
  // Always refresh the active workspace, so a plan change shows up.
  useEffect(() => {
    if (!activeWorkspaceId) return;
    getWorkspacePlanState(activeWorkspaceId).then((r) => storePlan(activeWorkspaceId, r));
  }, [activeWorkspaceId, planVersion, storePlan]);

  // Bounce away from a product area the current member's access doesn't cover
  // for the active workspace — mirrors the sections hidden in DashboardSidebar,
  // so a stale/bookmarked/typed-in URL can't be used to reach a gated page.
  useEffect(() => {
    const required = requiredAccessFor(pathname);
    if (required && !currentAccess.includes(required)) {
      router.replace("/dashboard");
    }
  }, [pathname, currentAccess, router]);

  // Invoked by DashboardSearch when the user picks an app while sitting on an
  // app-agnostic page — updates the active app in place instead of navigating
  // away to Report, which is what URL-driven selection (params.id / preview
  // route) does via the effect above.
  function selectApp(entry: Omit<RecentEntry, "timestamp">) {
    if (entry.trackedId) {
      document.cookie = `lastAppId=${entry.trackedId}; path=/; max-age=${COOKIE_MAX_AGE}; SameSite=Lax`;
      document.cookie = `lastPreview=; path=/; max-age=0; SameSite=Lax`;
      setSavedAppId(entry.trackedId);
      setSavedPreview(undefined);
      const app = allApps.find(a => a.id === entry.trackedId);
      if (app) {
        document.cookie = `lastWorkspaceId=${app.workspace_id}; path=/; max-age=${COOKIE_MAX_AGE}; SameSite=Lax`;
        setSavedWorkspaceId(app.workspace_id);
      }
      return;
    }
    const sp = new URLSearchParams();
    sp.set("bundleId", entry.bundleId);
    sp.set("storeId", entry.storeId);
    sp.set("store", entry.store);
    sp.set("name", entry.name);
    if (entry.iconUrl) sp.set("icon", entry.iconUrl);
    sp.set("country", entry.country);
    const query = `?${sp.toString()}`;
    document.cookie = `lastPreview=${encodeURIComponent(query)}; path=/; max-age=${COOKIE_MAX_AGE}; SameSite=Lax`;
    setSavedPreview(query);
    // Intentionally do NOT clear savedAppId — same reasoning as the effect above.
  }

  const staysInPlace = STAY_IN_PLACE_PREFIXES.some(p => pathname.startsWith(p));
  const activeSection = sectionFromPath(pathname, isOnPreview, searchParams.get("page"));

  // Used by DashboardSearch on app-scoped pages (Report/Metadata/preview) to
  // build a link to the same sub-page for the newly selected app, instead of
  // always linking to Report.
  function hrefForApp(entry: {
    trackedId?: string;
    bundleId: string;
    storeId: string;
    store: "ios" | "android";
    name: string;
    iconUrl: string | null;
    country: string;
  }): string {
    if (entry.trackedId) return `/dashboard/apps/${entry.trackedId}/${activeSection}`;
    const sp = new URLSearchParams();
    sp.set("bundleId", entry.bundleId);
    sp.set("storeId", entry.storeId);
    sp.set("store", entry.store);
    sp.set("name", entry.name);
    if (entry.iconUrl) sp.set("icon", entry.iconUrl);
    sp.set("country", entry.country);
    sp.set("page", activeSection);
    return `/dashboard/preview?${sp.toString()}`;
  }

  // Mirrors displayApp's priority: while on preview, use the live query string;
  // otherwise fall back to the persisted savedPreview so sidebar Metadata links
  // keep pointing at a previewed-but-not-tracked app after navigating away
  // (e.g. Keywords -> Metadata) instead of losing it to the generic fallback route.
  const metaOverrideHref = isOnPreview
    ? `/dashboard/preview${rawSearchClean}`
    : savedPreview
    ? `/dashboard/preview${savedPreview}`
    : undefined;

  const activePreviewPage = isOnPreview ? (searchParams.get("page") ?? "") : undefined;

  // displayApp is what non-metadata pages (keywords, etc.) show in their app header.
  // Recency determines priority: navigating to a tracked app always clears savedPreview,
  // so savedPreview being set means a preview was visited MORE RECENTLY than the tracked app.
  const displayApp: ActiveApp | undefined = (() => {
    const previewStr = isOnPreview ? rawSearchClean : (savedPreview ?? "");
    const previewApp: ActiveApp | undefined = (() => {
      if (!previewStr) return undefined;
      const sp = new URLSearchParams(previewStr.slice(1));
      const name = sp.get("name");
      const store = sp.get("store") as "ios" | "android" | null;
      if (!name || !store) return undefined;
      const bundleId = sp.get("bundleId") ?? undefined;
      const country = sp.get("country") ?? null;
      // Cross-reference allApps so a preview that's since been followed shows
      // as followed in the header instead of always reading as untracked.
      const matched = allApps.find(a =>
        a.bundle_id === bundleId &&
        a.store === store &&
        (a.country ?? "US").toUpperCase() === (country ?? "US").toUpperCase()
      );
      return {
        id: matched?.id,
        bundle_id: bundleId,
        store_id: sp.get("storeId") ?? undefined,
        name, icon_url: sp.get("icon") ?? null, store, country,
        created_at: matched?.created_at, ipad_only: matched?.ipad_only,
      };
    })();
    // On the preview route itself: always show the currently previewed app
    if (isOnPreview) return previewApp;
    // savedPreview set = preview was navigated to after the last tracked app → preview wins
    if (savedPreview) return previewApp ?? (lastTrackedApp ? {
      id: lastTrackedApp.id, bundle_id: lastTrackedApp.bundle_id, store_id: lastTrackedApp.store_id,
      name: lastTrackedApp.name, icon_url: lastTrackedApp.icon_url, store: lastTrackedApp.store, country: lastTrackedApp.country,
      created_at: lastTrackedApp.created_at, ipad_only: lastTrackedApp.ipad_only,
    } : undefined);
    // No savedPreview = tracked app is more recent (or only tracked apps exist)
    return lastTrackedApp ? {
      id: lastTrackedApp.id, bundle_id: lastTrackedApp.bundle_id, store_id: lastTrackedApp.store_id,
      name: lastTrackedApp.name, icon_url: lastTrackedApp.icon_url, store: lastTrackedApp.store, country: lastTrackedApp.country,
      created_at: lastTrackedApp.created_at, ipad_only: lastTrackedApp.ipad_only,
    } : previewApp;
  })();

  return (
    <ThemeProvider initialTheme={initialTheme}>
    <WorkspaceProvider value={activeWorkspaceId ?? ""}>
    <WorkspaceNameProvider value={activeWorkspace?.name ?? ""}>
    <PlanProvider value={planSlug}>
    <CompetitorLimitProvider value={competitorLimit}>
    <TrialEndsAtProvider value={trialEndsAt}>
    <ActiveAppProvider value={displayApp}>
    <ActiveAppResolvingProvider value={!appResolved && !displayApp}>
    <SelectAppProvider value={selectApp}>
    <AllAppsProvider value={allApps}>
    <NavigationGuardProvider value={{ guardMessage, setGuardMessage }}>
    <SidebarTourProvider value={{ ...sidebarTour, setSidebarTour }}>
      <div className="flex h-screen bg-[#0e0e10] light:bg-[#f7f7f8] overflow-hidden" onClickCapture={handleNavClickCapture}>
        <DashboardSidebar
          currentPath={pathname}
          workspaces={workspaces}
          activeWorkspaceId={activeWorkspaceId}
          activeAppId={lastTrackedApp?.id}
          metaOverrideHref={metaOverrideHref}
          activePreviewPage={activePreviewPage}
          access={currentAccess}
          role={currentRole}
          planSlug={planSlug}
          planLoading={planLoading}
          workspaceLimit={workspaceLimit}
          initialCollapsed={initialSidebarCollapsed}
          initialSections={initialSidebarSections}
          isMobileOpen={mobileNavOpen}
          onMobileClose={() => setMobileNavOpen(false)}
        />
        <div className="flex-1 flex flex-col min-w-0 overflow-hidden bg-[#0e0e10] light:bg-[#f7f7f8]">
          <div className="flex items-center gap-3 border-b border-white/[0.07] light:border-black/[0.08] px-4 py-3 lg:hidden">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="rounded-lg p-1.5 text-gray-400 light:text-gray-500 hover:bg-white/5 light:hover:bg-black/[0.05] hover:text-white light:hover:text-gray-900 transition-colors"
              aria-label="Open navigation"
            >
              <Bars3Icon className="size-5" />
            </button>
            <span className="text-sm font-medium text-white light:text-gray-900 truncate">
              {activeWorkspace?.name ?? "My Workspace"}
            </span>
          </div>
          {!hideSearchAndBanner && (
            // empty:hidden drops the wrapper's margins when neither banner renders.
            <div className="mx-6 mt-6 mb-4 flex flex-col gap-3 empty:hidden">
              {activeWorkspaceId && (
                <PromoBanner
                  workspaceId={activeWorkspaceId}
                  // The trial goes on the user's own plan, so it's only offered
                  // in workspaces they own (a member sees the owner's plan).
                  canStartTrial={canStartTrial && currentRole === "owner"}
                  onTrialStarted={() => { setPlanVersion((v) => v + 1); router.refresh(); }}
                />
              )}
              <ReviewPromptBanner />
            </div>
          )}
          {!hideSearchAndBanner && (
            <DashboardSearch
              apps={activeWorkspaceApps}
              workspaceId={activeWorkspaceId ?? ""}
              stayInPlace={staysInPlace}
              onSelectApp={selectApp}
              hrefForApp={hrefForApp}
            />
          )}
          <div className="flex-1 min-h-0 overflow-hidden">
            {isWorkspaceFrozen && activeWorkspace
              ? <WorkspaceFrozen workspaceName={activeWorkspace.name} />
              : children}
          </div>
        </div>
      </div>
      {pendingHref && guardMessage && (
        <LeaveConfirmDialog
          message={guardMessage}
          onCancel={() => setPendingHref(null)}
          onConfirm={() => { window.location.href = pendingHref; }}
        />
      )}
      <Onboarding
        hasApp={activeWorkspaceApps.length > 0}
        workspaceId={activeWorkspaceId ?? ""}
        initialShow={initialShowOnboarding ?? false}
      />
    </SidebarTourProvider>
    </NavigationGuardProvider>
    </AllAppsProvider>
    </SelectAppProvider>
    </ActiveAppResolvingProvider>
    </ActiveAppProvider>
    </TrialEndsAtProvider>
    </CompetitorLimitProvider>
    </PlanProvider>
    </WorkspaceNameProvider>
    </WorkspaceProvider>
    </ThemeProvider>
  );
}
