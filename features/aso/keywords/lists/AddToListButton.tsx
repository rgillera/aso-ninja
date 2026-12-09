"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDownIcon, PlusIcon, RectangleStackIcon } from "@heroicons/react/24/outline";
import { LIST_DOT, type KeywordList } from "./types";

// "Add to list ▾" for a bulk selection bar. Opens upward when the trigger
// sits near the bottom of the viewport (the fixed selection bar).
export function AddToListButton({ lists, onPick, onCreate, className }: {
  lists: KeywordList[];
  onPick: (listId: string) => void;
  onCreate: () => void;
  className: string;
}) {
  const [pos, setPos] = useState<{ left: number; top: number } | { left: number; bottom: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!pos) return;
    function onMouseDown(e: MouseEvent) {
      if (btnRef.current?.contains(e.target as Node) || menuRef.current?.contains(e.target as Node)) return;
      setPos(null);
    }
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, [pos]);

  function toggle() {
    if (pos || !btnRef.current) return setPos(null);
    const r = btnRef.current.getBoundingClientRect();
    const left = Math.max(8, Math.min(r.left, window.innerWidth - 232));
    setPos(window.innerHeight - r.bottom < 320 ? { left, bottom: window.innerHeight - r.top + 6 } : { left, top: r.bottom + 6 });
  }

  return (
    <>
      <button ref={btnRef} onClick={toggle} className={className}>
        <RectangleStackIcon className="size-4" />
        Add to list
        <ChevronDownIcon className="size-3" />
      </button>
      {pos && createPortal(
        <div
          ref={menuRef}
          style={{ position: "fixed", left: pos.left, ...("top" in pos ? { top: pos.top } : { bottom: pos.bottom }), zIndex: 9999 }}
          className="w-56 bg-[#141417] light:bg-white rounded-xl shadow-2xl ring-1 ring-white/[0.08] light:ring-black/[0.08] py-1"
        >
          <div className="max-h-64 overflow-y-auto">
            {lists.map((l) => (
              <button
                key={l.id}
                onClick={() => { setPos(null); onPick(l.id); }}
                className="flex items-center gap-2 w-full text-left px-3 py-2 text-xs text-gray-300 light:text-gray-700 hover:bg-white/[0.04] light:hover:bg-black/[0.04] transition-colors"
              >
                <span className={`size-2 rounded-full shrink-0 ${LIST_DOT[l.color]}`} />
                <span className="truncate">{l.name}</span>
              </button>
            ))}
          </div>
          <button
            onClick={() => { setPos(null); onCreate(); }}
            className={`flex items-center gap-2 w-full px-3 py-2 text-xs font-medium text-indigo-400 light:text-indigo-600 hover:bg-white/[0.04] light:hover:bg-black/[0.04] transition-colors ${lists.length ? "mt-1 border-t border-white/[0.06] light:border-black/[0.06]" : ""}`}
          >
            <PlusIcon className="size-3.5" />
            New list with selection
          </button>
        </div>,
        document.body
      )}
    </>
  );
}
