"use client";

import { useMemo, useState } from "react";
import { MagnifyingGlassIcon } from "@heroicons/react/24/outline";
import { downloadCsv } from "@/features/aso/keywords/csvExport";
import { SelectionActionBar } from "@/features/aso/keywords/SelectionActionBar";
import { CardHeader } from "@/features/dashboard/CardHeader";
import { KeywordListSelector, ListDialog, defaultListName } from "@/features/aso/keywords/research/KeywordListSelector";
import type { KeywordListsState } from "@/features/aso/keywords/lists/useKeywordLists";
import type { KeywordList } from "@/features/aso/keywords/lists/types";
import { BID_TIER_ORDER, type BidSuggestion, type BidTier } from "./types";

type Props = {
  rows: BidSuggestion[];
  /** Keyword lists. `rows` is already narrowed to the open list. */
  keywordLists?: { state: KeywordListsState; totalCount: number; countFor: (list: KeywordList) => number };
};

type SortKey = "term" | "volume" | "rank" | "opportunity" | "tier";

// Same pill language as the Opportunity column in
// features/aso/keywords/research/KeywordTable.tsx, extended with a tone for
// Skip/Unscored so the table reads as one system with the rest of the app.
const TIER_PILL: Record<BidTier, string> = {
  Aggressive: "bg-emerald-500/15 text-emerald-400 light:text-emerald-700",
  Moderate: "bg-yellow-500/15 text-yellow-400",
  Low: "bg-gray-500/10 text-gray-500",
  Skip: "bg-red-500/10 text-red-400 light:text-red-600/80",
  Unscored: "bg-gray-500/10 text-gray-600 light:text-gray-400 italic",
};

function TierPill({ tier }: { tier: BidTier }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold ${TIER_PILL[tier]}`}>
      {tier}
    </span>
  );
}

function OpportunityCell({ value }: { value: number | null }) {
  if (value === null) return <span className="text-xs text-gray-600 light:text-gray-400">—</span>;
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${
        value >= 70 ? "bg-emerald-500/15 text-emerald-400 light:text-emerald-700" : value >= 40 ? "bg-yellow-500/15 text-yellow-400" : "bg-gray-500/10 text-gray-500"
      }`}
    >
      {value}
    </span>
  );
}

function RankCell({ rank }: { rank: number | null }) {
  if (rank === null) return <span className="text-xs text-gray-600 light:text-gray-400 italic">Unranked</span>;
  return (
    <span className={`text-sm font-medium tabular-nums ${rank <= 3 ? "text-emerald-400 light:text-emerald-700" : rank <= 10 ? "text-yellow-400" : "text-gray-300 light:text-gray-700"}`}>
      #{rank}
    </span>
  );
}

