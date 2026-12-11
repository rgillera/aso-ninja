"use client";

import { useState, useRef, useEffect, useSyncExternalStore } from "react";
import type { SidebarSection, SidebarSections } from "./sidebarSections";
import {
  ChevronDownIcon,
  Squares2X2Icon,
  MagnifyingGlassIcon,
  PlusIcon,
  CheckIcon,
  Cog6ToothIcon,
  DocumentChartBarIcon,
  EyeIcon,
  ClockIcon,
  PuzzlePieceIcon,
  ArrowTrendingUpIcon,
  ListBulletIcon,
  UserCircleIcon,
  CreditCardIcon,
  LockClosedIcon,
  BeakerIcon,
  MapIcon,
  ChartBarIcon,
  LightBulbIcon,
  AdjustmentsHorizontalIcon,
  MagnifyingGlassCircleIcon,
  ScaleIcon,
  BanknotesIcon,
  DocumentMagnifyingGlassIcon,
  ChevronDoubleLeftIcon,
  ChevronDoubleRightIcon,
} from "@heroicons/react/24/outline";
import { FreeAuditSidebarLink } from "./FreeAuditSidebarLink";
import CreateWorkspace from "@/features/workspace/CreateWorkspace";
import { isPlanAtLeast, PLAN_BADGE } from "@/features/subscription/planTiers";
import { useSidebarTour } from "@/features/dashboard/SidebarTourContext";
import { useTrialEndsAt, trialDaysLeft } from "@/features/dashboard/PlanContext";
import { TourTooltip, TourPulse } from "@/features/onboarding/TourTooltip";
import { TOUR_STEPS } from "@/features/onboarding/tour";
import type { PlanSlug, Workspace, WorkspaceAccess, WorkspaceRole } from "@/libs/contracts";

// A grey lock on links above the viewer's plan; the plan name shows on hover.
// Kept quiet so locked items don't outshout the labels.
function PlanLockBadge({ minPlan }: { minPlan: PlanSlug }) {
  const label = PLAN_BADGE[minPlan].label;
  return (
    <span
      className="shrink-0 text-gray-600 light:text-gray-400"
      title={`Requires the ${label} plan or above`}
      aria-label={`Requires ${label}`}
    >
      <LockClosedIcon className="size-3.5" />
    </span>
  );
}

// "NEW" on a nav link, for users who were already here before it launched
// (anyone with a workspace created before launchedOn). Signups after that
// meet it as part of the product, not as news. Hidden once they've opened
// the page, and for everyone after showUntil.
type NewBadge = { launchedOn: string; showUntil: string };

const SEEN_KEY_PREFIX = "nav-new-seen:";

function readSeen(href: string): boolean {
  try { return localStorage.getItem(SEEN_KEY_PREFIX + href) === "1"; } catch { return false; }
}

function markSeen(href: string) {
  try { localStorage.setItem(SEEN_KEY_PREFIX + href, "1"); } catch {}
}

const noopSubscribe = () => () => {};

function NewLinkBadge({ href, badge, workspaces, currentPath }: { href: string; badge: NewBadge; workspaces: Workspace[]; currentPath: string }) {
  // Client-only read (localStorage): the server snapshot says "seen", so the
  // badge never renders on the server and can't cause a hydration mismatch.
  const seen = useSyncExternalStore(noopSubscribe, () => readSeen(href), () => true);
  const onPage = currentPath.startsWith(href);
  useEffect(() => { if (onPage) markSeen(href); }, [onPage, href]);

  const today = new Date().toISOString().slice(0, 10);
  const isPastUser = workspaces.some((w) => w.created_at.slice(0, 10) < badge.launchedOn);
  if (seen || onPage || today > badge.showUntil || !isPastUser) return null;
  return (
    <span className="shrink-0 rounded px-1.5 py-0.5 text-[9px] font-bold leading-none bg-red-500 text-white">NEW</span>
  );
}

// Desktop-only icon rail. Kept in a cookie, not localStorage, so the server
// renders the right width: nav links are full page loads, and a client-only
// read would flash the full sidebar on every one.
const COLLAPSED_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

function writeCollapsedCookie(value: boolean) {
  document.cookie = `sidebarCollapsed=${value ? "1" : "0"}; path=/; max-age=${COLLAPSED_COOKIE_MAX_AGE}; SameSite=Lax`;
}

