"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import {
  ChevronDownIcon,
  PlusIcon,
  DocumentDuplicateIcon,
  ClipboardDocumentIcon,
  ClipboardDocumentCheckIcon,
  ArrowDownTrayIcon,
  CheckIcon,
  PencilSquareIcon,
  TrashIcon,
  LockClosedIcon,
  RectangleStackIcon,
} from "@heroicons/react/24/outline";
import { KEYWORD_LIST_COLORS, LIST_DOT, type KeywordList, type KeywordListColor } from "@/features/aso/keywords/lists/types";
import type { KeywordListsState } from "@/features/aso/keywords/lists/useKeywordLists";

type Props = {
  lists: KeywordListsState;
  /** Tracked keywords in the app, for "All keywords". */
  totalCount: number;
  /** A list's keyword count, counting only keywords still tracked. */
  countFor: (list: KeywordList) => number;
  onExport: () => void;
  exportLocked: boolean;
  /** The keywords in the current view (open list, filters applied), for
   * the copy button. */
  copyTerms: () => string[];
  /** Below Pro: a single upgrade link in place of the list controls. */
  locked?: boolean;
};

const iconBtn =
  "flex items-center justify-center rounded-lg bg-[#0a0a0c] light:bg-gray-50 ring-1 ring-white/[0.08] light:ring-black/[0.08] size-8 text-gray-400 light:text-gray-600 hover:text-white light:hover:text-gray-900 transition-colors disabled:opacity-40 disabled:hover:text-gray-400 light:disabled:hover:text-gray-600";

export function defaultListName(lists: KeywordList[]) {
  const taken = new Set(lists.map((l) => l.name));
  let n = lists.length + 1;
  while (taken.has(`Keyword list #${n}`)) n++;
  return `Keyword list #${n}`;
}

// Copies the current view's keywords, comma-separated (same format as the
// selection bar's copy), with a checkmark for a moment to confirm.
function CopyKeywordsButton({ getTerms }: { getTerms: () => string[] }) {
  const [copied, setCopied] = useState(false);
  function copy() {
    const terms = getTerms();
    if (!terms.length) return;
    navigator.clipboard.writeText(terms.join(", ")).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }
  return (
    <button title={copied ? "Copied" : "Copy keywords"} aria-label="Copy keywords" onClick={copy} className={iconBtn}>
      {copied
        ? <ClipboardDocumentCheckIcon className="size-4 text-emerald-400 light:text-emerald-700" />
        : <ClipboardDocumentIcon className="size-4" />}
    </button>
  );
}

