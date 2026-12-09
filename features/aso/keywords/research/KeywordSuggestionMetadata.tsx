"use client";

import { useState, useEffect, useRef } from "react";
import { PlusIcon, CheckIcon, MinusIcon } from "@heroicons/react/24/outline";
import type { ActiveApp } from "@/features/dashboard/ActiveAppContext";
import type { Keyword } from "./types";
import type { AppMetadataResult, MetadataKeyword } from "@/app/api/keywords/app-metadata/route";
import { AnalyzeAllButton } from "./ui";

type Props = {
  activeApp?: ActiveApp;
  trackedKeywords: Keyword[];
  onAddKeyword: (keyword: string) => void;
  onAddKeywords?: (keywords: string[]) => void;
  onRemoveKeyword?: (keyword: string) => void;
  translateToggle?: boolean;
};

function KeywordPill({ kw, tracked, onAdd, onRemove, translation, loadingTranslation }: {
  kw: MetadataKeyword;
  tracked: boolean;
  onAdd: (term: string) => void;
  onRemove?: (term: string) => void;
  translation?: string;
  loadingTranslation?: boolean;
}) {
  const [hovered, setHovered] = useState(false);

  return (
    <button
      onClick={() => tracked ? onRemove?.(kw.term) : onAdd(kw.term)}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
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
        <span>{kw.term}</span>
        {translation && (
          <span className="text-[10px] text-gray-500">(en) {translation}</span>
        )}
        {loadingTranslation && !translation && (
          <span className="h-2 w-10 rounded bg-white/[0.08] light:bg-black/[0.06] animate-pulse" />
        )}
      </span>
      {kw.volume > 0 && (
        <span className={`ml-0.5 font-semibold tabular-nums ${tracked ? (hovered ? "text-red-400 light:text-red-600" : "text-indigo-400 light:text-indigo-600") : "text-gray-500"}`}>
          {kw.volume}
        </span>
      )}
    </button>
  );
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max).trimEnd()}…` : text;
}

function MetadataSection({
  label,
  keywords,
  rawText,
  trackedSet,
  onAdd,
  onRemove,
  onAddAll,
  placeholder,
  onLoadMore,
  loadingMore,
  loadMoreCount,
  translations,
  translating,
}: {
  label: string;
  keywords: MetadataKeyword[] | null;
  rawText?: string;
  trackedSet: Set<string>;
  onAdd: (term: string) => void;
  onRemove?: (term: string) => void;
  onAddAll?: (terms: string[]) => void;
  placeholder?: React.ReactNode;
  onLoadMore?: () => void;
  loadingMore?: boolean;
  loadMoreCount?: number;
  translations?: Record<string, string>;
  translating?: boolean;
}) {
  const tracked = keywords?.filter((k) => trackedSet.has(k.term)).length ?? 0;
  const total = keywords?.length ?? 0;

  return (
    <div className="py-3 border-b border-white/[0.05] light:border-black/[0.04] last:border-0">
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-bold uppercase tracking-widest text-gray-500">{label}</span>
          {keywords && <span className="text-[10px] text-gray-600 light:text-gray-400">{tracked} / {total}</span>}
        </div>
        <AnalyzeAllButton
          onClick={() => {
            const untracked = keywords?.filter((k) => !trackedSet.has(k.term)).map((k) => k.term) ?? [];
            if (!untracked.length) return;
            if (onAddAll) onAddAll(untracked); else untracked.forEach(onAdd);
          }}
        />
      </div>
      {placeholder ?? (
        keywords === null ? (
          <div className="flex flex-wrap gap-1.5">
            {[...Array(6)].map((_, i) => (
              <div key={i} className="h-6 rounded-md bg-white/[0.04] light:bg-black/[0.04] animate-pulse" style={{ width: `${50 + i * 15}px` }} />
            ))}
          </div>
        ) : keywords.length === 0 ? (
          rawText?.trim() ? (
            <p className="text-xs text-gray-600 light:text-gray-400">
              Every word in <span className="text-gray-400 light:text-gray-600">&ldquo;{truncate(rawText, 140)}&rdquo;</span> is too common to track as a keyword.
            </p>
          ) : (
            <p className="text-xs text-gray-600 light:text-gray-400">No keywords found.</p>
          )
        ) : (
          <>
            <div className="flex flex-wrap gap-1.5">
              {keywords.map((kw) => (
                <KeywordPill
                  key={kw.term}
                  kw={kw}
                  tracked={trackedSet.has(kw.term)}
                  onAdd={onAdd}
                  onRemove={onRemove}
                  translation={translations?.[kw.term]?.toLowerCase() !== kw.term.toLowerCase() ? translations?.[kw.term] : undefined}
                  loadingTranslation={translating && !(kw.term in (translations ?? {}))}
                />
              ))}
            </div>
            {onLoadMore && (
              <button
                onClick={onLoadMore}
                disabled={loadingMore}
                className="mt-2 text-[11px] text-indigo-400 light:text-indigo-600 hover:text-indigo-300 light:hover:text-indigo-600 disabled:opacity-50 transition-colors"
              >
                {loadingMore ? "Loading…" : `Show more (${loadMoreCount ?? 20} more)`}
              </button>
            )}
          </>
        )
      )}
    </div>
  );
}

export function KeywordSuggestionMetadata({ activeApp, trackedKeywords, onAddKeyword, onAddKeywords, onRemoveKeyword, translateToggle }: Props) {
  const metaKey = activeApp?.store_id ? `${activeApp.store_id}|${activeApp.store}|${activeApp.country}` : null;
  const [data, setData] = useState<AppMetadataResult | null>(null);
  const [loading, setLoading] = useState(Boolean(metaKey));
  const [descKeywords, setDescKeywords] = useState<MetadataKeyword[]>([]);
  const [hasMoreDesc, setHasMoreDesc] = useState(false);
  const [descTotal, setDescTotal] = useState(0);
  const [descOffset, setDescOffset] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [translations, setTranslations] = useState<Record<string, string>>({});
  // Terms already sent for translation (done or in flight).
  const requestedTranslations = useRef(new Set<string>());

  // A different app: clear the old app's keywords during render (not in an
  // effect) so they never flash, and show the loading state until the fetch
  // below lands.
  const [shownKey, setShownKey] = useState(metaKey);
  if (shownKey !== metaKey) {
    setShownKey(metaKey);
    setLoading(Boolean(metaKey));
    setData(null);
    setDescKeywords([]);
    setHasMoreDesc(false);
    setDescTotal(0);
    setDescOffset(0);
  }

  const fetchMetadata = (storeId: string, store: string, country: string, offset: number) => {
    const params = new URLSearchParams({ storeId, store, country, descOffset: String(offset) });
    return fetch(`/api/keywords/app-metadata?${params}`).then((r) => r.json() as Promise<AppMetadataResult>);
  };

  const applyPage = (d: AppMetadataResult, offset: number) => {
    setHasMoreDesc(d.hasMoreDesc);
    setDescTotal(d.descTotal);
    setDescOffset(offset);
  };

  useEffect(() => {
    if (!activeApp?.store_id) return;
    let stale = false;
    fetchMetadata(activeApp.store_id, activeApp.store ?? "ios", activeApp.country ?? "us", 0)
      .then((d) => {
        if (stale) return;
        setData(d);
        setDescKeywords(d.descriptionKeywords);
        applyPage(d, 0);
      })
      .catch(() => {})
      .finally(() => { if (!stale) setLoading(false); });
    return () => { stale = true; };
  }, [activeApp?.store_id, activeApp?.store, activeApp?.country]);

  const handleLoadMore = () => {
    if (!activeApp?.store_id || loadingMore) return;
    setLoadingMore(true);
    const nextOffset = descOffset + 20;
    fetchMetadata(activeApp.store_id, activeApp.store ?? "ios", activeApp.country ?? "us", nextOffset)
      .then((d) => {
        setDescKeywords((prev) => [...prev, ...d.descriptionKeywords]);
        applyPage(d, nextOffset);
      })
      .catch(() => {})
      .finally(() => setLoadingMore(false));
  };

  useEffect(() => {
    if (!translateToggle) return;
    const allTerms = [
      ...(data?.titleKeywords ?? []),
      ...(data?.subtitleKeywords ?? []),
      ...descKeywords,
    ].map((k) => k.term);
    const terms = [...new Set(allTerms)].filter((t) => !requestedTranslations.current.has(t));
    if (!terms.length) return;
    terms.forEach((t) => requestedTranslations.current.add(t));
    // Every requested term gets an entry, itself if the API skipped it or
    // failed, so its loading shimmer always ends.
    const untranslated = Object.fromEntries(terms.map((t) => [t, t]));
    fetch("/api/keywords/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ terms }),
    })
      .then((r) => r.json())
      .then(({ translations: fresh }: { translations: Record<string, string> }) => {
        setTranslations((prev) => ({ ...prev, ...untranslated, ...fresh }));
      })
      .catch(() => setTranslations((prev) => ({ ...untranslated, ...prev })));
  }, [translateToggle, data, descKeywords]);

  const trackedSet = new Set(trackedKeywords.map((k) => k.keyword.toLowerCase()));

  if (!activeApp?.store_id) {
    return <p className="px-4 py-4 text-xs text-gray-600 light:text-gray-400 text-center">Select an app to see its metadata keywords.</p>;
  }

  const subtitleLabel = activeApp.store === "android" ? "Short Description Keywords" : "Subtitle Keywords";

  return (
    <div className="px-4">
      <MetadataSection
        label="Title Keywords"
        keywords={loading ? null : (data?.titleKeywords ?? [])}
        rawText={data?.title}
        trackedSet={trackedSet}
        onAdd={onAddKeyword}
        onRemove={onRemoveKeyword}
        onAddAll={onAddKeywords}
        translations={translateToggle ? translations : undefined}
        translating={translateToggle}
      />
      <MetadataSection
        label={subtitleLabel}
        keywords={loading ? null : (data?.subtitleKeywords ?? [])}
        rawText={data?.subtitle}
        trackedSet={trackedSet}
        onAdd={onAddKeyword}
        onRemove={onRemoveKeyword}
        onAddAll={onAddKeywords}
        translations={translateToggle ? translations : undefined}
        translating={translateToggle}
      />
      <MetadataSection
        label="Description Keywords"
        keywords={loading ? null : descKeywords}
        rawText={data?.description}
        trackedSet={trackedSet}
        onAdd={onAddKeyword}
        onAddAll={onAddKeywords}
        onLoadMore={hasMoreDesc ? handleLoadMore : undefined}
        loadingMore={loadingMore}
        loadMoreCount={Math.min(20, Math.max(0, descTotal - descKeywords.length))}
        translating={translateToggle}
        translations={translateToggle ? translations : undefined}
      />
    </div>
  );
}