// Which nav sections are open, kept in a cookie for the same reason as above.
function writeSectionsCookie(sections: Record<SidebarSection, boolean>) {
  const value = (Object.keys(sections) as SidebarSection[]).map((k) => `${k}:${sections[k] ? 1 : 0}`).join(",");
  document.cookie = `sidebarSections=${value}; path=/; max-age=${COLLAPSED_COOKIE_MAX_AGE}; SameSite=Lax`;
}

// Section label in the full sidebar; a hairline in the icon rail. In the full
// sidebar the label is a toggle that collapses the section's links.
function SectionHeading({
  label,
  rail,
  open,
  onToggle,
}: {
  label: string;
  rail: boolean;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className={`group w-full flex items-center justify-between px-3 pb-1 text-xs font-medium text-gray-500 light:text-gray-400 hover:text-gray-300 light:hover:text-gray-600 transition-colors ${rail ? "lg:hidden" : ""}`}
      >
        <span>{label}</span>
        <ChevronDownIcon className={`size-3 transition ${open ? "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" : "-rotate-90"}`} />
      </button>
      {rail && <div className="hidden lg:block mx-3 mb-2 border-t border-white/[0.07] light:border-black/[0.08]" />}
    </>
  );
}

const LONG_TAIL_HREF = "/dashboard/keywords/combination";

// Labels drop the "Keyword" prefix since they sit under the Keywords heading;
// fullLabel is the hover title in the icon rail, where there's no heading.
// Ordered by use: the everyday pages first, Pro+ tools last.
const keywordLinks: { label: string; fullLabel: string; href: string; icon: typeof MagnifyingGlassIcon; minPlan?: PlanSlug; newBadge?: NewBadge }[] = [
  { label: "Research", fullLabel: "Keyword Research", href: "/dashboard/keywords/research", icon: MagnifyingGlassIcon },
  { label: "Performance", fullLabel: "Keyword Performance", href: "/dashboard/keywords/performance", icon: ArrowTrendingUpIcon },
  { label: "Inspector", fullLabel: "Keyword Inspector", href: "/dashboard/keywords/inspector", icon: DocumentMagnifyingGlassIcon, minPlan: "pro", newBadge: { launchedOn: "2026-10-19", showUntil: "2026-11-18" } },
  { label: "Long Tail", fullLabel: "Long Tail Keywords", href: LONG_TAIL_HREF, icon: PuzzlePieceIcon, minPlan: "pro" },
  { label: "Ranked", fullLabel: "Ranked Keywords", href: "/dashboard/keywords/ranked", icon: ListBulletIcon, minPlan: "pro_plus" },
  { label: "Simulator", fullLabel: "Keyword Simulator", href: "/dashboard/keywords/simulator", icon: BeakerIcon, minPlan: "pro_plus" },
];

const marketLinks: { label: string; href: string; icon: typeof MagnifyingGlassIcon; minPlan?: PlanSlug }[] = [
  { label: "App Explorer", href: "/dashboard/market/explorer", icon: MagnifyingGlassCircleIcon, minPlan: "pro" },
  { label: "Compare Apps", href: "/dashboard/market/compare", icon: ScaleIcon, minPlan: "pro" },
];

// Bid Suggestions works with zero setup (just tracked keywords), so it stays
// a standalone top-level link. The other three all read from a connected
// Apple Search Ads account, so they're grouped under a collapsible "Campaign
// Data" parent — same convention as Keywords/Metadata below (a category
// collapses once it holds 3+ related items).
const asaAccountLinks: { label: string; href: string; icon: typeof MagnifyingGlassIcon; minPlan?: PlanSlug }[] = [
  { label: "Active Bids", href: "/dashboard/asa/active-bids", icon: ChartBarIcon, minPlan: "pro" },
  { label: "Spend Insights", href: "/dashboard/asa/spend-insights", icon: LightBulbIcon, minPlan: "pro" },
  { label: "Efficiency", href: "/dashboard/asa/efficiency", icon: AdjustmentsHorizontalIcon, minPlan: "pro" },
];

