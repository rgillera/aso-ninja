"use client";

import { useMemo, useState } from "react";
import { ChevronLeftIcon, ChevronRightIcon, MagnifyingGlassIcon, PaperAirplaneIcon } from "@heroicons/react/24/outline";
import { markOutreachAction } from "@/features/admin/actions";
import { AdminUserPane } from "@/features/admin/AdminUserPane";
import { freeAuditEmailBody, freeAuditEmailSubject, freeAuditFollowupBody } from "@/features/admin/freeAuditEmail";
import {
  FOLLOWUP_AFTER_DAYS,
  lastOutreachStep,
  outreachStatus,
  type AdminOutreachRow,
  type OutreachStatus,
  type OutreachStep,
} from "@/features/admin/outreach";

const PAGE_SIZE = 25;

const TABS: { id: OutreachStatus; label: string; badge: string }[] = [
  { id: "to_email", label: "To email", badge: "bg-white/[0.06] light:bg-black/[0.05] text-gray-400 light:text-gray-600" },
  { id: "followup_due", label: "Follow-up due", badge: "bg-amber-500/10 text-amber-400 light:text-amber-700" },
  { id: "waiting", label: "Waiting", badge: "bg-sky-500/10 text-sky-400 light:text-sky-700" },
  { id: "followed_up", label: "Followed up", badge: "bg-indigo-500/10 text-indigo-400 light:text-indigo-700" },
  { id: "replied", label: "Replied", badge: "bg-emerald-500/10 text-emerald-400 light:text-emerald-700" },
];

const COPY = {
  subject: { label: "Subject", text: (r: AdminOutreachRow) => freeAuditEmailSubject(r.appName) },
  email: { label: "Email", text: (r: AdminOutreachRow) => freeAuditEmailBody(r) },
  followup: { label: "Follow-up", text: (r: AdminOutreachRow) => freeAuditFollowupBody(r) },
  address: { label: "Address", text: (r: AdminOutreachRow) => r.email },
};
type CopyPart = keyof typeof COPY;

// What each status still needs: the text to copy, then the steps to mark.
const ACTIONS: Record<OutreachStatus, { copy: CopyPart[]; mark: { step: OutreachStep; label: string }[] }> = {
  to_email: { copy: ["address", "subject", "email"], mark: [{ step: "emailed", label: "Mark emailed" }] },
  waiting: { copy: ["followup"], mark: [{ step: "followed_up", label: "Mark followed up" }, { step: "replied", label: "Replied" }] },
  followup_due: { copy: ["followup"], mark: [{ step: "followed_up", label: "Mark followed up" }, { step: "replied", label: "Replied" }] },
  followed_up: { copy: [], mark: [{ step: "replied", label: "Replied" }] },
  replied: { copy: [], mark: [] },
};

