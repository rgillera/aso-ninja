"use client";

import { useEffect, useState } from "react";
import { ArrowTopRightOnSquareIcon, EyeIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { getUserDetailsAction, type AdminUserApp, type AdminUserDetails } from "@/features/admin/actions";
import { formatDuration, planBadgeClass, proTrialTitle } from "@/features/admin/format";
import type { OutreachProgress } from "@/features/admin/outreach";
import type { AdminPaneUser } from "@/features/admin/types";
import { storeUrl } from "@/features/market/compare/types";
import { useResizablePane } from "@/features/admin/useResizablePane";

// The right side of the Users and Audit Outreach split views: one user's activity, apps and
// keywords, so checking them doesn't take a "View as" trip to the dashboard.

const KEYWORDS_SHOWN = 10;

function formatDate(iso: string | null): string {
  if (!iso) return "Never";
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function AppCard({ app }: { app: AdminUserApp }) {
  const [showAll, setShowAll] = useState(false);
  const keywords = showAll ? app.keywords : app.keywords.slice(0, KEYWORDS_SHOWN);

  return (
    <section className="rounded-xl bg-[#141417] light:bg-white p-4">
      <div className="flex items-center gap-3">
        {app.iconUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={app.iconUrl} alt="" className="size-9 shrink-0 rounded-lg" />
        ) : (
          <div className="size-9 shrink-0 rounded-lg bg-white/[0.06] light:bg-black/[0.05]" />
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-white light:text-gray-900" title={app.name}>{app.name}</p>
          <p className="text-xs text-gray-500">
            {app.store === "ios" ? "App Store" : "Google Play"}
            {app.country && ` · ${app.country}`} · Added {formatDate(app.createdAt)}
            {app.frozen && " · Paused by plan limit"}
          </p>
        </div>
        <a
          href={storeUrl({ store: app.store, storeId: app.storeId, bundleId: app.bundleId }, app.country ?? "US")}
          target="_blank"
          rel="noreferrer"
          title="Open store listing"
          aria-label={`Open store listing for ${app.name}`}
          className="shrink-0 rounded-lg p-1.5 text-gray-500 hover:bg-white/[0.06] light:hover:bg-black/[0.05] hover:text-gray-300 light:hover:text-gray-700 transition-colors"
        >
          <ArrowTopRightOnSquareIcon className="size-4" />
        </a>
      </div>

      {app.competitors.length > 0 && (
        <p className="mt-3 text-xs text-gray-500">
          Competitors: <span className="text-gray-300 light:text-gray-700">{app.competitors.join(", ")}</span>
        </p>
      )}

      {app.keywords.length === 0 ? (
        <p className="mt-3 text-xs text-gray-500">No keywords tracked.</p>
      ) : (
        <>
          <table className="mt-3 w-full text-xs">
            <thead>
              <tr className="text-left text-gray-500">
                <th className="py-1.5 font-medium">Keyword ({app.keywords.length.toLocaleString()})</th>
                <th className="w-16 py-1.5 text-right font-medium">Rank</th>
                <th className="w-16 py-1.5 text-right font-medium">Volume</th>
                <th className="w-16 py-1.5 text-right font-medium">Difficulty</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05] light:divide-black/[0.06] tabular-nums">
              {keywords.map((k) => (
                <tr key={k.id}>
                  <td className="py-1.5 pr-2 break-words text-gray-300 light:text-gray-700">{k.term}</td>
                  <td className="py-1.5 text-right text-gray-300 light:text-gray-700">{k.rank != null ? `#${k.rank}` : "–"}</td>
                  <td className="py-1.5 text-right text-gray-500">{k.volume ?? "–"}</td>
                  <td className="py-1.5 text-right text-gray-500">{k.difficulty ?? "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {app.keywords.length > KEYWORDS_SHOWN && (
            <button
              type="button"
              onClick={() => setShowAll((v) => !v)}
              className="mt-2 text-xs font-medium text-indigo-400 light:text-indigo-600 hover:underline"
            >
              {showAll ? "Show fewer" : `Show all ${app.keywords.length.toLocaleString()}`}
            </button>
          )}
        </>
      )}
    </section>
  );
}

// Mounted with key={user.id}, so each user starts from a clean loading state.
function UserDetails({ user, outreach: liveOutreach }: { user: AdminPaneUser; outreach?: OutreachProgress }) {
  const [details, setDetails] = useState<AdminUserDetails | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    getUserDetailsAction(user.id)
      .then((d) => { if (!cancelled) setDetails(d); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [user.id, attempt]);

  const stats = [
    { label: "Joined", value: formatDate(user.createdAt) },
    { label: "Last active", value: formatDate(user.lastActiveAt) },
    { label: "Time used", value: formatDuration(user.activeSeconds) },
    { label: "Visits", value: user.visitCount.toLocaleString() },
    { label: "Days active", value: user.activeDays.toLocaleString() },
    { label: "Pricing views", value: user.subscriptionPageViews.toLocaleString() },
  ];
  const outreach = liveOutreach ?? details?.outreach;

  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl bg-white/[0.07] light:bg-black/[0.08] @md:grid-cols-3">
        {stats.map((s) => (
          <div key={s.label} className="bg-[#141417] light:bg-white px-4 py-3">
            <dt className="text-[11px] text-gray-500">{s.label}</dt>
            <dd className="mt-0.5 text-sm font-medium text-white light:text-gray-900">{s.value}</dd>
          </div>
        ))}
      </dl>

      {outreach?.emailedAt && (
        <p className="text-xs text-gray-500">
          Free audit: emailed {formatDate(outreach.emailedAt)}
          {outreach.followedUpAt && `, followed up ${formatDate(outreach.followedUpAt)}`}
          {outreach.repliedAt && `, replied ${formatDate(outreach.repliedAt)}`}
        </p>
      )}

      {failed ? (
        <div role="alert" className="rounded-xl bg-red-500/10 px-4 py-3 text-sm text-red-400 light:text-red-600">
          Couldn&apos;t load this user&apos;s apps.{" "}
          <button type="button" onClick={() => { setFailed(false); setAttempt((n) => n + 1); }} className="font-medium underline">
            Try again
          </button>
        </div>
      ) : !details ? (
        <div className="space-y-3" role="status" aria-label="Loading apps and keywords">
          {[0, 1].map((i) => <div key={i} className="h-32 animate-pulse rounded-xl bg-white/[0.04] light:bg-black/[0.04]" />)}
        </div>
      ) : details.apps.length === 0 ? (
        <p className="py-6 text-center text-sm text-gray-500">This user hasn&apos;t added an app.</p>
      ) : (
        details.apps.map((app) => <AppCard key={app.id} app={app} />)
      )}
    </div>
  );
}

export function AdminUserPane({ user, outreach, onClose, onViewAs, viewAsDisabled = false }: {
  user: AdminPaneUser;
  // From a page that already tracks it (Audit Outreach), so marking a step
  // shows here right away. Otherwise it loads with the apps.
  outreach?: OutreachProgress;
  onClose: () => void;
  // Leave out to hide the View as button.
  onViewAs?: () => void;
  viewAsDisabled?: boolean;
}) {
  const { width, startResize } = useResizablePane("admin-users-pane");
  const iconButton = "shrink-0 rounded-lg p-1.5 text-gray-500 hover:bg-white/[0.06] light:hover:bg-black/[0.05] hover:text-gray-300 light:hover:text-gray-700 disabled:opacity-40 transition-colors";

  return (
    // Same layout as Keyword Research's pane: beside the table from xl up (the
    // table keeps 640px), sliding over it below that.
    <aside
      aria-label={`Details for ${user.email}`}
      style={{ "--pane-w": `${width}px` } as React.CSSProperties}
      className="absolute inset-y-0 right-0 z-30 w-full sm:w-[440px] bg-[#0e0e10] light:bg-[#f7f7f8] shadow-2xl shadow-black/40 border-l border-white/[0.07] light:border-black/[0.08] xl:relative xl:z-auto xl:shrink-0 xl:shadow-none xl:w-[max(380px,min(var(--pane-w),calc(100%-640px)))]"
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize details"
        onPointerDown={startResize}
        className="absolute inset-y-0 -left-1 z-10 hidden w-2 cursor-col-resize xl:block hover:bg-indigo-500/30 active:bg-indigo-500/40 transition-colors"
      />
      <div className="@container flex h-full flex-col">
        <div className="flex shrink-0 items-center gap-2 border-b border-white/[0.07] light:border-black/[0.08] px-4 py-2.5">
          <p className="min-w-0 truncate text-sm font-medium text-white light:text-gray-900" title={user.email}>{user.email}</p>
          <span
            className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${planBadgeClass(user)}`}
            title={proTrialTitle(user.proTrialEndsAt)}
          >
            {user.planName}
          </span>
          <div className="ml-auto flex shrink-0">
            {onViewAs && !user.isSuperAdmin && (
              <button type="button" onClick={onViewAs} disabled={viewAsDisabled} title="View as this user (view only)" aria-label={`View as ${user.email}`} className={iconButton}>
                <EyeIcon className="size-4" />
              </button>
            )}
            <button type="button" onClick={onClose} title="Close" aria-label="Close details" className={iconButton}>
              <XMarkIcon className="size-4" />
            </button>
          </div>
        </div>
        <UserDetails key={user.id} user={user} outreach={outreach} />
      </div>
    </aside>
  );
}
