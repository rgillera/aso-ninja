"use client";

import { useState } from "react";
import { EnvelopeIcon, ArrowDownTrayIcon } from "@heroicons/react/24/outline";

type Props = { totalApps: number; fetchedApps: number; withEmail: number; genres: string[] };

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

export default function AdminContactsPage({ totalApps, fetchedApps, withEmail, genres }: Props) {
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
      </div>
    </div>
  );
}
