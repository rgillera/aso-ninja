"use client";

import { useState } from "react";
import { ChevronDownIcon, ChevronUpIcon } from "@heroicons/react/24/outline";
import { SUGGESTION_TABS } from "./constants";
import { usePlanSlug } from "@/features/dashboard/PlanContext";
import { isPlanAtLeast } from "@/features/subscription/planTiers";
import { TranslateToggle } from "./ui";
import type { ActiveApp } from "@/features/dashboard/ActiveAppContext";
import type { Keyword } from "./types";
import { KeywordSuggestionMetadata } from "./KeywordSuggestionMetadata";
import { KeywordSuggestionAi } from "./KeywordSuggestionAi";
import { KeywordSuggestionCompetitors } from "./KeywordSuggestionCompetitors";
import { KeywordSuggestionCombinations } from "./KeywordSuggestionCombinations";
import type { CompetitorApp } from "./ManageCompetitorsModal";
import { CardHeader } from "@/features/dashboard/CardHeader";
import { usePersistedOpen } from "@/features/dashboard/usePersistedOpen";
import type { KeywordList } from "@/features/aso/keywords/lists/types";

type Props = {
  onAddKeyword: (keyword: string) => void;
  onAddKeywords?: (keywords: string[]) => void;
  onRemoveKeyword?: (keyword: string) => void;
  activeApp?: ActiveApp;
  trackedKeywords?: Keyword[];
  competitors: CompetitorApp[];
  onCompetitorsChange: (competitors: CompetitorApp[]) => void;
  translateToggle: boolean;
  translateLocked?: boolean;
  onTranslateToggle: () => void;
  /** The keyword list open in the table below; Competitor Gap filters to it. */
  activeList?: KeywordList | null;
};

export function KeywordSuggestionsPanel({
  onAddKeyword,
  onAddKeywords,
  onRemoveKeyword,
  activeApp,
  trackedKeywords = [],
  competitors,
  onCompetitorsChange,
  translateToggle,
  translateLocked = false,
  onTranslateToggle,
  activeList = null,
}: Props) {
  const planSlug = usePlanSlug();
  const aiLocked = !isPlanAtLeast(planSlug, "pro");
  // Free can't add or see competitors, so the gap has nothing to compare.
  const competitorGapLocked = planSlug === "free";
  const [open, toggleOpen] = usePersistedOpen("research:keyword-suggestions-open");
  const [activeTab, setActiveTab] = useState<string>(SUGGESTION_TABS[0].label);

  const tabProps = { activeApp, trackedKeywords, onAddKeyword, onAddKeywords, onRemoveKeyword };

  return (
    <div
      className="mx-6 mt-4 mb-4 rounded-xl bg-[#141417] light:bg-white overflow-hidden ring-1 ring-white/[0.06] light:ring-gray-950/[0.07] light:shadow-sm transition-all"
    >
      <CardHeader title="Keyword Suggestions" divider={open}>
        <button
          onClick={toggleOpen}
          className="p-1 rounded text-gray-500 hover:text-white light:hover:text-gray-900 transition-colors"
        >
          {open ? <ChevronUpIcon className="size-4" /> : <ChevronDownIcon className="size-4" />}
        </button>
      </CardHeader>

      {open && (
        <>
          {/* Tab bar */}
          <div className="flex overflow-x-auto border-b border-white/[0.07] light:border-black/[0.08] scrollbar-none">
            {SUGGESTION_TABS.map((tab) => (
              <button
                key={tab.label}
                onClick={() => setActiveTab(tab.label)}
                className={`whitespace-nowrap px-3.5 py-3 text-xs font-medium border-b-2 -mb-px transition-colors shrink-0 ${
                  activeTab === tab.label
                    ? "border-indigo-400 text-white light:text-gray-900"
                    : "border-transparent text-gray-500 hover:text-gray-300 light:hover:text-gray-700"
                }`}
              >
                {tab.ai || tab.label === "Competitor Gap" ? (
                  <span className="flex items-center gap-1.5">
                    {tab.ai && <span className="text-[10px]">✦</span>}
                    {tab.label}
                    {(tab.ai ? aiLocked : competitorGapLocked) && (
                      <span className="rounded-full bg-violet-500/10 px-1.5 py-px text-[10px] font-semibold text-violet-400 light:text-violet-700">
                        Pro
                      </span>
                    )}
                  </span>
                ) : tab.label}
              </button>
            ))}
            <div className="ml-auto flex items-center px-3.5 py-3 shrink-0">
              <TranslateToggle checked={translateToggle} onChange={onTranslateToggle} locked={translateLocked} />
            </div>
          </div>

          {/* Always-mounted tabs (preserve state across switches) */}
          <div className={activeTab === "Metadata" ? "" : "hidden"}>
            <KeywordSuggestionMetadata {...tabProps} translateToggle={translateToggle} />
          </div>
          <div className={activeTab === "Competitor Gap" ? "" : "hidden"}>
            <KeywordSuggestionCompetitors
              {...tabProps}
              competitors={competitors}
              onCompetitorsChange={onCompetitorsChange}
              translateToggle={translateToggle}
              active={open && activeTab === "Competitor Gap"}
              activeList={activeList}
            />
          </div>
          <div className={activeTab === "AI Suggestions" ? "" : "hidden"}>
            <KeywordSuggestionAi {...tabProps} translateToggle={translateToggle} />
          </div>
          <div className={activeTab === "Combinations" ? "" : "hidden"}>
            <KeywordSuggestionCombinations {...tabProps} />
          </div>
        </>
      )}
    </div>
  );
}
