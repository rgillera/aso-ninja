"use client";

import { useState } from "react";
import Link from "next/link";
import {
  XMarkIcon,
  ClipboardDocumentIcon,
  ClipboardDocumentCheckIcon,
  StarIcon,
  TableCellsIcon,
  TrashIcon,
  PlusCircleIcon,
  LockClosedIcon,
  MinusCircleIcon,
} from "@heroicons/react/24/outline";
import { AddToListButton } from "@/features/aso/keywords/lists/AddToListButton";
import type { KeywordList } from "@/features/aso/keywords/lists/types";
import { usePlanSlug } from "@/features/dashboard/PlanContext";
import { isPlanAtLeast } from "@/features/subscription/planTiers";

type Props = {
  count: number;
  total: number;
  onClear: () => void;
  onCopy: () => void;
  onStar?: () => void;
  onExport?: () => void;
  onDelete?: () => void;
  onAdd?: () => void;
  // Keyword lists (Keyword Research): add the selection to a list or a new
  // one; onRemoveFromList is set while a list is open.
  keywordLists?: { lists: KeywordList[]; onAdd: (listId: string) => void; onCreate: () => void; onRemoveFromList?: () => void };
};

export function SelectionActionBar({ count, total, onClear, onCopy, onStar, onExport, onDelete, onAdd, keywordLists }: Props) {
  const [copied, setCopied] = useState(false);
  const planSlug = usePlanSlug();
  const exportLocked = !isPlanAtLeast(planSlug, "basic");

  if (count === 0) return null;

  function handleCopy() {
    onCopy();
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1 rounded-full bg-[#141417] light:bg-white shadow-2xl px-2 py-2">
      <button
        onClick={onClear}
        title="Clear selection"
        className="flex items-center justify-center size-8 rounded-full text-gray-400 light:text-gray-600 hover:text-white light:hover:text-gray-900 hover:bg-white/[0.06] light:hover:bg-black/[0.05] transition-colors"
      >
        <XMarkIcon className="size-4" />
      </button>
      <span className="px-2 text-xs font-medium text-gray-300 light:text-gray-700 whitespace-nowrap">{count}/{total} selected</span>
      <div className="w-px h-5 bg-white/[0.1] light:bg-black/[0.1] mx-1" />
      <button
        onClick={handleCopy}
        title="Copy to clipboard"
        className="flex items-center justify-center size-8 rounded-full text-gray-400 light:text-gray-600 hover:text-white light:hover:text-gray-900 hover:bg-white/[0.06] light:hover:bg-black/[0.05] transition-colors"
      >
        {copied ? <ClipboardDocumentCheckIcon className="size-4 text-emerald-400 light:text-emerald-700" /> : <ClipboardDocumentIcon className="size-4" />}
      </button>
      {onAdd && (
        <button
          onClick={onAdd}
          title="Add to tracked keywords"
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium text-indigo-400 light:text-indigo-600 hover:text-indigo-300 light:hover:text-indigo-600 hover:bg-white/[0.06] light:hover:bg-black/[0.05] transition-colors"
        >
          <PlusCircleIcon className="size-4" />
          Add
        </button>
      )}
      {keywordLists && (
        <AddToListButton
          lists={keywordLists.lists}
          onPick={keywordLists.onAdd}
          onCreate={keywordLists.onCreate}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium text-indigo-400 light:text-indigo-600 hover:text-indigo-300 light:hover:text-indigo-600 hover:bg-white/[0.06] light:hover:bg-black/[0.05] transition-colors"
        />
      )}
      {keywordLists?.onRemoveFromList && (
        <button
          onClick={keywordLists.onRemoveFromList}
          title="Remove from this list (stays tracked)"
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium text-gray-400 light:text-gray-600 hover:text-white light:hover:text-gray-900 hover:bg-white/[0.06] light:hover:bg-black/[0.05] transition-colors"
        >
          <MinusCircleIcon className="size-4" />
          Remove from list
        </button>
      )}
      {onStar && (
        <button
          onClick={onStar}
          title="Star selection"
          className="flex items-center justify-center size-8 rounded-full text-gray-400 light:text-gray-600 hover:text-amber-400 light:hover:text-amber-700 hover:bg-white/[0.06] light:hover:bg-black/[0.05] transition-colors"
        >
          <StarIcon className="size-4" />
        </button>
      )}
      {onExport && (
        exportLocked ? (
          <Link
            href="/dashboard/subscription"
            title="Upgrade to Pro to export to CSV"
            className="flex items-center justify-center size-8 rounded-full text-gray-600 light:text-gray-400 hover:text-emerald-400 light:hover:text-emerald-700 hover:bg-white/[0.06] light:hover:bg-black/[0.05] transition-colors"
          >
            <LockClosedIcon className="size-4" />
          </Link>
        ) : (
          <button
            onClick={onExport}
            title="Export to Google Sheets (CSV)"
            className="flex items-center justify-center size-8 rounded-full text-gray-400 light:text-gray-600 hover:text-emerald-400 light:hover:text-emerald-700 hover:bg-white/[0.06] light:hover:bg-black/[0.05] transition-colors"
          >
            <TableCellsIcon className="size-4" />
          </button>
        )
      )}
      {onDelete && (
        <button
          onClick={onDelete}
          title="Delete selection"
          className="flex items-center justify-center size-8 rounded-full text-gray-400 light:text-gray-600 hover:text-red-400 light:hover:text-red-600 hover:bg-white/[0.06] light:hover:bg-black/[0.05] transition-colors"
        >
          <TrashIcon className="size-4" />
        </button>
      )}
    </div>
  );
}
