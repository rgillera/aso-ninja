"use client";

import { useMemo, useState } from "react";
import { MagnifyingGlassIcon, ArrowDownTrayIcon } from "@heroicons/react/24/outline";
import { downloadCsv } from "@/features/aso/keywords/csvExport";
import type { AsaKeywordRow } from "@/libs/asa-connections/types";
import { SortableTh } from "@/components/SortableTh";

type Props = { rows: AsaKeywordRow[] };

type SortKey = "text" | "campaignName" | "bidAmount" | "spend" | "impressions" | "taps" | "installs";

function money(value: number | null, currency: string | null): string {
  if (value === null) return "—";
  return `${currency ?? ""} ${value.toFixed(2)}`.trim();
}

function StatusPill({ status }: { status: string }) {
  const enabled = status.toUpperCase() === "ENABLED";
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold ${
      enabled ? "bg-emerald-500/15 text-emerald-400 light:text-emerald-700" : "bg-gray-500/10 text-gray-500"
    }`}>
      {status}
    </span>
  );
}

export function ActiveBidsTable({ rows }: Props) {
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("spend");
  const [sortAsc, setSortAsc] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? rows.filter((r) => r.text.toLowerCase().includes(q) || r.campaignName.toLowerCase().includes(q)) : rows;
  }, [rows, query]);

  const sorted = useMemo(() => {
    return [...filtered].sort((a, b) => {
      let diff = 0;
      if (sortKey === "text") diff = a.text.localeCompare(b.text);
      if (sortKey === "campaignName") diff = a.campaignName.localeCompare(b.campaignName);
      if (sortKey === "bidAmount") diff = (a.bidAmount ?? -1) - (b.bidAmount ?? -1);
      if (sortKey === "spend") diff = (a.spend ?? -1) - (b.spend ?? -1);
      if (sortKey === "impressions") diff = (a.impressions ?? -1) - (b.impressions ?? -1);
      if (sortKey === "taps") diff = (a.taps ?? -1) - (b.taps ?? -1);
      if (sortKey === "installs") diff = (a.installs ?? -1) - (b.installs ?? -1);
      return sortAsc ? diff : -diff;
    });
  }, [filtered, sortKey, sortAsc]);

  function toggleSort(key: SortKey) {
    if (sortKey === key) setSortAsc((v) => !v);
    else { setSortKey(key); setSortAsc(false); }
  }

  function handleExport() {
    downloadCsv(
      "asa-active-bids.csv",
      ["Campaign", "Ad Group", "Keyword", "Match Type", "Status", "Bid", "Currency", "Spend (30d)", "Impressions", "Taps", "Installs"],
      sorted.map((r) => [
        r.campaignName, r.adGroupName, r.text, r.matchType, r.status,
        r.bidAmount ?? "", r.currency ?? "", r.spend ?? "", r.impressions ?? "", r.taps ?? "", r.installs ?? "",
      ])
    );
  }

  return (
    <div className="mx-6 mb-6 rounded-xl bg-[#141417] light:bg-white ring-1 ring-white/[0.06] light:ring-gray-950/[0.07] light:shadow-sm overflow-hidden">
      <div className="px-4 py-3 border-b border-white/[0.07] light:border-black/[0.08] flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1.5 rounded-md bg-[#0a0a0c] light:bg-gray-50 px-2 py-1.5">
          <MagnifyingGlassIcon className="size-3.5 text-gray-500 shrink-0" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search keyword or campaign"
            className="bg-transparent text-xs text-gray-300 light:text-gray-700 placeholder-gray-600 light:placeholder-gray-400 outline-none min-w-0"
          />
        </div>

        <button
          onClick={handleExport}
          className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs text-gray-400 light:text-gray-600 hover:text-white light:hover:text-gray-900 hover:bg-white/[0.05] light:hover:bg-black/[0.04] transition-colors"
        >
          <ArrowDownTrayIcon className="size-3.5" />
          Export CSV
        </button>

        <span className="ml-auto text-xs text-gray-600 light:text-gray-400">{filtered.length.toLocaleString()} / {rows.length.toLocaleString()}</span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[920px] border-collapse">
          <thead>
            <tr className="border-b border-white/[0.07] light:border-black/[0.08]">
              <SortableTh sortKey={sortKey} sortAsc={sortAsc} onSort={toggleSort} col="campaignName" label="Campaign" />
              <th className="px-3 py-2.5 text-left text-xs font-medium text-gray-500">Ad Group</th>
              <SortableTh sortKey={sortKey} sortAsc={sortAsc} onSort={toggleSort} col="text" label="Keyword" />
              <th className="px-3 py-2.5 text-left text-xs font-medium text-gray-500">Match Type</th>
              <th className="px-3 py-2.5 text-left text-xs font-medium text-gray-500">Status</th>
              <SortableTh sortKey={sortKey} sortAsc={sortAsc} onSort={toggleSort} col="bidAmount" label="Bid" />
              <SortableTh sortKey={sortKey} sortAsc={sortAsc} onSort={toggleSort} col="spend" label="Spend (30d)" />
              <SortableTh sortKey={sortKey} sortAsc={sortAsc} onSort={toggleSort} col="impressions" label="Impressions" />
              <SortableTh sortKey={sortKey} sortAsc={sortAsc} onSort={toggleSort} col="taps" label="Taps" />
              <SortableTh sortKey={sortKey} sortAsc={sortAsc} onSort={toggleSort} col="installs" label="Installs" />
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => (
              <tr key={r.keywordId} className="border-b border-white/[0.04] light:border-black/[0.05] hover:bg-white/[0.02] light:hover:bg-black/[0.02] transition-colors">
                <td className="px-3 py-2.5 text-sm text-gray-300 light:text-gray-700">{r.campaignName}</td>
                <td className="px-3 py-2.5 text-sm text-gray-400 light:text-gray-600">{r.adGroupName}</td>
                <td className="px-3 py-2.5 text-sm text-gray-200 light:text-gray-800">{r.text}</td>
                <td className="px-3 py-2.5 text-xs text-gray-500">{r.matchType}</td>
                <td className="px-3 py-2.5"><StatusPill status={r.status} /></td>
                <td className="px-3 py-2.5 text-sm text-gray-300 light:text-gray-700 tabular-nums">{money(r.bidAmount, r.currency)}</td>
                <td className="px-3 py-2.5 text-sm text-gray-300 light:text-gray-700 tabular-nums">{money(r.spend, r.currency)}</td>
                <td className="px-3 py-2.5 text-sm text-gray-400 light:text-gray-600 tabular-nums">{r.impressions ?? "—"}</td>
                <td className="px-3 py-2.5 text-sm text-gray-400 light:text-gray-600 tabular-nums">{r.taps ?? "—"}</td>
                <td className="px-3 py-2.5 text-sm text-gray-400 light:text-gray-600 tabular-nums">{r.installs ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {filtered.length === 0 && (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <MagnifyingGlassIcon className="size-8 text-gray-700 light:text-gray-300 mb-3" />
            <p className="text-sm font-medium text-gray-400 light:text-gray-600">No keywords match your search</p>
          </div>
        )}
      </div>
    </div>
  );
}
