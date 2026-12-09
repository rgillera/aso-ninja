"use client";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { PlusIcon, MagnifyingGlassIcon, UsersIcon, LockClosedIcon } from "@heroicons/react/24/outline";
import type { ActiveApp } from "@/features/dashboard/ActiveAppContext";
import type { Keyword } from "./types";
import type { CompetitorKeywordsResult, CompetitorKeyword, GapBucket } from "@/app/api/keywords/competitor-keywords/route";
import type { CompetitorApp } from "./ManageCompetitorsModal";
import { ManageCompetitorsModal } from "./ManageCompetitorsModal";
import { KeywordPillSection } from "./KeywordPillSection";
import { CompetitorsStrip } from "@/features/aso/keywords/performance/CompetitorsStrip";
import { usePlanSlug } from "@/features/dashboard/PlanContext";
import { useWorkspaceId } from "@/features/dashboard/WorkspaceContext";
import type { CheckRanksResult, CheckRanksStatus } from "@/app/api/keywords/competitor-keywords/check-ranks/route";
import { isPlanAtLeast, PLAN_BADGE } from "@/features/subscription/planTiers";

type Props = {
  activeApp?: ActiveApp;
  trackedKeywords: Keyword[];
  competitors: CompetitorApp[];
  onCompetitorsChange?: (competitors: CompetitorApp[]) => void;
  onAddKeyword: (keyword: string) => void;
  onAddKeywords?: (keywords: string[]) => void;
  onRemoveKeyword?: (keyword: string) => void;
  translateToggle?: boolean;
  /** Whether the Competitors tab is showing. Nothing is fetched until it first is. */
  active: boolean;
};


// The keyword gap buckets (see the "Competitor & keyword gap research"
// playbook lesson), most actionable first: new keywords to add, ones to
// strengthen, the words competitors target that have no ranks yet, then the
// ones already held.
// Dot classes are spelled out in full so Tailwind picks them up.
const SECTIONS: { key: GapBucket; label: string; hint: string; dot: string }[] = [
  {
    key: "gap",
    label: "Their keywords, not yours",
    hint: "Competitors rank and you don't. Track the relevant ones and add them to your next metadata update.",
    dot: "bg-violet-400 light:bg-violet-500",
  },
  {
    key: "losing",
    label: "Shared but losing",
    hint: "A competitor outranks you, or you're outside the top 10. Move the word into your title or subtitle.",
    dot: "bg-amber-400 light:bg-amber-500",
  },
  {
    key: "unchecked",
    label: "Competitors target these",
    hint: "The words competitors lead with in their titles and subtitles, or share in their descriptions, strongest first. Nobody has a rank for them yet: track the relevant ones to see where everyone ranks, then refresh.",
    dot: "bg-gray-500 light:bg-gray-400",
  },
  {
    key: "winning",
    label: "Shared and winning",
    hint: "You rank top 10 and lead your competitors. Protect these: keep them in your metadata.",
    dot: "bg-emerald-400 light:bg-emerald-500",
  },
  {
    key: "yours",
    label: "Yours alone",
    hint: "Only you rank. Often a niche you own; check that they bring real volume.",
    dot: "bg-sky-400 light:bg-sky-500",
  },
];

// While a rank check runs, how often to ask whether it's done, and for how
// long before leaving it to finish in the background.
const CHECK_POLL_MS = 8_000;
const CHECK_POLL_MAX = 60;