type Props = {
  currentPath?: string;
  workspaces: Workspace[];
  activeWorkspaceId?: string;
  activeAppId?: string;
  /** When set, the Reports and Metadata links use this href instead of building /apps/[id]/... */
  metaOverrideHref?: string;
  /** Which preview sub-page is currently active ("" = report, "timeline", etc.) */
  activePreviewPage?: string;
  /** Which product areas the current member has access to in the active workspace */
  access: WorkspaceAccess[];
  /** The current member's role in the active workspace — only owners can manage billing */
  role?: WorkspaceRole;
  planSlug?: PlanSlug;
  /** The active workspace's plan hasn't loaded yet: hide the plan pill rather than show another workspace's */
  planLoading?: boolean;
  /** Max workspaces the current user may own under their plan; null = unlimited */
  workspaceLimit?: number | null;
  /** Collapsed to the icon rail on first render, from the sidebarCollapsed cookie */
  initialCollapsed?: boolean;
  /** Open/closed nav sections from the sidebarSections cookie */
  initialSections?: SidebarSections;
  /** Below the lg breakpoint the sidebar renders as an off-canvas drawer, shown when true */
  isMobileOpen?: boolean;
  /** Closes the drawer — backdrop click, a nav link click, or Escape */
  onMobileClose?: () => void;
};

function workspaceInitial(name: string) {
  return name.charAt(0).toUpperCase();
}

