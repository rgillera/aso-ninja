"use client";

import { useMemo, useState, useTransition } from "react";
import {
  MagnifyingGlassIcon,
  UsersIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronDoubleLeftIcon,
  ChevronDoubleRightIcon,
  ChevronUpIcon,
  ChevronDownIcon,
  ChevronUpDownIcon,
  ArrowDownTrayIcon,
  EyeIcon,
} from "@heroicons/react/24/outline";
import type { AdminUserRow } from "@/features/admin/types";
import { downloadCsv } from "@/features/aso/keywords/csvExport";
import { startImpersonationAction } from "@/features/admin/actions";
import { AdminUserPane } from "@/features/admin/AdminUserPane";
import { OUTREACH_STATUSES, outreachStatus, type OutreachStatus } from "@/features/admin/outreach";
import { formatDuration, planBadgeClass, proTrialTitle } from "@/features/admin/format";

type Props = {
  initialUsers: AdminUserRow[];
  // When the page was rendered; decides which follow-ups are due.
  nowMs: number;
};

// Where the free-audit emails stand, or null for anyone they aren't for
// (paid, still on trial, never had one).
function auditStatus(u: AdminUserRow, nowMs: number): OutreachStatus | null {
  return u.proTrialEnded && !u.isSuperAdmin ? outreachStatus(u.outreach, nowMs) : null;
}

type SortKey =
  | "email"
  | "planName"
  | "auditStatus"
  | "keywordCount"
  | "activeSeconds"
  | "visitCount"
  | "activeDays"
  | "subscriptionPageViews"
  | "createdAt"
  | "lastActiveAt";
type SortDirection = "asc" | "desc";

const SORT_COLUMNS: { key: SortKey; label: string; align?: "right" }[] = [
  { key: "email", label: "Email" },
  { key: "planName", label: "Plan" },
  { key: "auditStatus", label: "Audit status" },
  { key: "keywordCount", label: "Keywords", align: "right" },
  { key: "activeSeconds", label: "Time used", align: "right" },
  { key: "visitCount", label: "Visits", align: "right" },
  { key: "activeDays", label: "Days active", align: "right" },
  { key: "subscriptionPageViews", label: "Pricing views", align: "right" },
  { key: "createdAt", label: "Joined" },
  { key: "lastActiveAt", label: "Last active" },
];

const PAGE_SIZE = 25;

// The header's "active in last N days" count = signed in or used the app
// (ActivityHeartbeat) within this window. Sign-in alone undercounts: sessions refresh silently for weeks, so
// a daily user can go a long time without a new "Last login".
const ACTIVE_WINDOW_DAYS = 7;
const ACTIVE_WINDOW_MS = ACTIVE_WINDOW_DAYS * 24 * 60 * 60 * 1000;

function lastSeenMs(u: AdminUserRow): number {
  return Math.max(
    u.lastSignInAt ? new Date(u.lastSignInAt).getTime() : 0,
    u.lastActiveAt ? new Date(u.lastActiveAt).getTime() : 0
  );
}

function isRecentlyActive(u: AdminUserRow): boolean {
  const seen = lastSeenMs(u);
  return seen > 0 && Date.now() - seen <= ACTIVE_WINDOW_MS;
}


