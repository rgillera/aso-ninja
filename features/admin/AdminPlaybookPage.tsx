"use client";

import { useMemo, useState } from "react";
import { MagnifyingGlassIcon, BookOpenIcon, ArrowDownTrayIcon, ClipboardDocumentIcon } from "@heroicons/react/24/outline";
import type { AdminPlaybookDownloadRow } from "@/features/admin/types";

// Matches DELAY_DAYS in app/api/cron/send-playbook-followups/route.ts.
const FOLLOWUP_DELAY_DAYS = 3;

// Personal inbox providers. Anything else is treated as a work email, which
// is worth following up by hand first.
const PERSONAL_DOMAINS = new Set([
  "gmail.com", "googlemail.com", "yahoo.com", "ymail.com", "outlook.com", "hotmail.com", "live.com", "msn.com",
  "icloud.com", "me.com", "mac.com", "aol.com", "proton.me", "protonmail.com", "pm.me", "gmx.com", "gmx.de",
  "mail.com", "yandex.com", "yandex.ru", "mail.ru", "qq.com", "163.com", "126.com", "naver.com", "zoho.com",
]);

type Filter = "all" | "work" | "personal";

function isWork(email: string): boolean {
  return !PERSONAL_DOMAINS.has(email.split("@")[1] ?? "");
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function formatDate(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function csvCell(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export default function AdminPlaybookPage({ rows }: { rows: AdminPlaybookDownloadRow[] }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [copied, setCopied] = useState(false);

  const workCount = useMemo(() => rows.filter((r) => isWork(r.email)).length, [rows]);
  const followupsSent = useMemo(() => rows.filter((r) => r.auditEmailSentAt).length, [rows]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (filter === "work" && !isWork(r.email)) return false;
      if (filter === "personal" && isWork(r.email)) return false;
      return !q || r.email.includes(q);
    });
  }, [rows, filter, query]);

  const filters: { key: Filter; label: string; count: number }[] = [
    { key: "all", label: "All", count: rows.length },
    { key: "work", label: "Work email", count: workCount },
    { key: "personal", label: "Personal email", count: rows.length - workCount },
  ];

  async function copyEmails() {
    await navigator.clipboard.writeText(filtered.map((r) => r.email).join("\n"));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  function downloadCsv() {
    const lines = [
      "email,downloaded_at,audit_email_sent_at",
      ...filtered.map((r) => [r.email, r.createdAt, r.auditEmailSentAt ?? ""].map(csvCell).join(",")),
    ];
    const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `playbook-downloads-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const buttonClass =
    "inline-flex items-center gap-1.5 rounded-lg bg-[#141417] light:bg-white px-3 py-2.5 text-xs font-medium text-gray-300 light:text-gray-700 hover:text-white light:hover:text-gray-900 disabled:opacity-40 transition-colors";

  return (
    <div className="p-6">
      <div className="mx-auto max-w-4xl">
        <div className="flex items-center gap-3 mb-6">
          <div className="flex size-9 items-center justify-center rounded-xl bg-white/[0.06] light:bg-black/[0.05]">
            <BookOpenIcon className="size-4.5 text-gray-300 light:text-gray-700" />
          </div>
          <div className="flex-1">
            <h1 className="text-lg font-semibold text-white light:text-gray-900">Super Admin · Playbook Downloads</h1>
            <p className="text-xs text-gray-500">
              {rows.length.toLocaleString()} {rows.length === 1 ? "email" : "emails"} · {workCount.toLocaleString()} work ·{" "}
              {followupsSent.toLocaleString()} audit {followupsSent === 1 ? "follow-up" : "follow-ups"} sent
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 mb-5">
          <div className="flex flex-1 min-w-56 items-center gap-2 rounded-lg bg-[#141417] light:bg-white px-3 py-2.5">
            <MagnifyingGlassIcon className="size-3.5 text-gray-500 shrink-0" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by email…"
              className="bg-transparent text-sm text-white light:text-gray-900 placeholder-gray-600 light:placeholder-gray-400 outline-none w-full"
            />
          </div>
          <div className="flex flex-wrap rounded-lg bg-[#141417] light:bg-white p-1">
            {filters.map((f) => (
              <button
                key={f.key}
                onClick={() => setFilter(f.key)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  filter === f.key
                    ? "bg-white/[0.10] light:bg-black/[0.08] text-white light:text-gray-900"
                    : "text-gray-500 hover:text-gray-300 light:hover:text-gray-700"
                }`}
              >
                {f.label} <span className="text-gray-500">{f.count}</span>
              </button>
            ))}
          </div>
          <button onClick={copyEmails} disabled={filtered.length === 0} className={buttonClass}>
            <ClipboardDocumentIcon className="size-4" />
            {copied ? "Copied" : "Copy emails"}
          </button>
          <button onClick={downloadCsv} disabled={filtered.length === 0} className={buttonClass}>
            <ArrowDownTrayIcon className="size-4" />
            CSV
          </button>
        </div>

        <div className="rounded-2xl bg-[#141417] light:bg-white overflow-hidden shadow-lg shadow-black/20">
          {rows.length === 0 ? (
            <div className="px-5 py-10 text-center text-sm text-gray-600 light:text-gray-400">No playbook downloads yet.</div>
          ) : filtered.length === 0 ? (
            <div className="px-5 py-10 text-center text-sm text-gray-600 light:text-gray-400">No emails match these filters.</div>
          ) : (
            <div className="divide-y divide-white/[0.07] light:divide-black/[0.08]">
              {filtered.map((r) => {
                const work = isWork(r.email);
                const followupAt = new Date(r.createdAt).getTime() + FOLLOWUP_DELAY_DAYS * 86_400_000;
                return (
                  <div key={r.email} className="flex items-center gap-4 px-5 py-3.5">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-semibold text-white light:text-gray-900 truncate">{r.email}</p>
                      <p className="text-xs text-gray-500 truncate mt-0.5">
                        Downloaded {formatDateTime(r.createdAt)} ·{" "}
                        {r.auditEmailSentAt
                          ? `audit email sent ${formatDate(new Date(r.auditEmailSentAt).getTime())}`
                          : `audit email due ${formatDate(followupAt)}`}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        work
                          ? "bg-indigo-500/10 text-indigo-400 light:text-indigo-700"
                          : "bg-white/[0.06] light:bg-black/[0.05] text-gray-400 light:text-gray-600"
                      }`}
                    >
                      {work ? "Work" : "Personal"}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
