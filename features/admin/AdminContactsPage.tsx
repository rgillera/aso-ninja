"use client";

import { useState } from "react";
import { EnvelopeIcon, ArrowDownTrayIcon, CheckCircleIcon } from "@heroicons/react/24/outline";
import { CONTACT_EXPORT_BATCH_SIZE, type ContactExportBatch } from "./contactExportBatches";

type Props = {
  totalApps: number;
  fetchedApps: number;
  withEmail: number;
  genres: string[];
  exports: ContactExportBatch[];
};

const fieldClass =
  "w-full rounded-lg bg-[#0e0e10] light:bg-[#f7f7f8] px-3 py-2 text-sm text-white light:text-gray-900 outline-none border border-white/[0.07] light:border-black/[0.08]";

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl bg-[#141417] light:bg-white px-4 py-3">
      <p className="text-xs text-gray-500">{label}</p>
      <p className="mt-1 text-lg font-semibold text-white light:text-gray-900">{value}</p>
    </div>
  );
}

function shortNumber(n: number): string {
  return n % 1000 === 0 ? `${n / 1000}k` : n.toLocaleString();
}

function BatchList({ withEmail, exports }: { withEmail: number; exports: ContactExportBatch[] }) {
  // Recorded server-side by the export route; mirrored here on click so the
  // status updates without a reload.
  const [log, setLog] = useState(() => new Map(exports.map((e) => [e.batch, e])));
  const batchCount = Math.ceil(withEmail / CONTACT_EXPORT_BATCH_SIZE);

  if (batchCount === 0) {
    return <p className="text-sm text-gray-500">No contacts with an email yet.</p>;
  }

  return (
    <ul className="divide-y divide-white/[0.06] light:divide-black/[0.06]">
      {Array.from({ length: batchCount }, (_, i) => {
        const batch = i + 1;
        const start = i * CONTACT_EXPORT_BATCH_SIZE + 1;
        const rows = Math.min(CONTACT_EXPORT_BATCH_SIZE, withEmail - i * CONTACT_EXPORT_BATCH_SIZE);
        const end = start + rows - 1;
        const done = log.get(batch);
        const grown = done && rows > done.row_count;
        return (
          <li key={batch} className="flex items-center gap-4 py-3">
            <div className="w-28 text-sm font-medium text-white light:text-gray-900">
              {shortNumber(start === 1 ? 1 : start - 1)}-{shortNumber(end)}
            </div>
            <div className="w-24 text-xs text-gray-500">{rows.toLocaleString()} apps</div>
            <div className="flex-1 text-xs">
              {done ? (
                <span className={`inline-flex items-center gap-1 ${grown ? "text-amber-400 light:text-amber-700" : "text-emerald-400 light:text-emerald-700"}`}>
                  <CheckCircleIcon className="size-4" />
                  Downloaded {new Date(done.exported_at).toLocaleDateString()}
                  {grown && ` (${done.row_count.toLocaleString()} apps then, ${(rows - done.row_count).toLocaleString()} new since)`}
                </span>
              ) : (
                <span className="text-gray-500">Not downloaded</span>
              )}
            </div>
            <a
              href={`/admin/contacts/export?batch=${batch}`}
              onClick={() =>
                setLog((m) => new Map(m).set(batch, { batch, row_count: rows, exported_at: new Date().toISOString() }))
              }
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                done && !grown
                  ? "bg-white/[0.06] light:bg-black/[0.05] text-gray-300 light:text-gray-700 hover:bg-white/[0.1] light:hover:bg-black/[0.08]"
                  : "bg-indigo-500 text-white hover:bg-indigo-400"
              }`}
            >
              <ArrowDownTrayIcon className="size-3.5" />
              {done ? "Download again" : "Download"}
            </a>
          </li>
        );
      })}
    </ul>
  );
}

export default function AdminContactsPage({ totalApps, fetchedApps, withEmail, genres, exports }: Props) {
  const [genre, setGenre] = useState("");
  const [minRatings, setMinRatings] = useState("");
  const [group, setGroup] = useState<"developer" | "app">("developer");

  const params = new URLSearchParams();
  if (genre) params.set("genre", genre);
  if (Number(minRatings) > 0) params.set("minRatings", String(Number(minRatings)));
  if (group === "app") params.set("group", "app");
  const qs = params.toString();
  const href = `/admin/contacts/export${qs ? `?${qs}` : ""}`;

  const pct = totalApps > 0 ? Math.round((fetchedApps / totalApps) * 100) : 0;

  return (
    <div className="p-6">
      <div className="mx-auto max-w-4xl">
        <div className="flex items-center gap-3 mb-6">
          <div className="flex size-9 items-center justify-center rounded-xl bg-white/[0.06] light:bg-black/[0.05]">
            <EnvelopeIcon className="size-4.5 text-gray-300 light:text-gray-700" />
          </div>
          <div className="flex-1">
            <h1 className="text-lg font-semibold text-white light:text-gray-900">Super Admin · Developer Contacts</h1>
            <p className="text-xs text-gray-500">Android developer emails from Google Play, collected by the daily backfill</p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 mb-5">
          <Stat label="Android apps in catalog" value={totalApps.toLocaleString()} />
          <Stat label="Contacts fetched" value={`${fetchedApps.toLocaleString()} (${pct}%)`} />
          <Stat label="Apps with an email" value={withEmail.toLocaleString()} />
        </div>

        <div className="rounded-2xl bg-[#141417] light:bg-white p-5 shadow-lg shadow-black/20">
          <h2 className="text-sm font-semibold text-white light:text-gray-900 mb-4">Export CSV</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <label className="block">
              <span className="mb-1.5 block text-xs text-gray-500">Genre</span>
              <select value={genre} onChange={(e) => setGenre(e.target.value)} className={fieldClass}>
                <option value="">All genres</option>
                {genres.map((g) => (
                  <option key={g} value={g}>{g}</option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs text-gray-500">Minimum ratings</span>
              <input
                type="number"
                min={0}
                value={minRatings}
                onChange={(e) => setMinRatings(e.target.value)}
                placeholder="0"
                className={fieldClass}
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs text-gray-500">Rows</span>
              <select value={group} onChange={(e) => setGroup(e.target.value as "developer" | "app")} className={fieldClass}>
                <option value="developer">One per developer email</option>
                <option value="app">One per app</option>
              </select>
            </label>
          </div>
          <a
            href={href}
            className="mt-5 inline-flex items-center gap-2 rounded-lg bg-indigo-500 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-400 transition-colors"
          >
            <ArrowDownTrayIcon className="size-4" />
            Download CSV
          </a>
        </div>

        <div className="mt-5 rounded-2xl bg-[#141417] light:bg-white p-5 shadow-lg shadow-black/20">
          <h2 className="text-sm font-semibold text-white light:text-gray-900">Export in batches of 5k</h2>
          <p className="mt-1 mb-3 text-xs text-gray-500">
            One row per app with Name and Email. New contacts go into later batches, so a downloaded batch keeps the same apps.
          </p>
          <BatchList withEmail={withEmail} exports={exports} />
        </div>
      </div>
    </div>
  );
}