// Rank detail lives in the pill's hover text so the list stays scannable.
function tooltipFor(kw: CompetitorKeyword): string | undefined {
  if (kw.bucket === "unchecked") {
    return kw.competitors.length ? `Used by: ${kw.competitors.join(", ")}` : undefined;
  }
  const parts = [`You: ${kw.ourRank != null ? `#${kw.ourRank}` : "not ranked"}`];
  if (kw.competitorRanks.length) parts.push(kw.competitorRanks.map((c) => `${c.name} #${c.rank}`).join(", "));
  if (kw.volume != null) parts.push(`Volume ${kw.volume}`);
  return parts.join(" · ");
}

export function KeywordSuggestionCompetitors({
  activeApp, trackedKeywords, competitors, onCompetitorsChange, onAddKeyword, onAddKeywords, onRemoveKeyword, translateToggle, active,
}: Props) {
  const planSlug = usePlanSlug();
  const workspaceId = useWorkspaceId();
  // Bumped to load the gap again (after a rank check finishes) while the
  // current one stays on screen.
  const [reloadTick, setReloadTick] = useState(0);
  // The rank check this tab started or picked up: the words, and once done,
  // the gap it reloaded into (for the summary line). error: it couldn't start.
  const [check, setCheck] = useState<{ terms: string[]; posting?: boolean; done?: boolean; gaveUp?: boolean; error?: string } | null>(null);
  const [result, setResult] = useState<{ key: string; data: CompetitorKeywordsResult } | null>(null);
  const [translations, setTranslations] = useState<Record<string, string>>({});
  // Terms each section has on screen, so only those get translated.
  const [visibleTerms, setVisibleTerms] = useState<Partial<Record<GapBucket, string[]>>>({});
  const [showCompetitorModal, setShowCompetitorModal] = useState(false);

  // The most recently *started* request's key. A response is only kept if
  // its key still matches: the competitor list can change again (e.g.
  // optimistically adding one that then gets rolled back after a plan-limit
  // rejection) before a request resolves, and a slower stale response for the
  // old competitor set must not overwrite the corrected one.
  const latestKeyRef = useRef<string | null>(null);
  // Terms already sent for translation (done or in flight), so paging with
  // "Show more" never re-requests the same term.
  const requestedTranslations = useRef(new Set<string>());

  const key = activeApp?.store_id && competitors.length
    ? `${activeApp.store_id}-${activeApp.store}-${activeApp.country}-${competitors.map((c) => c.storeId).sort().join(",")}`
    : null;
  const requestKey = key && `${key}#${reloadTick}`;
  // Loading is derived: data shows only once a response for the current key
  // has landed, so nothing is reset inside the effect.
  const data = key && result?.key === key ? result.data : null;
  const loading = Boolean(key) && !data;

  // Fetch keywords whenever the competitor list or app changes, or once a
  // rank check finishes (reloadTick: the old gap stays up meanwhile).
  // The tab stays mounted while hidden, so wait until it's actually opened:
  // otherwise every Keyword Research load pays for this request.
  useEffect(() => {
    if (!active || !key || !requestKey || !activeApp?.store_id || latestKeyRef.current === requestKey) return;
    latestKeyRef.current = requestKey;

    const params = new URLSearchParams({
      storeId: activeApp.store_id,
      country: activeApp.country ?? "us",
      store: activeApp.store,
      competitorIds: competitors.map((c) => c.storeId).join(","),
    });
    fetch(`/api/keywords/competitor-keywords?${params}`)
      .then((r) => r.json())
      .then((d: CompetitorKeywordsResult) => {
        if (latestKeyRef.current === requestKey) setResult({ key, data: d });
      })
      .catch(() => {
        if (latestKeyRef.current === requestKey) setResult({ key, data: { appName: "", keywords: [], competitorApps: [], checking: [] } });
      });
  }, [active, key, requestKey, activeApp?.store_id, activeApp?.country, activeApp?.store, competitors]);

  // Words with a rank check in the queue: the server's list (so a reload
  // picks a running check back up), or the ones just queued from here.
  const checkingTerms = data?.checking.length ? data.checking : (check && !check.gaveUp && !check.error && !check.posting && !check.done ? check.terms : []);
  const checkingKey = checkingTerms.join("\n");
  const checkStore = activeApp?.store;
  const checkCountry = (activeApp?.country ?? "us").toLowerCase();

  // While a check runs, ask (cheaply) how many are still queued; once none
  // are, load the gap again so the checked words land in their sections.
  useEffect(() => {
    if (!checkingKey || !checkStore) return;
    let polls = 0;
    const params = new URLSearchParams({ store: checkStore, country: checkCountry });
    checkingKey.split("\n").forEach((t) => params.append("term", t));
    const id = setInterval(() => {
      polls += 1;
      fetch(`/api/keywords/competitor-keywords/check-ranks?${params}`)
        .then((r) => r.json() as Promise<CheckRanksStatus>)
        .then(({ pending }) => {
          if (pending === 0) {
            clearInterval(id);
            setCheck((c) => ({ terms: c?.terms.length ? c.terms : checkingKey.split("\n"), done: true }));
            setReloadTick((t) => t + 1);
          } else if (polls >= CHECK_POLL_MAX) {
            clearInterval(id);
            setCheck((c) => ({ terms: c?.terms ?? checkingKey.split("\n"), gaveUp: true }));
          }
        })
        .catch(() => {});
    }, CHECK_POLL_MS);
    return () => clearInterval(id);
  }, [checkingKey, checkStore, checkCountry]);

  async function startCheck() {
    if (!activeApp?.store_id || check?.posting) return;
    setCheck({ terms: [], posting: true });
    try {
      const res = await fetch("/api/keywords/competitor-keywords/check-ranks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId,
          storeId: activeApp.store_id,
          store: activeApp.store,
          country: activeApp.country ?? "us",
          competitorIds: competitors.map((c) => c.storeId),
        }),
      });
      const body = await res.json() as CheckRanksResult;
      if ("error" in body) setCheck({ terms: [], error: body.error });
      else if (!body.terms.length) setCheck({ terms: [], done: true });
      else setCheck({ terms: body.terms });
    } catch {
      setCheck({ terms: [], error: "Couldn't start the check. Try again." });
    }
  }

  const visibleTermsKey = SECTIONS.flatMap((sec) => visibleTerms[sec.key] ?? []).join("\n");

  // Translation is an LLM call, so only the pills on screen are translated;
  // more follow as a section is paged with "Show more".
  useEffect(() => {
    if (!translateToggle || !visibleTermsKey) return;
    const terms = visibleTermsKey.split("\n").filter((t) => !requestedTranslations.current.has(t));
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
  }, [translateToggle, visibleTermsKey]);

  const trackedSet = new Set(trackedKeywords.map((k) => k.keyword.toLowerCase()));

  if (!activeApp?.store_id) {
    return <p className="px-4 py-4 text-xs text-gray-600 light:text-gray-400 text-center">Select an app to see competitor keywords.</p>;
  }

  // Free can't add or see competitors, so the gap has nothing to compare.
  // Same lock screen as the AI Suggestions tab.
  if (planSlug === "free") {
    return (
      <div className="flex flex-col items-center justify-center py-10 px-4 text-center">
        <span className="flex items-center gap-1 rounded-full bg-violet-500/10 px-2 py-0.5 text-[10px] font-semibold text-violet-400 light:text-violet-700 mb-3">
          <LockClosedIcon className="size-2.5" />
          Pro
        </span>
        <p className="text-xs font-medium text-gray-400 light:text-gray-600">Competitor Gap is a Pro feature</p>
        <p className="mt-1 text-xs text-gray-600 light:text-gray-400 max-w-xs">Upgrade to Pro or above to see the keywords your competitors rank for that you&apos;re missing.</p>
      </div>
    );
  }

  if (!competitors.length) {
    const canManage = Boolean(activeApp && onCompetitorsChange);
    const multiCompetitor = isPlanAtLeast(planSlug, "pro");

    return (
      <div className="flex flex-col items-center px-6 py-8 text-center">
        <div className="mb-3 flex size-10 items-center justify-center rounded-xl bg-indigo-500/10">
          <UsersIcon className="size-5 text-indigo-400 light:text-indigo-600" />
        </div>
        <p className="text-sm font-semibold text-white light:text-gray-900">See the keywords your competitors rank for</p>
        <p className="mt-1 max-w-sm text-xs text-gray-500 light:text-gray-500">
          Add the apps you compete with in search. We compare their ranks with yours and show the keywords you&apos;re missing.
        </p>
        {canManage && (
          <button
            type="button"
            onClick={() => setShowCompetitorModal(true)}
            className="mt-4 flex items-center gap-1.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 px-4 py-2 text-xs font-semibold text-white transition-colors"
          >
            <PlusIcon className="size-3.5" />
            {multiCompetitor ? "Add competitors" : "Add a competitor"}
          </button>
        )}
        {/* Free and Basic allow a single competitor (plans.competitor_limit),
            too few for the 5 to 8 the gap matrix is built around. */}
        <p className="mt-3 text-[11px] text-gray-600 light:text-gray-400">
          {multiCompetitor ? (
            <>Works best with {isPlanAtLeast(planSlug, "pro_plus") ? "5 to 8" : "up to 5"} competitors.</>
          ) : (
            <>
              Your {PLAN_BADGE[planSlug].label} plan includes 1 competitor.{" "}
              <Link href="/dashboard/subscription" className="text-indigo-400 light:text-indigo-600 underline underline-offset-2 hover:no-underline">
                Upgrade
              </Link>{" "}
              to compare 5 to 8.
            </>
          )}
        </p>
        {showCompetitorModal && activeApp && onCompetitorsChange && (
          <ManageCompetitorsModal
            activeApp={activeApp}
            selected={competitors}
            onSave={onCompetitorsChange}
            onClose={() => setShowCompetitorModal(false)}
          />
        )}
      </div>
    );
  }

  const byBucket = (bucket: GapBucket) => data?.keywords.filter((k) => k.bucket === bucket) ?? [];
  const isLoading = loading || !data;
  // Once loaded, empty buckets are hidden so the list only shows what's there.
  const sections = isLoading ? SECTIONS : SECTIONS.filter((sec) => byBucket(sec.key).length > 0);

  // "Check ranks" for the words competitors target: searches the store for
  // the top ones so they move into the sections above.
  const isChecking = Boolean(check?.posting) || checkingTerms.length > 0;
  const checkButton = (
    <button
      onClick={startCheck}
      disabled={isChecking}
      title="Search the store for the top words here to see where you and your competitors rank"
      className="flex items-center gap-1 text-xs text-indigo-400 light:text-indigo-600 hover:text-indigo-300 light:hover:text-indigo-600 disabled:opacity-50 transition-colors"
    >
      {isChecking
        ? <span className="size-3 rounded-full border-2 border-indigo-400/30 border-t-indigo-400 animate-spin" />
        : <MagnifyingGlassIcon className="size-3" />}
      {isChecking ? "Checking ranks" : "Check ranks"}
    </button>
  );
  const checkNote = check?.error
    ? <span className="text-red-400 light:text-red-600">{check.error}</span>
    : checkingTerms.length
      ? `Checking where you and your competitors rank for ${checkingTerms.length} ${checkingTerms.length === 1 ? "word" : "words"}. This usually takes a minute or two.`
      : check?.gaveUp
        ? "Still in the queue. The results will be here next time you open this tab."
        : undefined;

  // Once a check finishes and the gap reloads: where the checked words went.
  let checkSummary: string | undefined;
  if (check?.done && !checkingTerms.length && data) {
    const ranked = new Set(data.keywords.filter((k) => k.bucket !== "unchecked").map((k) => k.term));
    const moved = check.terms.filter((t) => ranked.has(t)).length;
    checkSummary = !check.terms.length
      ? "Nothing new to check right now."
      : moved
        ? `Checked ${check.terms.length} words: ${moved} now have ranks and moved to the sections above. Words where neither you nor a competitor ranks were removed.`
        : `Checked ${check.terms.length} words: neither you nor your competitors rank for them, so they were removed.`;
  }

  return (
    <div className="px-4 py-3">
      {onCompetitorsChange && (
        <CompetitorsStrip
          activeApp={activeApp}
          competitors={competitors}
          onCompetitorsChange={onCompetitorsChange}
          className="mb-1"
          showColors={false}
        />
      )}

      {checkSummary && <p className="mt-2 text-[11px] text-gray-500">{checkSummary}</p>}

      {sections.length === 0 ? (
        <p className="py-3 text-xs text-gray-600 light:text-gray-400">
          Nothing here yet. Ranks are recorded for keywords you track, so track some competitor keywords to compare.
        </p>
      ) : (
        sections.map((sec) => (
          <KeywordPillSection
            key={sec.key}
            label={sec.label}
            hint={sec.hint}
            icon={<span className={`size-1.5 rounded-full shrink-0 ${sec.dot}`} />}
            keywords={isLoading ? null : byBucket(sec.key)}
            trackedSet={trackedSet}
            onAdd={onAddKeyword}
            onRemove={onRemoveKeyword}
            onAddAll={onAddKeywords}
            tooltipFor={tooltipFor}
            translations={translateToggle ? translations : undefined}
            translating={translateToggle}
            onVisibleChange={(terms) => setVisibleTerms((prev) => ({ ...prev, [sec.key]: terms }))}
            action={sec.key === "unchecked" && !isLoading ? checkButton : undefined}
            note={sec.key === "unchecked" ? checkNote : undefined}
          />
        ))
      )}
    </div>
  );
}
