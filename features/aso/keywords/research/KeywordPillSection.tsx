"use client";

import { useState, useEffect, type ReactNode } from "react";
import { PlusIcon, CheckIcon, MinusIcon } from "@heroicons/react/24/outline";

// Shared by the AI Suggestions and Competitor Gap tabs: a labelled section of
// keyword pills that track on click, with a tracked count and "Analyze all".

const PAGE = 15;
const STEP = 20;

export type PillKeyword = { term: string };

export function KeywordPill({ term, tracked, onAdd, onRemove, translation, loadingTranslation, tooltip }: {
  term: string;
  tracked: boolean;
  onAdd: (term: string) => void;
  onRemove?: (term: string) => void;
  translation?: string;
  loadingTranslation?: boolean;
  tooltip?: string;
}) {
  const [hovered, setHovered] = useState(false);
  return (
    <button
      onClick={() => tracked ? onRemove?.(term) : onAdd(term)}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      title={tooltip}
      className={`group flex items-center gap-1 rounded-md px-2.5 py-1 text-xs transition-all ${
        tracked
          ? hovered
            ? "bg-red-500/10 ring-1 ring-red-500/40 text-red-400 light:text-red-600 cursor-pointer"
            : "bg-indigo-500/20 ring-1 ring-indigo-500/40 text-indigo-300 light:text-indigo-600"
          : "bg-[#0a0a0c] light:bg-gray-50 text-gray-300 light:text-gray-700 hover:bg-indigo-500/10 hover:ring-1 hover:ring-indigo-500/50 hover:text-white light:hover:text-gray-900"
      }`}
    >
      {tracked
        ? hovered
          ? <MinusIcon className="size-3 text-red-400 light:text-red-600 shrink-0" />
          : <CheckIcon className="size-3 text-indigo-400 light:text-indigo-600 shrink-0" />
        : <PlusIcon className="size-3 text-gray-500 group-hover:text-indigo-400 light:group-hover:text-indigo-600 transition-colors shrink-0" />
      }
      <span className="flex flex-col items-start leading-tight py-0.5">
        <span>{term}</span>
        {translation && (
          <span className="text-[10px] text-gray-500">(en) {translation}</span>
        )}
        {loadingTranslation && !translation && (
          <span className="h-2 w-10 rounded bg-white/[0.08] light:bg-black/[0.06] animate-pulse" />
        )}
      </span>
    </button>
  );
}

export function KeywordPillSection<K extends PillKeyword>({
  label,
  icon,
  hint,
  keywords,
  trackedSet,
  onAdd,
  onRemove,
  onAddAll,
  translations,
  translating,
  tooltipFor,
  emptyText = "No keywords found.",
  onVisibleChange,
  action,
  note,
}: {
  label: string;
  /** Shown before the label. Defaults to the indigo sparkle. */
  icon?: ReactNode;
  /** Longer explanation, shown on hover over the label. */
  hint?: string;
  keywords: K[] | null;
  trackedSet: Set<string>;
  onAdd: (term: string) => void;
  onRemove?: (term: string) => void;
  onAddAll?: (terms: string[]) => void;
  translations?: Record<string, string>;
  translating?: boolean;
  tooltipFor?: (kw: K) => string | undefined;
  emptyText?: string;
  /** Called with the terms on screen, e.g. to translate only those. */
  onVisibleChange?: (terms: string[]) => void;
  /** Extra control in the header, before "Analyze all". */
  action?: ReactNode;
  /** A line under the header, e.g. progress. */
  note?: ReactNode;
}) {
  const [visibleCount, setVisibleCount] = useState(PAGE);
  const tracked = keywords?.filter((k) => trackedSet.has(k.term)).length ?? 0;
  const total = keywords?.length ?? 0;
  const visible = keywords?.slice(0, visibleCount);
  const visibleKey = visible?.map((k) => k.term).join("\n") ?? "";

  useEffect(() => {
    onVisibleChange?.(visibleKey ? visibleKey.split("\n") : []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleKey]);

  return (
    <div className="py-3 border-b border-white/[0.05] light:border-black/[0.04] last:border-0">
      <div className="flex items-center justify-between mb-2.5">
        <div className="flex items-center gap-2">
          <span title={hint} className="text-[10px] font-bold uppercase tracking-widest text-gray-500 flex items-center gap-1">
            {icon ?? <span className="text-indigo-400 light:text-indigo-600">✦</span>}
            {label}
          </span>
          {keywords && <span className="text-[10px] text-gray-600 light:text-gray-400">{tracked} / {total}</span>}
        </div>
        <div className="flex items-center gap-3">
          {action}
          {total > 0 && (
            <button
              onClick={() => {
                const untracked = keywords?.filter((k) => !trackedSet.has(k.term)).map((k) => k.term) ?? [];
                if (!untracked.length) return;
                if (onAddAll) onAddAll(untracked); else untracked.forEach(onAdd);
              }}
              className="text-xs text-indigo-400 light:text-indigo-600 hover:text-indigo-300 light:hover:text-indigo-600 transition-colors"
            >
              + Analyze all
            </button>
          )}
        </div>
      </div>
      {note && <div className="-mt-1 mb-2.5 text-[11px] text-gray-500">{note}</div>}

      {keywords === null ? (
        <div className="flex flex-wrap gap-1.5">
          {[...Array(8)].map((_, i) => (
            <div key={i} className="h-6 rounded-md bg-white/[0.04] light:bg-black/[0.04] animate-pulse" style={{ width: `${50 + i * 12}px` }} />
          ))}
        </div>
      ) : keywords.length === 0 ? (
        <p className="text-xs text-gray-600 light:text-gray-400">{emptyText}</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-1.5">
            {visible!.map((kw) => (
              <KeywordPill
                key={kw.term}
                term={kw.term}
                tracked={trackedSet.has(kw.term)}
                onAdd={onAdd}
                onRemove={onRemove}
                tooltip={tooltipFor?.(kw)}
                translation={translations?.[kw.term]?.toLowerCase() !== kw.term.toLowerCase() ? translations?.[kw.term] : undefined}
                loadingTranslation={translating && !(kw.term in (translations ?? {}))}
              />
            ))}
          </div>
          {keywords.length > PAGE && (
            <button
              onClick={() => setVisibleCount((v) => v < total ? Math.min(v + STEP, total) : PAGE)}
              className="mt-2 text-[11px] text-indigo-400 light:text-indigo-600 hover:text-indigo-300 light:hover:text-indigo-600 transition-colors"
            >
              {visibleCount < total ? `Show more (${Math.min(STEP, total - visibleCount)} more)` : "Show less"}
            </button>
          )}
        </>
      )}
    </div>
  );
}
