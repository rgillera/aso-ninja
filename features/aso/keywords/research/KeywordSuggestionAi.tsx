"use client";

import { useState, useEffect } from "react";
import { LockClosedIcon } from "@heroicons/react/24/outline";
import type { ActiveApp } from "@/features/dashboard/ActiveAppContext";
import { useWorkspaceId } from "@/features/dashboard/WorkspaceContext";
import { usePlanSlug } from "@/features/dashboard/PlanContext";
import { isPlanAtLeast } from "@/features/subscription/planTiers";
import type { Keyword } from "./types";
import { KeywordPillSection } from "./KeywordPillSection";
import type { AISuggestionsResult } from "@/app/api/keywords/ai-suggestions/route";

type Props = {
  activeApp?: ActiveApp;
  trackedKeywords: Keyword[];
  onAddKeyword: (keyword: string) => void;
  onAddKeywords?: (keywords: string[]) => void;
  onRemoveKeyword?: (keyword: string) => void;
  translateToggle?: boolean;
};

export function KeywordSuggestionAi({ activeApp, trackedKeywords, onAddKeyword, onAddKeywords, onRemoveKeyword, translateToggle }: Props) {
  const workspaceId = useWorkspaceId();
  const planSlug = usePlanSlug();
  const locked = !isPlanAtLeast(planSlug, "pro");
  const [data, setData] = useState<AISuggestionsResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [fetched, setFetched] = useState<string | null>(null);
  const [translations, setTranslations] = useState<Record<string, string>>({});
  const [translating, setTranslating] = useState(false);

  useEffect(() => {
    const key = `${activeApp?.store_id}-${activeApp?.country}`;
    if (!activeApp?.name || locked || fetched === key) return;
    setFetched(key);
    setLoading(true);
    setData(null);

    fetch(`/api/keywords/ai-suggestions?${new URLSearchParams({ appName: activeApp.name, country: activeApp.country ?? "us", store: activeApp.store ?? "ios", workspaceId })}`)
      .then((r) => r.json())
      .then((d: AISuggestionsResult) => { setData(d); setLoading(false); })
      .catch(() => { setData({ discovery: [], generic: [], branded: [], relevancy: [] }); setLoading(false); });
  }, [activeApp?.name, activeApp?.country, activeApp?.store, activeApp?.store_id, workspaceId, locked, fetched]);

  useEffect(() => {
    if (!translateToggle) return;
    const allTerms = [
      ...(data?.discovery ?? []),
      ...(data?.generic ?? []),
      ...(data?.branded ?? []),
      ...(data?.relevancy ?? []),
    ].map((k) => k.term);
    const terms = [...new Set(allTerms)].filter((t) => !(t in translations));
    if (!terms.length) return;
    setTranslating(true);
    fetch("/api/keywords/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ terms }),
    })
      .then((r) => r.json())
      .then(({ translations: fresh }: { translations: Record<string, string> }) => {
        setTranslations((prev) => ({ ...prev, ...fresh }));
      })
      .catch(() => {})
      .finally(() => setTranslating(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [translateToggle, data]);

  const trackedSet = new Set(trackedKeywords.map((k) => k.keyword.toLowerCase()));

  if (locked) {
    return (
      <div className="flex flex-col items-center justify-center py-10 px-4 text-center">
        <span className="flex items-center gap-1 rounded-full bg-violet-500/10 px-2 py-0.5 text-[10px] font-semibold text-violet-400 light:text-violet-700 mb-3">
          <LockClosedIcon className="size-2.5" />
          Pro
        </span>
        <p className="text-xs font-medium text-gray-400 light:text-gray-600">AI Suggestions is a Pro feature</p>
        <p className="mt-1 text-xs text-gray-600 light:text-gray-400 max-w-xs">Upgrade to Pro or above to generate AI-powered keyword ideas for this app.</p>
      </div>
    );
  }

  if (!activeApp?.name) {
    return <p className="px-4 py-4 text-xs text-gray-600 light:text-gray-400 text-center">Select an app to generate AI keyword suggestions.</p>;
  }

  return (
    <div className="px-4">
      <KeywordPillSection
        label="Discovery Keywords"
        keywords={loading ? null : (data?.discovery ?? null)}
        trackedSet={trackedSet}
        onAdd={onAddKeyword}
        onRemove={onRemoveKeyword}
        onAddAll={onAddKeywords}
        translations={translateToggle ? translations : undefined}
        translating={translateToggle && translating}
      />
      <KeywordPillSection
        label="High-Volume Generic Keywords"
        keywords={loading ? null : (data?.generic ?? null)}
        trackedSet={trackedSet}
        onAdd={onAddKeyword}
        onRemove={onRemoveKeyword}
        onAddAll={onAddKeywords}
        translations={translateToggle ? translations : undefined}
        translating={translateToggle && translating}
      />
      <KeywordPillSection
        label="Branded Keywords"
        keywords={loading ? null : (data?.branded ?? null)}
        trackedSet={trackedSet}
        onAdd={onAddKeyword}
        onRemove={onRemoveKeyword}
        onAddAll={onAddKeywords}
        translations={translateToggle ? translations : undefined}
        translating={translateToggle && translating}
      />
      <KeywordPillSection
        label="High-Relevancy Keywords"
        keywords={loading ? null : (data?.relevancy ?? null)}
        trackedSet={trackedSet}
        onAdd={onAddKeyword}
        onRemove={onRemoveKeyword}
        onAddAll={onAddKeywords}
        translations={translateToggle ? translations : undefined}
        translating={translateToggle && translating}
      />
    </div>
  );
}