export function BidSuggestionsTable({ rows, keywordLists }: Props) {
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("tier");
  const [sortAsc, setSortAsc] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [newListFromSelection, setNewListFromSelection] = useState<string[] | null>(null);
  // Switching lists clears the selection (its rows may not be shown).
  const activeList = keywordLists?.state.activeList ?? null;
  const activeListId = activeList?.id ?? null;
  const [shownListId, setShownListId] = useState(activeListId);
  if (shownListId !== activeListId) {
    setShownListId(activeListId);
    setSelected(new Set());
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? rows.filter((r) => r.term.toLowerCase().includes(q)) : rows;
  }, [rows, query]);

  const sorted = useMemo(() => {
    return [...filtered].sort((a, b) => {
      let diff = 0;
      if (sortKey === "term") diff = a.term.localeCompare(b.term);
      if (sortKey === "volume") diff = a.keyword.volume - b.keyword.volume;
      if (sortKey === "rank") diff = (a.keyword.rank ?? Infinity) - (b.keyword.rank ?? Infinity);
      if (sortKey === "opportunity") diff = (a.keyword.opportunity ?? -1) - (b.keyword.opportunity ?? -1);
      if (sortKey === "tier") diff = BID_TIER_ORDER[a.tier] - BID_TIER_ORDER[b.tier];
      return sortAsc ? diff : -diff;
    });
  }, [filtered, sortKey, sortAsc]);

  function toggleSort(key: SortKey) {
    if (sortKey === key) setSortAsc((v) => !v);
    else { setSortKey(key); setSortAsc(false); }
  }

  function handleExport() {
    const slug = activeList ? activeList.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") : "";
    downloadCsv(
      `asa-bid-suggestions${slug ? `-${slug}` : ""}.csv`,
      ["Keyword", "Volume", "Organic Rank", "Opportunity", "Suggested Bid", "Why"],
      sorted.map((r) => [r.term, r.keyword.volume, r.keyword.rank ?? "", r.keyword.opportunity ?? "", r.tier, r.reason])
    );
  }

  const allVisibleSelected = sorted.length > 0 && sorted.every((r) => selected.has(r.term));

  function toggleAll() {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) sorted.forEach((r) => next.delete(r.term));
      else sorted.forEach((r) => next.add(r.term));
      return next;
    });
  }

  function toggleOne(term: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      next.has(term) ? next.delete(term) : next.add(term);
      return next;
    });
  }

  function handleCopySelection() {
    navigator.clipboard.writeText([...selected].join("\n")).catch(() => {});
  }

  function handleExportSelection() {
    const selectedRows = sorted.filter((r) => selected.has(r.term));
    downloadCsv(
      "asa-bid-suggestions-selection.csv",
      ["Keyword", "Volume", "Organic Rank", "Opportunity", "Suggested Bid", "Why"],
      selectedRows.map((r) => [r.term, r.keyword.volume, r.keyword.rank ?? "", r.keyword.opportunity ?? "", r.tier, r.reason])
    );
  }

  const SortTh = ({ col, label, className = "" }: { col: SortKey; label: string; className?: string }) => (
    <th
      className={`px-3 py-2.5 text-left text-xs font-medium text-gray-500 cursor-pointer select-none hover:text-gray-300 light:hover:text-gray-700 transition-colors whitespace-nowrap ${className}`}
      onClick={() => toggleSort(col)}
    >
      {label}{sortKey === col ? (sortAsc ? " ↑" : " ↓") : ""}
    </th>
  );

  return (
    <div className="mx-6 mb-6 rounded-xl bg-[#141417] light:bg-white ring-1 ring-white/[0.06] light:ring-gray-950/[0.07] light:shadow-sm overflow-hidden">
      <CardHeader title="Bid suggestions" count={rows.length}>
        {keywordLists && (
          <KeywordListSelector
            lists={keywordLists.state}
            totalCount={keywordLists.totalCount}
            countFor={keywordLists.countFor}
            onExport={handleExport}
            copyTerms={() => sorted.map((r) => r.term)}
            exportLocked={false}
          />
        )}
      </CardHeader>
      <div className="px-4 py-3 border-b border-white/[0.07] light:border-black/[0.08] flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1.5 rounded-md bg-[#0a0a0c] light:bg-gray-50 px-2 py-1.5">
          <MagnifyingGlassIcon className="size-3.5 text-gray-500 shrink-0" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search keyword"
            className="bg-transparent text-xs text-gray-300 light:text-gray-700 placeholder-gray-600 light:placeholder-gray-400 outline-none min-w-0"
          />
        </div>

        <span className="ml-auto text-xs text-gray-600 light:text-gray-400">{filtered.length.toLocaleString()} / {rows.length.toLocaleString()}</span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] border-collapse">
          <thead>
            <tr className="border-b border-white/[0.07] light:border-black/[0.08]">
              <th className="w-10 px-3 py-2.5">
                <input
                  type="checkbox"
                  checked={allVisibleSelected}
                  onChange={toggleAll}
                  className="rounded border-gray-600 bg-transparent accent-indigo-500 cursor-pointer"
                />
              </th>
              <SortTh col="term" label="Keyword" />
              <SortTh col="volume" label="Volume" />
              <SortTh col="rank" label="Organic Rank" />
              <SortTh col="opportunity" label="Opportunity" />
              <SortTh col="tier" label="Suggested Bid" />
              <th className="px-3 py-2.5 text-left text-xs font-medium text-gray-500">Why</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => {
              const sel = selected.has(r.term);
              return (
                <tr key={r.term} className={`border-b border-white/[0.04] light:border-black/[0.05] hover:bg-white/[0.02] light:hover:bg-black/[0.02] transition-colors ${sel ? "bg-indigo-500/5" : ""}`}>
                  <td className="px-3 py-2.5">
                    <input
                      type="checkbox"
                      checked={sel}
                      onChange={() => toggleOne(r.term)}
                      className="rounded border-gray-600 bg-transparent accent-indigo-500 cursor-pointer"
                    />
                  </td>
                  <td className="px-3 py-2.5 text-sm text-gray-200 light:text-gray-800">{r.term}</td>
                  <td className="px-3 py-2.5 text-sm text-gray-300 light:text-gray-700 tabular-nums">{r.keyword.volume}</td>
                  <td className="px-3 py-2.5"><RankCell rank={r.keyword.rank} /></td>
                  <td className="px-3 py-2.5"><OpportunityCell value={r.keyword.opportunity} /></td>
                  <td className="px-3 py-2.5"><TierPill tier={r.tier} /></td>
                  <td className="px-3 py-2.5 text-xs text-gray-500 max-w-sm">{r.reason}</td>
                </tr>
              );
            })}
          </tbody>
        </table>

        {filtered.length === 0 && (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <MagnifyingGlassIcon className="size-8 text-gray-700 light:text-gray-300 mb-3" />
            <p className="text-sm font-medium text-gray-400 light:text-gray-600">
              {activeList && rows.length === 0 ? "This list is empty" : "No keywords match your search"}
            </p>
          </div>
        )}
      </div>

      <SelectionActionBar
        count={selected.size}
        total={rows.length}
        onClear={() => setSelected(new Set())}
        onCopy={handleCopySelection}
        onExport={handleExportSelection}
        keywordLists={keywordLists ? {
          lists: keywordLists.state.lists.filter((l) => l.id !== activeListId),
          onAdd: (listId) => { keywordLists.state.addTerms(listId, [...selected]); setSelected(new Set()); },
          onCreate: () => setNewListFromSelection([...selected]),
          onRemoveFromList: activeListId
            ? () => { keywordLists.state.removeTerms(activeListId, [...selected]); setSelected(new Set()); }
            : undefined,
        } : undefined}
      />

      {keywordLists && newListFromSelection && (
        <ListDialog
          title={`New list with ${newListFromSelection.length} keyword${newListFromSelection.length === 1 ? "" : "s"}`}
          initialName={defaultListName(keywordLists.state.lists)}
          initialColor={keywordLists.state.nextColor()}
          submitLabel="Create list"
          onCancel={() => setNewListFromSelection(null)}
          onSubmit={(name, color) => {
            keywordLists.state.createList(name, color, newListFromSelection);
            setNewListFromSelection(null);
            setSelected(new Set());
          }}
        />
      )}
    </div>
  );
}