function formatDate(iso: string | null): string {
  if (!iso) return "Never";
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function progressText(r: AdminOutreachRow): string {
  const steps = [
    r.emailedAt && `Emailed ${formatDate(r.emailedAt)}`,
    r.followedUpAt && `Followed up ${formatDate(r.followedUpAt)}`,
    r.repliedAt && `Replied ${formatDate(r.repliedAt)}`,
  ].filter(Boolean);
  return steps.join(" · ");
}

export default function AdminOutreachPage({ initialRows, nowMs }: { initialRows: AdminOutreachRow[]; nowMs: number }) {
  const [rows, setRows] = useState(initialRows);
  const [tab, setTab] = useState<OutreachStatus>("to_email");
  const [search, setSearch] = useState("");
  const [pageState, setPage] = useState(0);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The user open in the details pane. Looked up in every row, so the pane
  // stays open when marking a step moves them to another tab.
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const detailsRow = detailsId ? rows.find((r) => r.userId === detailsId) : undefined;

  const counts = useMemo(() => {
    const c: Record<OutreachStatus, number> = { to_email: 0, waiting: 0, followup_due: 0, followed_up: 0, replied: 0 };
    for (const r of rows) c[outreachStatus(r, nowMs)]++;
    return c;
  }, [rows, nowMs]);

  // A search looks across every status, so "did I email them?" takes one look.
  const query = search.trim().toLowerCase();
  const visible = useMemo(
    () => rows.filter((r) =>
      query
        ? r.email.toLowerCase().includes(query) || !!r.appName?.toLowerCase().includes(query)
        : outreachStatus(r, nowMs) === tab
    ),
    [rows, query, tab, nowMs]
  );
  const totalPages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  // Marking someone moves them to another tab, which can empty the last page.
  const page = Math.min(pageState, totalPages - 1);
  const pageRows = visible.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  async function copy(r: AdminOutreachRow, part: CopyPart) {
    const key = `${r.userId}:${part}`;
    setError(null);
    try {
      await navigator.clipboard.writeText(COPY[part].text(r));
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((k) => (k === key ? null : k)), 1500);
    } catch {
      setError("Couldn't copy. Allow clipboard access in your browser and try again.");
    }
  }

  async function mark(r: AdminOutreachRow, step: OutreachStep, done: boolean) {
    setError(null);
    setSavingId(r.userId);
    try {
      const result = await markOutreachAction(r.userId, step, done);
      if (result.ok) {
        setRows((all) => all.map((x) => (x.userId === r.userId ? { ...x, ...result.progress } : x)));
      } else {
        setError(`${r.email}: ${result.error}`);
      }
    } catch {
      setError(`${r.email}: couldn't save. Try again.`);
    } finally {
      setSavingId(null);
    }
  }

  const buttonBase = "whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-medium transition-colors disabled:opacity-40";

  return (
    // Split view: the table and the details pane scroll on their own.
    <div className="relative flex h-full min-h-0">
    <div className="min-w-0 flex-1 overflow-y-auto p-6">
      <div className="mx-auto max-w-6xl">
        <div className="flex items-center gap-3 mb-6">
          <div className="flex size-9 items-center justify-center rounded-xl bg-white/[0.06] light:bg-black/[0.05]">
            <PaperAirplaneIcon className="size-4.5 text-gray-300 light:text-gray-700" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-white light:text-gray-900">Super Admin · Audit Outreach</h1>
            <p className="text-xs text-gray-500">
              Free users whose Pro trial ended. Copy the email, send it yourself, then mark it. Follow-ups are due after {FOLLOWUP_AFTER_DAYS} days.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 mb-5 flex-wrap">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => { setTab(t.id); setSearch(""); setPage(0); }}
              aria-pressed={!query && tab === t.id}
              className={`rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
                !query && tab === t.id
                  ? "bg-white/10 light:bg-indigo-50 text-white light:text-indigo-700"
                  : "text-gray-400 light:text-gray-600 hover:bg-white/5 light:hover:bg-black/[0.04]"
              }`}
            >
              {t.label} <span className="opacity-60">{counts[t.id].toLocaleString()}</span>
            </button>
          ))}
          <div className="ml-auto flex items-center gap-2 rounded-lg bg-[#141417] light:bg-white px-3 py-2.5">
            <MagnifyingGlassIcon className="size-3.5 text-gray-500 shrink-0" />
            <input
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(0); }}
              placeholder="Search all by email or app…"
              aria-label="Search all by email or app"
              className="bg-transparent text-xs text-white light:text-gray-900 placeholder-gray-600 light:placeholder-gray-400 outline-none w-52"
            />
          </div>
        </div>

        {error && (
          <div role="alert" className="mb-4 rounded-lg bg-red-500/10 px-4 py-3 text-sm text-red-400 light:text-red-600 ring-1 ring-red-500/20">
            {error}
          </div>
        )}

        <div className="rounded-2xl bg-[#141417] light:bg-white overflow-hidden shadow-lg shadow-black/20">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-white/[0.07] light:border-black/[0.08] text-left text-[10px] tracking-widest text-gray-600 light:text-gray-400 uppercase">
                  {["User", "App", "Trial ended", "Last active", "Status"].map((h) => (
                    <th key={h} className="px-5 py-3 font-semibold whitespace-nowrap">{h}</th>
                  ))}
                  <th className="px-5 py-3"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.07] light:divide-black/[0.08]">
                {pageRows.map((r) => {
                  const status = outreachStatus(r, nowMs);
                  const statusTab = TABS.find((t) => t.id === status)!;
                  const undoStep = lastOutreachStep(r);
                  const saving = savingId === r.userId;
                  return (
                    <tr
                      key={r.userId}
                      onClick={() => {
                        // Selecting text in a row isn't a click on it.
                        if (!window.getSelection()?.toString()) setDetailsId(r.userId);
                      }}
                      className={`cursor-pointer transition-colors ${detailsId === r.userId ? "bg-indigo-500/10" : "hover:bg-white/[0.03] light:hover:bg-black/[0.02]"}`}
                    >
                      <td className="px-5 py-3.5 max-w-xs">
                        <div className="truncate text-white light:text-gray-900">{r.email}</div>
                        {r.firstName && <div className="truncate text-xs text-gray-500">{r.firstName}</div>}
                      </td>
                      <td className="px-5 py-3.5 max-w-48 truncate text-gray-300 light:text-gray-700">{r.appName ?? "No app"}</td>
                      <td className="px-5 py-3.5 text-gray-400 light:text-gray-600 whitespace-nowrap">{formatDate(r.trialEndedAt)}</td>
                      <td className="px-5 py-3.5 text-gray-400 light:text-gray-600 whitespace-nowrap">{formatDate(r.lastActiveAt)}</td>
                      <td className="px-5 py-3.5">
                        <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${statusTab.badge}`}>{statusTab.label}</span>
                        {undoStep && <div className="mt-1 text-[11px] text-gray-500">{progressText(r)}</div>}
                      </td>
                      <td className="px-5 py-3.5">
                        {/* Copying or marking shouldn't also open the row. */}
                        <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                          <button
                            onClick={() => setDetailsId(r.userId)}
                            aria-label={`Details for ${r.email}`}
                            className={`${buttonBase} text-indigo-400 light:text-indigo-600 hover:bg-indigo-500/10`}
                          >
                            Details
                          </button>
                          {ACTIONS[status].copy.map((part) => {
                            const copied = copiedKey === `${r.userId}:${part}`;
                            return (
                              <button
                                key={part}
                                onClick={() => copy(r, part)}
                                aria-label={`Copy ${COPY[part].label.toLowerCase()} for ${r.email}`}
                                title={`Copy ${COPY[part].label.toLowerCase()}`}
                                className={`${buttonBase} min-w-16 hover:bg-white/5 light:hover:bg-black/[0.04] ${copied ? "text-emerald-400 light:text-emerald-600" : "text-gray-400 light:text-gray-600"}`}
                              >
                                {copied ? "Copied" : COPY[part].label}
                              </button>
                            );
                          })}
                          {ACTIONS[status].mark.map((m) => (
                            <button
                              key={m.step}
                              onClick={() => mark(r, m.step, true)}
                              disabled={saving}
                              className={`${buttonBase} bg-indigo-500/10 text-indigo-400 light:text-indigo-700 hover:bg-indigo-500/20`}
                            >
                              {m.label}
                            </button>
                          ))}
                          {undoStep && (
                            <button
                              onClick={() => mark(r, undoStep, false)}
                              disabled={saving}
                              title="Undo the last step marked"
                              className={`${buttonBase} text-gray-500 hover:bg-white/5 light:hover:bg-black/[0.04]`}
                            >
                              Undo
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

          {visible.length === 0 && (
            <div className="px-5 py-10 text-center text-sm text-gray-600 light:text-gray-400">
              {query ? "No one matches your search." : "No one here right now."}
            </div>
          )}

          {totalPages > 1 && (
            <div className="flex items-center justify-between px-5 py-3 border-t border-white/[0.07] light:border-black/[0.08] text-xs text-gray-500">
              <span>{page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, visible.length)} of {visible.length.toLocaleString()}</span>
              <div className="flex items-center gap-1">
                <button onClick={() => setPage(page - 1)} disabled={page === 0} aria-label="Previous page" className="p-1.5 rounded hover:bg-white/[0.06] light:hover:bg-black/[0.05] disabled:opacity-30">
                  <ChevronLeftIcon className="size-3.5" />
                </button>
                <span className="px-2">{page + 1} / {totalPages}</span>
                <button onClick={() => setPage(page + 1)} disabled={page === totalPages - 1} aria-label="Next page" className="p-1.5 rounded hover:bg-white/[0.06] light:hover:bg-black/[0.05] disabled:opacity-30">
                  <ChevronRightIcon className="size-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
    {detailsRow && (
      <AdminUserPane
        // Everyone on this page is on Free with an ended trial.
        user={{ ...detailsRow, id: detailsRow.userId, isSuperAdmin: false, planSlug: "free", planName: "Free", proTrialEndsAt: null }}
        outreach={detailsRow}
        onClose={() => setDetailsId(null)}
      />
    )}
    </div>
  );
}