export function KeywordListSelector({ lists, totalCount, countFor, onExport, exportLocked, copyTerms, locked = false }: Props) {
  const [menuPos, setMenuPos] = useState<{ left: number; top: number; width: number } | null>(null);
  const [dialog, setDialog] = useState<
    | { mode: "create" }
    | { mode: "rename"; list: KeywordList }
    | { mode: "delete"; list: KeywordList }
    | null
  >(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const active = lists.activeList;

  useEffect(() => {
    if (!menuPos) return;
    function onMouseDown(e: MouseEvent) {
      if (btnRef.current?.contains(e.target as Node) || menuRef.current?.contains(e.target as Node)) return;
      setMenuPos(null);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setMenuPos(null);
    }
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuPos]);

  function toggleMenu() {
    if (menuPos || !btnRef.current) return setMenuPos(null);
    const r = btnRef.current.getBoundingClientRect();
    setMenuPos({ left: r.left, top: r.bottom + 4, width: Math.max(r.width, 260) });
  }

  function pick(id: string | null) {
    lists.setActiveListId(id);
    setMenuPos(null);
  }

  // "<name> copy 1", then "copy 2" and so on: the first number no list has
  // yet. Duplicating a copy counts from the original's name, so "X copy 1"
  // gives "X copy 2", not "X copy 1 copy 1".
  function duplicateName(name: string) {
    const base = name.replace(/ copy \d+$/, "");
    const taken = new Set(lists.lists.map((l) => l.name));
    let n = 1;
    const make = (i: number) => {
      const suffix = ` copy ${i}`;
      return base.slice(0, 60 - suffix.length) + suffix;
    };
    while (taken.has(make(n))) n++;
    return make(n);
  }

  function duplicate(list: KeywordList) {
    setMenuPos(null);
    lists.createList(duplicateName(list.name), lists.nextColor(), list.terms);
  }

  if (locked) {
    return (
      <div className="flex items-center gap-2">
        <Link
          href="/dashboard/subscription"
          title="Group keywords into lists. Upgrade to Pro to use keyword lists."
          className="flex items-center gap-2 rounded-lg bg-[#0a0a0c] light:bg-gray-50 ring-1 ring-white/[0.08] light:ring-black/[0.08] h-8 px-3 text-xs text-gray-400 light:text-gray-600 hover:text-white light:hover:text-gray-900 hover:ring-violet-500/40 transition-colors"
        >
          <RectangleStackIcon className="size-3.5" />
          <span className="font-medium">Keyword lists</span>
          <span className="inline-flex items-center gap-1 rounded-full bg-violet-500/10 px-1.5 py-px text-[10px] font-semibold text-violet-400 light:text-violet-700">
            <LockClosedIcon className="size-2.5" />
            Pro
          </span>
        </Link>
        <CopyKeywordsButton getTerms={copyTerms} />
        {exportLocked ? (
          <Link href="/dashboard/subscription" title="Upgrade to Pro to export to CSV" aria-label="Upgrade to export" className={iconBtn}>
            <LockClosedIcon className="size-4" />
          </Link>
        ) : (
          <button title="Export to CSV" aria-label="Export to CSV" onClick={onExport} className={iconBtn}>
            <ArrowDownTrayIcon className="size-4" />
          </button>
        )}
      </div>
    );
  }

  return (
    <>
      <div className="flex items-center gap-2">
        <button
          ref={btnRef}
          onClick={toggleMenu}
          className="flex items-center gap-2 rounded-lg bg-[#0a0a0c] light:bg-gray-50 ring-1 ring-white/[0.08] light:ring-black/[0.08] h-8 px-3 text-xs text-gray-200 light:text-gray-800 hover:ring-indigo-500/40 transition-colors min-w-[200px] max-w-[280px]"
        >
          <span className={`size-2 rounded-full shrink-0 ${active ? LIST_DOT[active.color] : "bg-gray-600 light:bg-gray-300"}`} />
          <span className="flex-1 text-left font-medium truncate">{active ? active.name : "All keywords"}</span>
          <span className="rounded-full bg-white/[0.06] light:bg-black/[0.05] text-gray-400 light:text-gray-600 text-[11px] font-semibold tabular-nums px-1.5 py-0.5 leading-none">
            {(active ? countFor(active) : totalCount).toLocaleString()}
          </span>
          <ChevronDownIcon className="size-3.5 text-gray-500 shrink-0" />
        </button>
        <button title="New list" aria-label="New list" onClick={() => setDialog({ mode: "create" })} className={iconBtn}>
          <PlusIcon className="size-4" />
        </button>
        <CopyKeywordsButton getTerms={copyTerms} />
        {exportLocked ? (
          <Link href="/dashboard/subscription" title="Upgrade to Pro to export to CSV" aria-label="Upgrade to export" className={iconBtn}>
            <LockClosedIcon className="size-4" />
          </Link>
        ) : (
          <button title="Export to CSV" aria-label="Export to CSV" onClick={onExport} className={iconBtn}>
            <ArrowDownTrayIcon className="size-4" />
          </button>
        )}
      </div>

      {menuPos && createPortal(
        <div
          ref={menuRef}
          style={{ position: "fixed", left: menuPos.left, top: menuPos.top, width: menuPos.width, zIndex: 9999 }}
          className="bg-[#141417] light:bg-white rounded-xl shadow-2xl ring-1 ring-white/[0.08] light:ring-black/[0.08] py-1"
        >
          <div className="max-h-80 overflow-y-auto">
            <MenuRow
              dot="bg-gray-600 light:bg-gray-300"
              name="All keywords"
              count={totalCount}
              selected={!active}
              onPick={() => pick(null)}
            />
            {lists.lists.map((l) => (
              <MenuRow
                key={l.id}
                dot={LIST_DOT[l.color]}
                name={l.name}
                count={countFor(l)}
                selected={active?.id === l.id}
                onPick={() => pick(l.id)}
                onRename={() => { setMenuPos(null); setDialog({ mode: "rename", list: l }); }}
                onDuplicate={() => duplicate(l)}
                onDelete={() => { setMenuPos(null); setDialog({ mode: "delete", list: l }); }}
              />
            ))}
          </div>
          <button
            onClick={() => { setMenuPos(null); setDialog({ mode: "create" }); }}
            className="flex items-center gap-2 w-full px-3 py-2 mt-1 border-t border-white/[0.06] light:border-black/[0.06] text-xs font-medium text-indigo-400 light:text-indigo-600 hover:bg-white/[0.04] light:hover:bg-black/[0.04] transition-colors"
          >
            <PlusIcon className="size-3.5" />
            New list
          </button>
        </div>,
        document.body
      )}

      {dialog?.mode === "create" && (
        <ListDialog
          title="New keyword list"
          initialName={defaultListName(lists.lists)}
          initialColor={lists.nextColor()}
          submitLabel="Create list"
          onCancel={() => setDialog(null)}
          onSubmit={(name, color) => { setDialog(null); lists.createList(name, color); }}
        />
      )}
      {dialog?.mode === "rename" && (
        <ListDialog
          title="Edit list"
          initialName={dialog.list.name}
          initialColor={dialog.list.color}
          submitLabel="Save"
          onCancel={() => setDialog(null)}
          onSubmit={(name, color) => { setDialog(null); lists.updateList(dialog.list.id, { name, color }); }}
        />
      )}
      {dialog?.mode === "delete" && (
        <DeleteListDialog
          name={dialog.list.name}
          onCancel={() => setDialog(null)}
          onConfirm={() => { setDialog(null); lists.deleteList(dialog.list.id); }}
        />
      )}
    </>
  );
}

function MenuRow({ dot, name, count, selected, onPick, onRename, onDuplicate, onDelete }: {
  dot: string;
  name: string;
  count: number;
  selected: boolean;
  onPick: () => void;
  onRename?: () => void;
  onDuplicate?: () => void;
  onDelete?: () => void;
}) {
  return (
    <div className={`group flex items-center gap-2 px-3 py-2 text-xs transition-colors hover:bg-white/[0.04] light:hover:bg-black/[0.04] ${selected ? "text-white light:text-gray-900" : "text-gray-300 light:text-gray-700"}`}>
      <button onClick={onPick} className="flex flex-1 min-w-0 items-center gap-2 text-left">
        <span className={`size-2 rounded-full shrink-0 ${dot}`} />
        <span className="truncate font-medium">{name}</span>
        <span className="text-gray-500 tabular-nums">{count.toLocaleString()}</span>
        {selected && <CheckIcon className="size-3.5 text-indigo-400 light:text-indigo-600 shrink-0" />}
      </button>
      {onRename && (
        <button onClick={onRename} title="Edit list" aria-label={`Edit ${name}`} className="opacity-0 group-hover:opacity-100 focus:opacity-100 text-gray-500 hover:text-white light:hover:text-gray-900 transition-opacity">
          <PencilSquareIcon className="size-3.5" />
        </button>
      )}
      {onDuplicate && (
        <button onClick={onDuplicate} title="Duplicate list" aria-label={`Duplicate ${name}`} className="opacity-0 group-hover:opacity-100 focus:opacity-100 text-gray-500 hover:text-white light:hover:text-gray-900 transition-opacity">
          <DocumentDuplicateIcon className="size-3.5" />
        </button>
      )}
      {onDelete && (
        <button onClick={onDelete} title="Delete list" aria-label={`Delete ${name}`} className="opacity-0 group-hover:opacity-100 focus:opacity-100 text-gray-500 hover:text-red-400 light:hover:text-red-600 transition-opacity">
          <TrashIcon className="size-3.5" />
        </button>
      )}
    </div>
  );
}

function useEscape(onCancel: () => void) {
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onCancel();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onCancel]);
}