function formatDate(iso: string | null): string {
  if (!iso) return "Never";
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function formatDateTime(iso: string | null): string {
  if (!iso) return "Never";
  return new Date(iso).toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}


// In the order the emails go out; users they aren't for come last.
function auditOrder(u: AdminUserRow, nowMs: number): number {
  const status = auditStatus(u, nowMs);
  return status ? OUTREACH_STATUSES.findIndex((s) => s.id === status) : OUTREACH_STATUSES.length;
}

function compareValues(a: AdminUserRow, b: AdminUserRow, key: SortKey, nowMs: number): number {
  switch (key) {
    case "email":
      return a.email.localeCompare(b.email);
    case "planName":
      return a.planName.localeCompare(b.planName);
    case "auditStatus":
      return auditOrder(a, nowMs) - auditOrder(b, nowMs);
    case "keywordCount":
      return a.keywordCount - b.keywordCount;
    case "activeSeconds":
      return a.activeSeconds - b.activeSeconds;
    case "visitCount":
      return a.visitCount - b.visitCount;
    case "activeDays":
      return a.activeDays - b.activeDays;
    case "subscriptionPageViews":
      return a.subscriptionPageViews - b.subscriptionPageViews;
    case "createdAt":
      return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    case "lastActiveAt":
      return (a.lastActiveAt ? new Date(a.lastActiveAt).getTime() : 0) - (b.lastActiveAt ? new Date(b.lastActiveAt).getTime() : 0);
  }
}

export default function AdminUsersPage({ initialUsers, nowMs }: Props) {
  // Local copy so marking an audit email updates the list right away.
  const [users, setUsers] = useState(initialUsers);
  const [auditFilter, setAuditFilter] = useState<OutreachStatus | "all">("all");
  const [search, setSearch] = useState("");
  const [pageState, setPage] = useState(0);
  const [sortKey, setSortKey] = useState<SortKey>("lastActiveAt");
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");
  const [viewingAsId, setViewingAsId] = useState<string | null>(null);
  const [viewAsError, setViewAsError] = useState<string | null>(null);
  const [, startViewAs] = useTransition();
  // The user open in the split view's details pane.
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const detailsUser = detailsId ? users.find((u) => u.id === detailsId) : undefined;

  function handleViewAs(u: AdminUserRow) {
    setViewAsError(null);
    setViewingAsId(u.id);
    startViewAs(async () => {
      const result = await startImpersonationAction(u.id);
      if (result.ok) {
        // Full reload so the dashboard renders fresh as this user, with none
        // of the admin's own client-side state carried over.
        window.location.assign("/dashboard");
      } else {
        setViewAsError(`${u.email}: ${result.error}`);
        setViewingAsId(null);
      }
    });
  }

  function handleSort(key: SortKey) {
    if (key === sortKey) {
      setSortDirection((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDirection("asc");
    }
    setPage(0);
  }

  const activeCount = useMemo(() => users.filter((u) => isRecentlyActive(u)).length, [users]);

  function handleExportEmails() {
    downloadCsv(
      "all-users-emails.csv",
      ["Email"],
      users.map((u) => [u.email])
    );
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter((u) => {
      if (q && !u.email.toLowerCase().includes(q)) return false;
      if (auditFilter !== "all" && auditStatus(u, nowMs) !== auditFilter) return false;
      return true;
    });
  }, [users, search, auditFilter, nowMs]);

  const auditCounts = useMemo(() => {
    const counts = new Map<OutreachStatus, number>();
    for (const u of users) {
      const status = auditStatus(u, nowMs);
      if (status) counts.set(status, (counts.get(status) ?? 0) + 1);
    }
    return counts;
  }, [users, nowMs]);

  const sorted = useMemo(() => {
    const factor = sortDirection === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => compareValues(a, b, sortKey, nowMs) * factor);
  }, [filtered, sortKey, sortDirection, nowMs]);

  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));

  // Back to the first page when the list shrinks below the current one.
  const page = pageState > totalPages - 1 ? 0 : pageState;

  const pageUsers = sorted.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  return (
    // Split view: the table and the details pane scroll on their own.
    <div className="relative flex h-full min-h-0">
    <div className="min-w-0 flex-1 overflow-y-auto p-6">
      <div className="mx-auto max-w-6xl">
        <div className="flex items-center gap-3 mb-6">
          <div className="flex size-9 items-center justify-center rounded-xl bg-white/[0.06] light:bg-black/[0.05]">
            <UsersIcon className="size-4.5 text-gray-300 light:text-gray-700" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-white light:text-gray-900">Super Admin · Users</h1>
            <p className="text-xs text-gray-500">
              {users.length.toLocaleString()} total users · {activeCount.toLocaleString()} active in last {ACTIVE_WINDOW_DAYS} days
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 mb-5 flex-wrap">
          <div className="flex items-center gap-2 rounded-lg bg-[#141417] light:bg-white px-3 py-2.5">
            <MagnifyingGlassIcon className="size-3.5 text-gray-500 shrink-0" />
            <input
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(0); }}
              placeholder="Search by email…"
              className="bg-transparent text-xs text-white light:text-gray-900 placeholder-gray-600 light:placeholder-gray-400 outline-none w-64"
            />
          </div>

          <select
            value={auditFilter}
            onChange={(e) => { setAuditFilter(e.target.value as OutreachStatus | "all"); setPage(0); }}
            aria-label="Filter by free audit email status"
            className="rounded-lg bg-[#141417] light:bg-white px-3 py-2.5 text-xs text-gray-400 light:text-gray-600 outline-none"
          >
            <option value="all">Audit emails: all users</option>
            {OUTREACH_STATUSES.map((s) => (
              <option key={s.id} value={s.id}>{`${s.label} (${(auditCounts.get(s.id) ?? 0).toLocaleString()})`}</option>
            ))}
          </select>

          <button
            onClick={handleExportEmails}
            className="flex items-center gap-1.5 rounded-lg bg-[#141417] light:bg-white px-3 py-2.5 text-xs text-gray-400 light:text-gray-600 hover:text-white light:hover:text-gray-900 transition-colors"
          >
            <ArrowDownTrayIcon className="size-3.5" />
            Export all emails
          </button>
        </div>

        {viewAsError && (
          <div className="mb-4 rounded-lg bg-red-500/10 px-4 py-3 text-sm text-red-400 light:text-red-600 ring-1 ring-red-500/20">
            Couldn&apos;t view as {viewAsError}
          </div>
        )}

        <div className="rounded-2xl bg-[#141417] light:bg-white overflow-hidden shadow-lg shadow-black/20">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-white/[0.07] light:border-black/[0.08] text-left text-[10px] font-semibold tracking-widest text-gray-600 light:text-gray-400 uppercase">
                  {SORT_COLUMNS.map((col) => (
                    <th key={col.key} className="px-5 py-3 font-semibold">
                      <button
                        onClick={() => handleSort(col.key)}
                        className={`flex items-center gap-1 hover:text-gray-300 light:hover:text-gray-700 transition-colors ${col.align === "right" ? "ml-auto flex-row-reverse" : ""}`}
                      >
                        {col.label}
                        {sortKey === col.key ? (
                          sortDirection === "asc" ? (
                            <ChevronUpIcon className="size-3" />
                          ) : (
                            <ChevronDownIcon className="size-3" />
                          )
                        ) : (
                          <ChevronUpDownIcon className="size-3 text-gray-700 light:text-gray-300" />
                        )}
                      </button>
                    </th>
                  ))}
                  <th className="px-5 py-3"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.07] light:divide-black/[0.08]">
                {pageUsers.map((u) => {
                  const status = auditStatus(u, nowMs);
                  const audit = status && OUTREACH_STATUSES.find((s) => s.id === status);
                  return (
                    <tr
                      key={u.id}
                      onClick={() => {
                        // Selecting text in a row (to copy an email) isn't a click on it.
                        if (!window.getSelection()?.toString()) setDetailsId(u.id);
                      }}
                      className={`cursor-pointer transition-colors ${detailsId === u.id ? "bg-indigo-500/10" : "hover:bg-white/[0.03] light:hover:bg-black/[0.02]"}`}
                    >
                      <td className="px-5 py-3.5 text-white light:text-gray-900 truncate max-w-xs">{u.email}</td>
                      <td className="px-5 py-3.5">
                        <span
                          className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${planBadgeClass(u)}`}
                          title={proTrialTitle(u.proTrialEndsAt)}
                        >
                          {u.planName}
                        </span>
                      </td>
                      <td className="px-5 py-3.5">
                        {audit ? (
                          <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${audit.badge}`}>{audit.label}</span>
                        ) : (
                          <span className="text-gray-600 light:text-gray-400">–</span>
                        )}
                      </td>
                      <td className="px-5 py-3.5 text-right text-gray-300 light:text-gray-700">{u.keywordCount.toLocaleString()}</td>
                      <td className="px-5 py-3.5 text-right text-gray-300 light:text-gray-700 whitespace-nowrap">{formatDuration(u.activeSeconds)}</td>
                      <td className="px-5 py-3.5 text-right text-gray-300 light:text-gray-700">{u.visitCount.toLocaleString()}</td>
                      <td className="px-5 py-3.5 text-right text-gray-300 light:text-gray-700">{u.activeDays.toLocaleString()}</td>
                      <td className="px-5 py-3.5 text-right text-gray-300 light:text-gray-700">{u.subscriptionPageViews.toLocaleString()}</td>
                      <td className="px-5 py-3.5 text-gray-400 light:text-gray-600 whitespace-nowrap">{formatDate(u.createdAt)}</td>
                      <td className="px-5 py-3.5 text-gray-400 light:text-gray-600 whitespace-nowrap">{formatDateTime(u.lastActiveAt)}</td>
                      <td className="px-5 py-3.5 text-right">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            onClick={(e) => { e.stopPropagation(); setDetailsId(u.id); }}
                            aria-label={`Details for ${u.email}`}
                            className="rounded-md px-2 py-1 text-xs font-medium text-indigo-400 light:text-indigo-600 hover:bg-indigo-500/10 transition-colors"
                          >
                            Details
                          </button>
                          {!u.isSuperAdmin && (
                            <button
                              onClick={(e) => { e.stopPropagation(); handleViewAs(u); }}
                              disabled={viewingAsId !== null}
                              title="View as this user (view only)"
                              aria-label={`View as ${u.email}`}
                              className="p-1.5 rounded text-gray-500 hover:text-amber-400 light:hover:text-amber-600 hover:bg-amber-500/10 disabled:opacity-40 transition-colors"
                            >
                              <EyeIcon className={`size-4 ${viewingAsId === u.id ? "animate-pulse text-amber-400" : ""}`} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {sorted.length === 0 && (
            <div className="px-5 py-10 text-center text-sm text-gray-600 light:text-gray-400">No users match.</div>
          )}

          {totalPages > 1 && (
            <div className="flex items-center justify-between px-5 py-3 border-t border-white/[0.07] light:border-black/[0.08] text-xs text-gray-500">
              <span>
                {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, sorted.length)} of {sorted.length.toLocaleString()}
              </span>
              <div className="flex items-center gap-1">
                <button onClick={() => setPage(0)} disabled={page === 0} className="p-1.5 rounded hover:bg-white/[0.06] light:hover:bg-black/[0.05] disabled:opacity-30 disabled:cursor-default transition-colors">
                  <ChevronDoubleLeftIcon className="size-3.5" />
                </button>
                <button onClick={() => setPage(page - 1)} disabled={page === 0} className="p-1.5 rounded hover:bg-white/[0.06] light:hover:bg-black/[0.05] disabled:opacity-30 disabled:cursor-default transition-colors">
                  <ChevronLeftIcon className="size-3.5" />
                </button>
                <span className="px-2">{page + 1} / {totalPages}</span>
                <button onClick={() => setPage(page + 1)} disabled={page === totalPages - 1} className="p-1.5 rounded hover:bg-white/[0.06] light:hover:bg-black/[0.05] disabled:opacity-30 disabled:cursor-default transition-colors">
                  <ChevronRightIcon className="size-3.5" />
                </button>
                <button onClick={() => setPage(totalPages - 1)} disabled={page === totalPages - 1} className="p-1.5 rounded hover:bg-white/[0.06] light:hover:bg-black/[0.05] disabled:opacity-30 disabled:cursor-default transition-colors">
                  <ChevronDoubleRightIcon className="size-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
    {detailsUser && (
      <AdminUserPane
        user={detailsUser}
        nowMs={nowMs}
        onProgress={(outreach) => setUsers((all) => all.map((x) => (x.id === detailsUser.id ? { ...x, outreach } : x)))}
        onClose={() => setDetailsId(null)}
        onViewAs={() => handleViewAs(detailsUser)}
        viewAsDisabled={viewingAsId !== null}
      />
    )}
    </div>
  );
}