export default function DashboardSidebar({
  currentPath = "",
  workspaces,
  activeWorkspaceId,
  activeAppId,
  metaOverrideHref,
  activePreviewPage,
  access,
  role,
  planSlug = "free",
  planLoading = false,
  workspaceLimit,
  initialCollapsed = false,
  initialSections = {},
  isMobileOpen = false,
  onMobileClose,
}: Props) {
  // During the signup Pro trial the footer pill reads "Pro trial" instead of
  // just "Pro", kept short so it fits beside "Manage Plan".
  const trialEndsAt = useTrialEndsAt();
  const trialDays = trialEndsAt ? trialDaysLeft(trialEndsAt) : null;
  const planBadge = trialDays === null
    ? PLAN_BADGE[planSlug]
    : { label: "Pro trial", className: PLAN_BADGE.pro.className };
  const canManagePlan = role === "owner";
  const canCreateWorkspace = workspaceLimit == null || workspaces.length < workspaceLimit;
  const hasAsoIntelligence = access.includes("aso_intelligence");
  const hasMarketIntelligence = access.includes("market_intelligence");
  const hasAsaIntelligence = access.includes("asa_intelligence");
  const isOnPreviewRoute = currentPath === "/dashboard/preview";
  const isOnReport =
    currentPath.startsWith("/dashboard/report") ||
    currentPath.endsWith("/report") ||
    (isOnPreviewRoute && (activePreviewPage === "report" || activePreviewPage === ""));
  const isOnMetadataPreview =
    !isOnReport && (
      (isOnPreviewRoute && activePreviewPage === "preview") ||
      currentPath.startsWith("/dashboard/metadata/preview") ||
      (!isOnPreviewRoute && currentPath.endsWith("/preview"))
    );
  const isOnTimeline =
    (isOnPreviewRoute && activePreviewPage === "timeline") ||
    currentPath.startsWith("/dashboard/metadata/timeline") ||
    (!isOnPreviewRoute && currentPath.endsWith("/timeline"));
  const [open, setOpen] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  // Saved choice from the cookie; otherwise Keywords starts open
  // and the others closed. The section holding the current page always opens.
  const [sectionOpen, setSectionOpen] = useState<Record<SidebarSection, boolean>>(() => ({
    keyword: (initialSections.keyword ?? true) || keywordLinks.some((l) => currentPath.startsWith(l.href)),
    asa: (initialSections.asa ?? false) || currentPath.startsWith("/dashboard/asa"),
    market: (initialSections.market ?? false) || marketLinks.some((l) => currentPath.startsWith(l.href)),
  }));
  const toggleSection = (key: SidebarSection) =>
    setSectionOpen((s) => {
      const next = { ...s, [key]: !s[key] };
      writeSectionsCookie(next);
      return next;
    });
  const [asaAccountOpen, setAsaAccountOpen] = useState(
    asaAccountLinks.some((l) => currentPath.startsWith(l.href))
  );

  function reportHref() {
    if (metaOverrideHref) return `${metaOverrideHref}&page=report`;
    if (activeAppId) return `/dashboard/apps/${activeAppId}/report`;
    return activeWorkspaceId ? `/dashboard/report?ws=${activeWorkspaceId}` : "/dashboard/report";
  }

  function metadataPreviewHref() {
    if (metaOverrideHref) return `${metaOverrideHref}&page=preview`;
    if (activeAppId) return `/dashboard/apps/${activeAppId}/preview`;
    return activeWorkspaceId ? `/dashboard/metadata/preview?ws=${activeWorkspaceId}` : "/dashboard/metadata/preview";
  }

  function timelineHref() {
    if (metaOverrideHref) return `${metaOverrideHref}&page=timeline`;
    if (activeAppId) return `/dashboard/apps/${activeAppId}/timeline`;
    return activeWorkspaceId ? `/dashboard/metadata/timeline?ws=${activeWorkspaceId}` : "/dashboard/metadata/timeline";
  }

  const ref = useRef<HTMLDivElement>(null);
  const { active: tourActive, onAdvance: onAdvanceTour } = useSidebarTour();
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  // The tour's last step points at a nav label, so it always gets the full sidebar.
  // All rail styling is lg:-prefixed: the mobile drawer is always full width.
  const rail = collapsed && !tourActive;
  const railHide = rail ? "lg:hidden" : "";
  const railLink = rail ? "lg:justify-center lg:px-0" : "";
  // The tour points at a Keywords link, so that section stays open.
  const keywordOpen = sectionOpen.keyword || tourActive;
  // A closed section hides its links in the full sidebar; the icon rail has no
  // headings to reopen it with, so there they always show.
  const sectionBody = (isOpen: boolean) => (isOpen ? "" : rail ? "hidden lg:block" : "hidden");
  const navRef = useRef<HTMLElement>(null);
  // The tour ends on Keyword Performance: where the keywords they just
  // researched get tracked day by day from here on. (Long Tail, the other
  // next step, is already a tab in Keyword Research's side pane.)
  const tourLink = "/dashboard/keywords/performance";

  const active = workspaces.find((w) => w.id === activeWorkspaceId) ?? workspaces[0];

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  // Escape closes the mobile drawer — has no effect once lg: forces it open/static
  useEffect(() => {
    if (!isMobileOpen) return;
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") onMobileClose?.();
    }
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [isMobileOpen, onMobileClose]);

  return (
    <>
    {showCreate && <CreateWorkspace onClose={() => setShowCreate(false)} />}
    {isMobileOpen && (
      <div
        className="fixed inset-0 z-40 bg-black/60 lg:hidden"
        onClick={onMobileClose}
        aria-hidden="true"
      />
    )}
    <aside
      onClick={(e) => {
        // Nav links do a full page navigation (plain <a>, no client routing) so this
        // is mostly cosmetic — avoids the drawer visibly staying open mid-navigation.
        if ((e.target as HTMLElement).closest("a")) onMobileClose?.();
      }}
      className={`fixed inset-y-0 left-0 z-50 flex h-full w-72 max-w-[85vw] shrink-0 flex-col bg-[#0a0a0c] light:bg-white border-r border-white/[0.07] light:border-black/[0.08] transition-all duration-200 ease-in-out lg:static lg:z-auto lg:translate-x-0 ${
        isMobileOpen ? "translate-x-0" : "-translate-x-full"
      } ${rail ? "lg:w-16" : ""}`}
    >
      {/* Workspace switcher */}
      <div className={`relative p-3 border-b border-white/[0.07] light:border-black/[0.08] ${rail ? "lg:px-2" : ""}`} ref={ref}>
        <div className="group flex items-center rounded-lg hover:bg-white/5 light:hover:bg-black/[0.04] transition-colors">
          <button
            onClick={() => setOpen(!open)}
            title={rail ? active?.name ?? "My Workspace" : undefined}
            className={`flex flex-1 min-w-0 items-center gap-2.5 px-3 py-1.5 text-sm font-medium text-white light:text-gray-900 ${railLink}`}
          >
            <div className="flex size-6 shrink-0 items-center justify-center rounded bg-indigo-500 text-xs font-bold text-white">
              {active ? workspaceInitial(active.name) : "W"}
            </div>
            <span className={`truncate ${railHide}`}>{active?.name ?? "My Workspace"}</span>
          </button>
          <a
            href={active ? `/dashboard/settings/workspace/${active.id}` : "#"}
            title="Workspace settings"
            className={`shrink-0 rounded p-1.5 mr-1 transition-all ${railHide} ${
              currentPath.startsWith("/dashboard/settings/workspace")
                ? "text-indigo-400 light:text-indigo-600"
                : "opacity-0 group-hover:opacity-100 text-gray-500 hover:text-white light:hover:text-gray-900 hover:bg-white/10 light:hover:bg-black/[0.06]"
            }`}
          >
            <Cog6ToothIcon className="size-4" />
          </a>
          <ChevronDownIcon
            onClick={() => setOpen(!open)}
            className={`size-4 shrink-0 text-gray-500 mr-3 cursor-pointer transition-transform duration-150 ${open ? "rotate-180" : ""} ${railHide}`}
          />
        </div>

        {/* Collapse toggle, sitting on the sidebar's right edge at the header
            divider. Desktop only: below lg the sidebar is a drawer with its own close. */}
        {!tourActive && (
          <button
            type="button"
            onClick={() => {
              setCollapsed(!collapsed);
              writeCollapsedCookie(!collapsed);
            }}
            title={rail ? "Expand sidebar" : "Collapse sidebar"}
            aria-label={rail ? "Expand sidebar" : "Collapse sidebar"}
            className="absolute -right-3 bottom-0 z-30 hidden size-6 translate-y-1/2 items-center justify-center rounded-full bg-[#141417] light:bg-white text-gray-500 ring-1 ring-white/[0.1] light:ring-black/[0.1] shadow-md shadow-black/20 light:shadow-black/5 hover:text-white light:hover:text-gray-900 transition-colors lg:flex"
          >
            {rail ? <ChevronDoubleRightIcon className="size-3" /> : <ChevronDoubleLeftIcon className="size-3" />}
          </button>
        )}

        {open && (
          <div className={`absolute left-4 right-4 top-full z-50 mt-1 rounded-xl ${rail ? "lg:left-2 lg:right-auto lg:w-64" : ""} bg-[#141417] light:bg-white shadow-xl shadow-black/30 overflow-hidden`}>
            <div className="px-2 py-1.5">
              <p className="px-2 py-1 text-xs font-semibold uppercase tracking-widest text-gray-600 light:text-gray-400">
                Workspaces
              </p>
              <div className="mt-1 space-y-0.5">
                {workspaces.map((ws) => (
                  <a
                    key={ws.id}
                    href={`/dashboard?ws=${ws.id}`}
                    onClick={() => setOpen(false)}
                    className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-sm text-gray-300 light:text-gray-700 hover:bg-white/5 light:hover:bg-black/[0.04] hover:text-white light:hover:text-gray-900 transition-colors"
                  >
                    <div className={`flex size-6 shrink-0 items-center justify-center rounded text-xs font-bold text-white ${ws.id === active?.id ? "bg-indigo-500" : "bg-indigo-500/60"}`}>
                      {workspaceInitial(ws.name)}
                    </div>
                    <span className="flex-1 truncate">{ws.name}</span>
                    {ws.status === "frozen" && (
                      <span
                        className="inline-flex items-center gap-1 shrink-0 rounded-full bg-amber-500/10 px-1.5 py-px text-[10px] font-semibold text-amber-500 light:text-amber-700"
                        title="This workspace is over your plan's workspace limit and is paused."
                      >
                        <LockClosedIcon className="size-2.5" />
                        Paused
                      </span>
                    )}
                    {ws.id === active?.id && (
                      <CheckIcon className="size-3.5 text-indigo-400 light:text-indigo-600 shrink-0" />
                    )}
                  </a>
                ))}
              </div>
            </div>

            {canCreateWorkspace ? (
              <div className="border-t border-white/[0.07] light:border-black/[0.08] px-2 py-1.5">
                <button
                  onClick={() => { setOpen(false); setShowCreate(true); }}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-sm text-gray-500 hover:bg-white/5 light:hover:bg-black/[0.04] hover:text-white light:hover:text-gray-900 transition-colors"
                >
                  <PlusIcon className="size-4" />
                  Create workspace
                </button>
              </div>
            ) : (
              <div className="border-t border-white/[0.07] light:border-black/[0.08] px-4 py-2.5">
                <p className="text-xs text-gray-600 light:text-gray-400">
                  Your plan allows {workspaceLimit} workspace{workspaceLimit === 1 ? "" : "s"}.{" "}
                  <a
                    href="/dashboard/subscription"
                    onClick={() => setOpen(false)}
                    className="text-indigo-400 light:text-indigo-600 hover:text-indigo-300 light:hover:text-indigo-700 transition-colors"
                  >
                    Upgrade
                  </a>{" "}
                  to add more.
                </p>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Nav */}
      <nav
        ref={navRef}
        className={`flex-1 overflow-y-auto overflow-x-hidden p-2.5 space-y-0.5 transition-all ${rail ? "lg:px-2" : ""} ${
          tourActive ? "ring-2 ring-inset ring-indigo-400/70 rounded-lg" : ""
        }`}
      >
        <TourTooltip
          targetRef={navRef}
          active={tourActive}
          step={TOUR_STEPS.indexOf("sidebar") + 1}
          total={TOUR_STEPS.length}
          icon={<MapIcon className="size-4 text-indigo-400 light:text-indigo-600 shrink-0 mt-0.5" />}
          message={
            <>
              That&apos;s the tour. Check <span className="font-semibold text-white light:text-gray-900">Keywords › Performance</span> anytime to see how your keywords rank day by day, how you compare with competitors, and export a full report.
            </>
          }
          buttonLabel="Done"
          // Last step: Keywords Research's advance records the tour as
          // completed, however it's closed (Done, X, outside click).
          onAdvance={onAdvanceTour}
          anchor="right"
        />
        <a
          href={active ? `/dashboard?ws=${active.id}` : "/dashboard"}
          title={rail ? "My Apps" : undefined}
          className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${railLink} ${
            currentPath === "/dashboard"
              ? "bg-white/10 light:bg-indigo-50 text-white light:text-indigo-700"
              : "text-gray-400 light:text-gray-600 hover:bg-white/5 light:hover:bg-black/[0.04] hover:text-white light:hover:text-gray-900"
          }`}
        >
          <Squares2X2Icon className="size-5 shrink-0" />
          <span className={railHide}>My Apps</span>
        </a>

        {hasAsoIntelligence && (
        <>
        {/* Per-app pages, nested under My Apps since they show the selected
            app. The rail has no room for nesting, so it shows them flat. */}
        <div className={`ml-4 pl-3 border-l border-white/[0.07] light:border-black/[0.08] space-y-0.5 ${rail ? "lg:ml-0 lg:pl-0 lg:border-l-0" : ""}`}>
        <a
          href={reportHref()}
          title={rail ? "Reports" : undefined}
          className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${railLink} ${
            isOnReport
              ? "bg-white/10 light:bg-indigo-50 text-white light:text-indigo-700"
              : "text-gray-400 light:text-gray-600 hover:bg-white/5 light:hover:bg-black/[0.04] hover:text-white light:hover:text-gray-900"
          }`}
        >
          <DocumentChartBarIcon className="size-5 shrink-0" />
          <span className={railHide}>Reports</span>
        </a>

        <a
          href={metadataPreviewHref()}
          title={rail ? "Metadata" : undefined}
          className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${railLink} ${
            isOnMetadataPreview
              ? "bg-white/10 light:bg-indigo-50 text-white light:text-indigo-700"
              : "text-gray-400 light:text-gray-600 hover:bg-white/5 light:hover:bg-black/[0.04] hover:text-white light:hover:text-gray-900"
          }`}
        >
          <EyeIcon className="size-5 shrink-0" />
          <span className={railHide}>Metadata</span>
        </a>

        <a
          href={timelineHref()}
          title={rail ? "Timeline" : undefined}
          className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${railLink} ${
            isOnTimeline
              ? "bg-white/10 light:bg-indigo-50 text-white light:text-indigo-700"
              : "text-gray-400 light:text-gray-600 hover:bg-white/5 light:hover:bg-black/[0.04] hover:text-white light:hover:text-gray-900"
          }`}
        >
          <ClockIcon className="size-5 shrink-0" />
          <span className={`flex-1 ${railHide}`}>Timeline</span>
          {!rail && !isPlanAtLeast(planSlug, "pro") && <PlanLockBadge minPlan="pro" />}
        </a>
        </div>

        <div className="pt-3">
          <SectionHeading label="Keywords" rail={rail} open={keywordOpen} onToggle={() => toggleSection("keyword")} />
          <div className={`space-y-0.5 ${sectionBody(keywordOpen)}`}>
            {keywordLinks.map((link) => (
              <a
                key={link.href}
                href={link.href}
                title={rail ? link.fullLabel : undefined}
                className={`relative flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${railLink} ${
                  currentPath.startsWith(link.href)
                    ? "bg-white/10 light:bg-indigo-50 text-white light:text-indigo-700"
                    : "text-gray-400 light:text-gray-600 hover:bg-white/5 light:hover:bg-black/[0.04] hover:text-white light:hover:text-gray-900"
                } ${tourActive && link.href === tourLink ? "ring-1 ring-indigo-400/70" : ""}`}
              >
                {tourActive && link.href === tourLink && <TourPulse />}
                <link.icon className="size-5 shrink-0" />
                <span className={`flex-1 whitespace-nowrap ${railHide}`}>{link.label}</span>
                {link.newBadge && !rail && (
                  <NewLinkBadge href={link.href} badge={link.newBadge} workspaces={workspaces} currentPath={currentPath} />
                )}
                {link.minPlan && !rail && !isPlanAtLeast(planSlug, link.minPlan) && (
                  <PlanLockBadge minPlan={link.minPlan} />
                )}
              </a>
            ))}
          </div>
        </div>
        </>
        )}

        {hasAsaIntelligence && (
        <div className="pt-3">
          <SectionHeading label="Search Ads" rail={rail} open={sectionOpen.asa} onToggle={() => toggleSection("asa")} />
          <div className={`space-y-0.5 ${sectionBody(sectionOpen.asa)}`}>
            <a
              href="/dashboard/asa/bids"
              title={rail ? "Bid Suggestions" : undefined}
              className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${railLink} ${
                currentPath.startsWith("/dashboard/asa/bids")
                  ? "bg-white/10 light:bg-indigo-50 text-white light:text-indigo-700"
                  : "text-gray-400 light:text-gray-600 hover:bg-white/5 light:hover:bg-black/[0.04] hover:text-white light:hover:text-gray-900"
              }`}
            >
              <BanknotesIcon className="size-5 shrink-0" />
              <span className={`flex-1 ${railHide}`}>Bid Suggestions</span>
              {!rail && !isPlanAtLeast(planSlug, "pro") && <PlanLockBadge minPlan="pro" />}
            </a>

            {/* Campaign Data — collapsible: Active Bids, Spend Insights, Efficiency all read from a connected Apple Search Ads account */}
            <div className={`w-full flex items-center justify-between rounded-lg text-sm font-medium transition-colors ${railHide} ${
              asaAccountLinks.some((l) => currentPath.startsWith(l.href))
                ? "bg-white/10 light:bg-indigo-50 text-white light:text-indigo-700"
                : "text-gray-400 light:text-gray-600 hover:bg-white/5 light:hover:bg-black/[0.04] hover:text-white light:hover:text-gray-900"
            }`}>
              <a
                href="/dashboard/asa/active-bids"
                className="flex flex-1 items-center gap-3 px-3 py-2"
              >
                <ChartBarIcon className="size-5 shrink-0" />
                Campaign Data
              </a>
              <button
                type="button"
                onClick={() => setAsaAccountOpen((v) => !v)}
                className="pr-3 py-2"
              >
                <ChevronDownIcon
                  className={`size-3.5 text-gray-500 transition-transform duration-150 ${asaAccountOpen ? "rotate-180" : ""}`}
                />
              </button>
            </div>

            {/* The rail has no room for a nested group, so it shows the three flat */}
            {(asaAccountOpen || rail) && (
              <div className={`ml-4 pl-3 border-l border-white/[0.07] light:border-black/[0.08] space-y-0.5 ${
                rail ? `lg:ml-0 lg:pl-0 lg:border-l-0 ${asaAccountOpen ? "" : "hidden lg:block"}` : ""
              }`}>
                {asaAccountLinks.map((link) => (
                  <a
                    key={link.href}
                    href={link.href}
                    title={rail ? link.label : undefined}
                    className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${railLink} ${
                      currentPath.startsWith(link.href)
                        ? "text-white light:text-indigo-700 bg-white/10 light:bg-indigo-50"
                        : "text-gray-400 light:text-gray-600 hover:bg-white/5 light:hover:bg-black/[0.04] hover:text-white light:hover:text-gray-900"
                    }`}
                  >
                    <link.icon className="size-5 shrink-0" />
                    <span className={`flex-1 whitespace-nowrap ${railHide}`}>{link.label}</span>
                    {link.minPlan && !rail && !isPlanAtLeast(planSlug, link.minPlan) && (
                      <PlanLockBadge minPlan={link.minPlan} />
                    )}
                  </a>
                ))}
              </div>
            )}
          </div>
        </div>
        )}

        {hasMarketIntelligence && (
        <div className="pt-3">
          <SectionHeading label="Market" rail={rail} open={sectionOpen.market} onToggle={() => toggleSection("market")} />
          <div className={`space-y-0.5 ${sectionBody(sectionOpen.market)}`}>
            {marketLinks.map((link) => {
              const isActive = currentPath.startsWith(link.href);
              return (
                <a
                  key={link.href}
                  href={link.href}
                  title={rail ? link.label : undefined}
                  className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${railLink} ${
                    isActive
                      ? "bg-white/10 light:bg-indigo-50 text-white light:text-indigo-700"
                      : "text-gray-400 light:text-gray-600 hover:bg-white/5 light:hover:bg-black/[0.04] hover:text-white light:hover:text-gray-900"
                  }`}
                >
                  <link.icon className="size-5 shrink-0" />
                  <span className={`flex-1 ${railHide}`}>{link.label}</span>
                  {link.minPlan && !rail && !isPlanAtLeast(planSlug, link.minPlan) && (
                    <PlanLockBadge minPlan={link.minPlan} />
                  )}
                </a>
              );
            })}
          </div>
        </div>
        )}
      </nav>

      {/* Account footer */}
      <div className={`border-t border-white/[0.07] light:border-black/[0.08] p-2.5 space-y-0.5 ${rail ? "lg:px-2" : ""}`}>
        {/* Paid Pro / Pro+ don't get the audit pitch; the signup trial (slug "pro") still does. */}
        {!((planSlug === "pro" || planSlug === "pro_plus") && trialDays === null) && (
          <FreeAuditSidebarLink rail={rail} railHide={railHide} railLink={railLink} />
        )}
        {canManagePlan ? (
          <a
            href="/dashboard/subscription"
            title={rail ? `Manage Plan (${planBadge.label})` : undefined}
            className={`flex items-center gap-3 w-full rounded-lg px-3 py-2 text-left text-sm font-medium ${railLink} text-gray-500 hover:bg-white/5 light:hover:bg-black/[0.04] hover:text-white light:hover:text-gray-900 transition-colors`}
          >
            <CreditCardIcon className="size-5 shrink-0" />
            <span className={`flex-1 ${railHide}`}>Manage Plan</span>
            <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${railHide} ${planBadge.className} ${planLoading ? "invisible" : ""}`}>
              {planBadge.label}
            </span>
          </a>
        ) : (
          <div
            title="Only the workspace owner can manage the plan"
            className={`flex items-center gap-3 w-full rounded-lg px-3 py-2 text-left text-sm font-medium ${railLink} text-gray-600 cursor-not-allowed`}
          >
            <CreditCardIcon className="size-5 shrink-0" />
            <span className={`flex-1 ${railHide}`}>Manage Plan</span>
            <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium opacity-60 ${railHide} ${planBadge.className} ${planLoading ? "invisible" : ""}`}>
              {planBadge.label}
            </span>
          </div>
        )}
        <a
          href="/dashboard/settings/account"
          title={rail ? "Account settings" : undefined}
          className={`flex items-center gap-3 w-full rounded-lg px-3 py-2 text-left text-sm font-medium ${railLink} text-gray-500 hover:bg-white/5 light:hover:bg-black/[0.04] hover:text-white light:hover:text-gray-900 transition-colors`}
        >
          <UserCircleIcon className="size-5 shrink-0" />
          <span className={railHide}>Account settings</span>
        </a>

      </div>
    </aside>
    </>
  );
}