export function ListDialog({ title, initialName, initialColor, submitLabel, onCancel, onSubmit }: {
  title: string;
  initialName: string;
  initialColor: KeywordListColor;
  submitLabel: string;
  onCancel: () => void;
  onSubmit: (name: string, color: KeywordListColor) => void;
}) {
  const [name, setName] = useState(initialName);
  const [color, setColor] = useState<KeywordListColor>(initialColor);
  useEscape(onCancel);
  const valid = name.trim().length > 0;

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center px-4">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onCancel} />
      <form
        onSubmit={(e) => { e.preventDefault(); if (valid) onSubmit(name.trim(), color); }}
        className="relative w-full max-w-sm rounded-2xl bg-gray-900 light:bg-white shadow-2xl p-6"
      >
        <h2 className="text-base font-semibold text-white light:text-gray-900">{title}</h2>
        <label className="block mt-4 text-xs font-medium text-gray-400 light:text-gray-600">
          Name
          <input
            autoFocus
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
            onFocus={(e) => e.target.select()}
            className="mt-1.5 w-full rounded-lg bg-[#0a0a0c] light:bg-gray-50 ring-1 ring-white/[0.08] light:ring-black/[0.1] px-3 py-2 text-sm text-white light:text-gray-900 outline-none focus:ring-indigo-500/60"
          />
        </label>
        <div className="mt-4">
          <p className="text-xs font-medium text-gray-400 light:text-gray-600">Color</p>
          <div className="mt-2 flex items-center gap-2">
            {KEYWORD_LIST_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setColor(c)}
                aria-label={c}
                aria-pressed={color === c}
                className={`size-6 rounded-full ${LIST_DOT[c]} transition-shadow ${color === c ? "ring-2 ring-offset-2 ring-white/70 ring-offset-gray-900 light:ring-gray-900/60 light:ring-offset-white" : "opacity-70 hover:opacity-100"}`}
              />
            ))}
          </div>
        </div>
        <div className="flex justify-end gap-3 pt-6">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg px-4 py-2 text-sm text-gray-400 light:text-gray-600 hover:bg-white/5 light:hover:bg-black/[0.04] hover:text-white light:hover:text-gray-900 transition-colors"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!valid}
            className="rounded-lg bg-indigo-500 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-400 disabled:opacity-50 transition-colors"
          >
            {submitLabel}
          </button>
        </div>
      </form>
    </div>,
    document.body
  );
}

function DeleteListDialog({ name, onCancel, onConfirm }: { name: string; onCancel: () => void; onConfirm: () => void }) {
  useEscape(onCancel);
  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center px-4">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onCancel} />
      <div className="relative w-full max-w-sm rounded-2xl bg-gray-900 light:bg-white shadow-2xl p-6">
        <h2 className="text-base font-semibold text-white light:text-gray-900">Delete &ldquo;{name}&rdquo;?</h2>
        <p className="mt-1 text-sm text-gray-400 light:text-gray-600">
          Only the list is deleted. Its keywords stay tracked.
        </p>
        <div className="flex justify-end gap-3 pt-6">
          <button
            type="button"
            onClick={onCancel}
            autoFocus
            className="rounded-lg px-4 py-2 text-sm text-gray-400 light:text-gray-600 hover:bg-white/5 light:hover:bg-black/[0.04] hover:text-white light:hover:text-gray-900 transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="rounded-lg bg-red-500 px-4 py-2 text-sm font-semibold text-white hover:bg-red-400 transition-colors"
          >
            Delete list
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
