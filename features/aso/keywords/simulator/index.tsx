"use client";

import { useState, useEffect, useRef, useMemo } from "react";
import { MagnifyingGlassIcon, BeakerIcon, ExclamationTriangleIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { AppHeader } from "@/features/aso/AppHeader";
import { useActiveApp, useActiveAppResolving, ActiveAppLoading } from "@/features/dashboard/ActiveAppContext";
import { useWorkspaceId } from "@/features/dashboard/WorkspaceContext";
import { usePlanSlug } from "@/features/dashboard/PlanContext";
import { isPlanAtLeast } from "@/features/subscription/planTiers";
import { FeatureLocked } from "@/features/subscription/FeatureLocked";
import { PlanLimitMessage } from "@/features/subscription/PlanLimitMessage";
import { useDockedInspector, InspectorSplit } from "@/features/aso/keywords/inspector/InspectorSplit";
import { canUseInspector } from "@/features/aso/keywords/inspector/limits";
import type { Keyword, DownloadsConnection } from "@/features/aso/keywords/research/types";
import type { CompetitorApp } from "@/features/aso/keywords/research/ManageCompetitorsModal";
import { MetadataSection } from "@/features/aso/metadata/preview/MetadataFieldCard";
import { SimulatedCoverageTable } from "./SimulatedCoverageTable";
import { keywordCoverage, wastedKeywordFieldWords, descriptionDensity, COVERAGE_STRENGTH, KEYWORD_FIELD_LIMIT, DESCRIPTION_LIMIT } from "./coverage";
import { getKeywordFieldAction, saveKeywordFieldAction } from "./actions";
import type { SavedKeyword, SimulatorRow } from "./types";
import type { Coverage } from "./coverage";
import { CardHeader } from "@/features/dashboard/CardHeader";
import { downloadCsv } from "@/features/aso/keywords/csvExport";
import { KeywordListSelector } from "@/features/aso/keywords/research/KeywordListSelector";
import { useKeywordLists } from "@/features/aso/keywords/lists/useKeywordLists";
import type { KeywordList } from "@/features/aso/keywords/lists/types";
import { normalizeTerm } from "@/libs/keyword-term";

function NoAppSelected() {
  const resolving = useActiveAppResolving();
  if (resolving) return <ActiveAppLoading />;
  return (
    <div className="h-full flex items-center justify-center bg-[#0e0e10] light:bg-[#f7f7f8]">
      <div className="text-center">
        <MagnifyingGlassIcon className="size-10 text-gray-700 light:text-gray-300 mx-auto mb-4" />
        <p className="text-sm font-medium text-gray-400 light:text-gray-600">No apps yet</p>
        <p className="mt-1 text-sm text-gray-600 light:text-gray-400">Use the search bar above to find an app.</p>
      </div>
    </div>
  );
}

// /api/keywords/metrics, keyed by term. `true` marks a term the fast pass
// skipped.
type MetricsMap = Record<string, { volume: number; diff: number; chance: number; opportunity: number | null; results: number | null; relevancy: number | null; rank: number | null } | true>;

export default function KeywordSimulator() {
  const activeApp = useActiveApp();
  const workspaceId = useWorkspaceId();
  const planSlug = usePlanSlug();
  const isLocked = !isPlanAtLeast(planSlug, "pro_plus");

  const [storeSubtitle, setStoreSubtitle] = useState("");
  // The fields fetched on load (subtitle and description from the store, the
  // saved keyword field), shown as loading until they arrive. Both start true
  // so the first render, before the load effect runs, doesn't flash empty
  // fields; the title waits with them so all the fields fill in together.
  const [loadingStoreData, setLoadingStoreData] = useState(true);
  const [loadingKeywordField, setLoadingKeywordField] = useState(true);
  const [keywords, setKeywords] = useState<SavedKeyword[]>([]);
  const [loadingKeywords, setLoadingKeywords] = useState(true);
  const [downloadsConnection, setDownloadsConnection] = useState<DownloadsConnection | undefined>(undefined);
  const [competitors, setCompetitors] = useState<CompetitorApp[]>([]);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Keyword lists, shared with the other keyword pages. The open list narrows
  // the comparison table and its stronger/weaker summary.
  const keywordLists = useKeywordLists(activeApp, workspaceId, setSaveError, !isLocked);
  const activeList = keywordLists.activeList;

  // The same side pane as Keyword Research (see InspectorSplit), docked here
  // instead of linking to the Inspector page, since leaving would lose the
  // edited title and subtitle.
  const inspector = useDockedInspector(activeApp, !canUseInspector(planSlug));

  const [hypotheticalTitle, setHypotheticalTitle] = useState("");
  const [hypotheticalSubtitle, setHypotheticalSubtitle] = useState("");
  // iOS only. Apple never publishes the keyword field, so "current" is
  // whatever the user saved for this app (see saveKeywordFieldAction).
  const [savedKeywordField, setSavedKeywordField] = useState("");
  // Android only: the live full description (public, so fetched like the
  // short description) and the edited one, for keyword density.
  const [storeDescription, setStoreDescription] = useState("");
  const [hypotheticalDescription, setHypotheticalDescription] = useState("");
  const [hypotheticalKeywordField, setHypotheticalKeywordField] = useState("");
  const [keywordFieldSave, setKeywordFieldSave] = useState<{ status: "idle" | "saving" | "saved" } | { status: "error"; error: string }>({ status: "idle" });

  // Keyed on bundle_id rather than the internal id: a previewed-but-not-yet-
  // followed app never gets an `id` from ActiveAppContext, so gating on it
  // would skip loading entirely for apps that aren't tracked yet — Keyword
  // Simulator should still render for those, just with an empty keyword table
  // (same "No tracked keywords yet" state a followed app with none shows).
  const loadedAppKey = useRef<string | undefined>(undefined);
  useEffect(() => {
    const key = activeApp?.id ?? activeApp?.bundle_id;
    if (!key || isLocked || loadedAppKey.current === key) return;
    loadedAppKey.current = key;

    setHypotheticalTitle(activeApp?.name ?? "");
    setHypotheticalSubtitle("");
    setStoreSubtitle("");
    setLoadingStoreData(true);
    setLoadingKeywordField(activeApp?.store === "ios" && !!activeApp.id);
    setSavedKeywordField("");
    setHypotheticalKeywordField("");
    setStoreDescription("");
    setHypotheticalDescription("");
    setKeywordFieldSave({ status: "idle" });
    setKeywords([]);
    setLoadingKeywords(true);
    setDownloadsConnection(undefined);
    setCompetitors([]);
    setSaveError(null);
    inspector.closeInspector();

    const storeDataParams = new URLSearchParams({
      store: activeApp?.store ?? "ios",
      storeId: activeApp?.store_id ?? "",
      bundleId: activeApp?.bundle_id ?? "",
      country: activeApp?.country ?? "us",
    });
    // Responses for an app the user already left are dropped. If any was
    // still in flight, the next run for this app loads again.
    let cancelled = false, pending = 0;
    const track = <T,>(p: Promise<T>) => { pending++; return p.finally(() => { pending--; }); };
    track(fetch(`/api/apps/store-data?${storeDataParams}`)
      .then((r) => r.json())
      .then((data: { subtitle: string; description: string }) => {
        if (cancelled) return;
        setStoreSubtitle(data.subtitle ?? "");
        setHypotheticalSubtitle(data.subtitle ?? "");
        setStoreDescription(data.description ?? "");
        setHypotheticalDescription(data.description ?? "");
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoadingStoreData(false); }));

    if (activeApp?.store === "ios" && activeApp.id) {
      track(getKeywordFieldAction(activeApp.id)
        .then((value) => {
          if (cancelled) return;
          setSavedKeywordField(value);
          setHypotheticalKeywordField(value);
        })
        .catch(() => {})
        .finally(() => { if (!cancelled) setLoadingKeywordField(false); }));
    }

    const kwParams = activeApp?.id
      ? new URLSearchParams({ appId: activeApp.id })
      : new URLSearchParams({
          workspaceId: workspaceId ?? "",
          bundleId: activeApp?.bundle_id ?? "",
          store: activeApp?.store ?? "ios",
          country: activeApp?.country ?? "us",
        });
    track(fetch(`/api/keywords/list?${kwParams}`)
      .then((r) => r.json())
      .then((data: { keywords: SavedKeyword[]; downloadsConnection?: DownloadsConnection }) => {
        if (cancelled) return;
        setKeywords(data.keywords ?? []);
        setDownloadsConnection(data.downloadsConnection);
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoadingKeywords(false); }));

    // For the pane: the Inspector's "Add as competitor" and the Performance
    // tab's visibility chart.
    track(fetch(`/api/competitors?${kwParams}`)
      .then((r) => r.json())
      .then((data: { competitors: CompetitorApp[] }) => { if (!cancelled) setCompetitors(data.competitors ?? []); })
      .catch(() => { if (!cancelled) setCompetitors([]); }));

    return () => { cancelled = true; if (pending > 0) loadedAppKey.current = undefined; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeApp?.id, activeApp?.bundle_id, isLocked]);

  // The pane reads Keyword Research's row shape (Performance tab, chance).
  const paneKeywords: Keyword[] = useMemo(() => keywords.map((k) => ({
    keyword: k.term,
    volume: k.volume,
    diff: k.diff,
    chance: k.chance,
    opportunity: k.opportunity,
    relevancy: k.relevancy,
    rank: k.rank,
    results: k.results,
    starred: false,
    frozen: k.frozen,
    estimatedDownloads: k.estimatedDownloads,
  })), [keywords]);
  const trackedTerms = useMemo(() => new Set(keywords.map((k) => k.term.toLowerCase())), [keywords]);

  // Track from the pane (Inspector or Long Tail), in the same steps as
  // Keyword Research: reserve the keywords first, so a plan-limit rejection
  // shows before anything is computed; then fast metrics (no AI relevancy),
  // which put the rows in the table within seconds; then full metrics, saved
  // with the keywords, which fill in relevancy. The full pass can take tens
  // of seconds, which is why the rows don't wait for it.
  async function handleTrack(terms: string[]) {
    const fresh = terms.filter((t) => !trackedTerms.has(t.toLowerCase()));
    if (!fresh.length || !workspaceId || !activeApp) return;
    const store = activeApp.store ?? "ios";
    const country = activeApp.country ?? "us";
    const saveBody = {
      terms: fresh,
      workspaceId,
      appId: activeApp.id,
      bundleId: activeApp.bundle_id,
      storeId: activeApp.store_id,
      appName: activeApp.name,
      iconUrl: activeApp.icon_url ?? undefined,
      store,
      country,
    };
    async function save(metrics?: MetricsMap) {
      const res = await fetch("/api/keywords/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(metrics ? { ...saveBody, metrics } : saveBody),
      }).catch(() => null);
      if (res && !res.ok) {
        const body: { error?: string } = await res.json().catch(() => ({}));
        setSaveError(body.error ?? "Couldn't save this keyword.");
        return false;
      }
      return !!res;
    }
    function fetchMetrics(fast: boolean): Promise<MetricsMap | null> {
      const params = new URLSearchParams({
        // Encoded one by one so a term containing a comma isn't split in two.
        terms: fresh.map(encodeURIComponent).join(","),
        store,
        country,
        appName: activeApp?.name ?? "",
        storeId: activeApp?.store_id ?? "",
        ...(activeApp?.id ? { appId: activeApp.id } : {}),
        workspaceId: workspaceId ?? "",
        ...(fast ? { fast: "1" } : {}),
      });
      return fetch(`/api/keywords/metrics?${params}`).then((r) => r.json()).catch(() => null);
    }
    function applyMetrics(data: MetricsMap | null) {
      setKeywords((prev) => prev.map((k) => {
        const m = fresh.includes(k.term) ? data?.[k.term] : undefined;
        return m && m !== true ? { ...k, ...m, hasCachedMetrics: true } : k;
      }));
    }

    setSaveError(null);
    if (!(await save())) return;
    // Tracked from the pane while a list is open: it goes into the list too.
    if (activeList) keywordLists.addTerms(activeList.id, fresh);

    const fastData = await fetchMetrics(true);
    setKeywords((prev) => [
      ...fresh.map((term): SavedKeyword => ({
        term,
        volume: 0, diff: 0, chance: 0,
        opportunity: null, relevancy: null, rank: null, results: null,
        hasCachedMetrics: false,
        estimatedDownloads: null,
        frozen: false,
        signals: null,
      })),
      ...prev,
    ]);
    applyMetrics(fastData);

    const fullData = await fetchMetrics(false);
    if (!fullData) return;
    applyMetrics(fullData);
    await save(fullData);
  }

  const originalTitle = activeApp?.name ?? "";
  const isIos = activeApp?.store === "ios";
  const isAndroid = activeApp?.store === "android";
  const currentKeywordField = isIos ? savedKeywordField : "";
  const simulatedKeywordField = isIos ? hypotheticalKeywordField : "";
  const hasChanges = hypotheticalTitle !== originalTitle || hypotheticalSubtitle !== storeSubtitle || simulatedKeywordField !== currentKeywordField
    || (isAndroid && hypotheticalDescription !== storeDescription);

  function handleClearAll() {
    setHypotheticalTitle(originalTitle);
    setHypotheticalSubtitle(storeSubtitle);
    setHypotheticalKeywordField(savedKeywordField);
    setHypotheticalDescription(storeDescription);
  }

  async function handleSaveKeywordField() {
    if (!activeApp?.id) return;
    const value = hypotheticalKeywordField.trim();
    setKeywordFieldSave({ status: "saving" });
    const res = await saveKeywordFieldAction(activeApp.id, value).catch(() => ({ error: "Couldn't save the keyword field." }));
    if (res.error) {
      setKeywordFieldSave({ status: "error", error: res.error });
      return;
    }
    setSavedKeywordField(value);
    setHypotheticalKeywordField(value);
    setKeywordFieldSave({ status: "saved" });
  }

  const spacedCommas = isIos && /,\s/.test(hypotheticalKeywordField);
  const keywordFieldDirty = hypotheticalKeywordField.trim() !== savedKeywordField;
  const canSaveKeywordField = !loadingKeywordField && !!activeApp?.id && keywordFieldDirty && hypotheticalKeywordField.length <= KEYWORD_FIELD_LIMIT;
  // The one line beside Save: whatever the user most needs to know about
  // where the keyword field stands.
  const keywordFieldStatus: { text: string; color: string } | null =
    loadingKeywordField ? null
    : keywordFieldSave.status === "error" ? { text: keywordFieldSave.error, color: "text-red-400 light:text-red-600" }
    : !activeApp?.id ? { text: "Follow this app to save its keyword field.", color: "text-gray-500" }
    : keywordFieldSave.status === "saved" && !keywordFieldDirty ? { text: "Saved as your live keyword field.", color: "text-green-400 light:text-green-600" }
    : !savedKeywordField ? { text: "Apple keeps this private. Paste yours and save it so Now counts it.", color: "text-gray-500" }
    : keywordFieldDirty ? { text: "Unsaved changes.", color: "text-gray-500" }
    : null;

  const wastedWords = useMemo(
    () => (isIos ? wastedKeywordFieldWords(hypotheticalKeywordField, hypotheticalTitle, hypotheticalSubtitle) : []),
    [isIos, hypotheticalKeywordField, hypotheticalTitle, hypotheticalSubtitle],
  );

  // Pure text matching against the current vs. edited fields, so it updates
  // live as the user types: no store search, no AI, no scoring pool.
  const rows: SimulatorRow[] = useMemo(() => keywords.map((k) => ({
    term: k.term,
    volume: k.volume,
    rank: k.rank,
    relevancy: k.relevancy,
    currentCoverage: keywordCoverage(k.term, originalTitle, storeSubtitle, currentKeywordField),
    simulatedCoverage: keywordCoverage(k.term, hypotheticalTitle, hypotheticalSubtitle, simulatedKeywordField),
    currentDensity: isAndroid ? descriptionDensity(k.term, storeDescription) : null,
    simulatedDensity: isAndroid ? descriptionDensity(k.term, hypotheticalDescription) : null,
  })), [keywords, originalTitle, storeSubtitle, hypotheticalTitle, hypotheticalSubtitle, currentKeywordField, simulatedKeywordField, isAndroid, storeDescription, hypotheticalDescription]);

  const listTerms = activeList ? new Set(activeList.terms) : null;
  const shownRows = listTerms ? rows.filter((r) => listTerms.has(normalizeTerm(r.term))) : rows;
  const trackedNormalized = new Set(keywords.map((k) => normalizeTerm(k.term)));
  const countInList = (list: KeywordList) => list.terms.filter((t) => trackedNormalized.has(t)).length;

  const summary = useMemo(() => {
    let stronger = 0, weaker = 0;
    for (const r of shownRows) {
      const delta = COVERAGE_STRENGTH[r.simulatedCoverage] - COVERAGE_STRENGTH[r.currentCoverage];
      if (delta > 0) stronger++;
      else if (delta < 0) weaker++;
    }
    return { stronger, weaker };
  }, [shownRows]);

  if (isLocked) {
    return (
      <div className="h-full flex flex-col overflow-hidden bg-[#0e0e10] light:bg-[#f7f7f8]">
        <AppHeader app={activeApp ?? null} title="Keyword Simulator" />
        <FeatureLocked
          minPlan="pro_plus"
          icon={BeakerIcon}
          title="Keyword Simulator is a Pro+ feature"
          description="Upgrade to Pro+ or above to preview which of your tracked keywords a title or subtitle change would add to or drop from your listing, before you publish it."
          benefits={[
            "Try a new title & subtitle against your already-tracked keywords",
            "See which keywords you'd gain or lose, next to their volume, rank and relevancy",
          ]}
        />
      </div>
    );
  }

  if (!activeApp) {
    return <NoAppSelected />;
  }

  const subtitleLabel = activeApp.store === "android" ? "Short Description" : "Subtitle";

  // The list selector's export: the rows shown, now vs. simulated.
  function handleExportView() {
    const label = (c: Coverage) => ({
      title: "Title", split: `Title + ${subtitleLabel}`, subtitle: subtitleLabel,
      keywordField: "Keyword field", partial: "Partial", none: "Missing",
    }[c]);
    const slug = activeList ? activeList.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") : "";
    downloadCsv(`keyword-simulator${slug ? `-${slug}` : ""}-${Date.now()}.csv`,
      ["Keyword", "Volume", "Rank", "Relevancy", "Now", "Simulated"],
      shownRows.map((r) => [r.term, r.volume, r.rank ?? "", r.relevancy ?? "", label(r.currentCoverage), label(r.simulatedCoverage)])
    );
  }
  const limits = activeApp.store === "android"
    ? { title: 30, subtitle: 80 }
    : { title: 30, subtitle: 30 };

  return (
    <div className="h-full flex flex-col overflow-hidden bg-[#0e0e10] light:bg-[#f7f7f8]">
      <AppHeader app={activeApp} title="Keyword Simulator" />

      <InspectorSplit
        inspector={inspector}
        trackedTerms={trackedTerms}
        onTrack={handleTrack}
        app={activeApp}
        keywords={paneKeywords}
        downloadsConnection={downloadsConnection}
        competitors={competitors}
        onCompetitorAdded={(competitor) => setCompetitors((prev) => prev.some((c) => c.storeId === competitor.storeId) ? prev : [...prev, competitor])}
        tourStep={null}
        onAdvanceTour={() => {}}
      >
        <div className="flex flex-1 min-w-0 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
          {/* Left: hypothetical title/subtitle. Hidden while the pane is docked
              beside the table on screens that can't fit all three; the edits
              are kept, and closing the pane brings it back. */}
          <div className={`flex flex-col lg:w-[380px] lg:shrink-0 lg:overflow-y-auto lg:border-r lg:border-white/[0.07] light:border-black/[0.08] ${inspector.open ? "xl:hidden" : ""}`}>
            <div className="shrink-0 flex items-center justify-between px-6 py-3.5 border-b border-white/[0.07] light:border-black/[0.08] bg-[#0e0e10] light:bg-[#f7f7f8]">
              <p className="text-sm font-medium text-white light:text-gray-900">Try new metadata</p>
              <button onClick={handleClearAll} className="text-xs text-gray-500 hover:text-gray-300 light:hover:text-gray-700 transition-colors">Clear all</button>
            </div>
            <div className="flex-1 p-6 space-y-4 bg-[#0e0e10] light:bg-[#f7f7f8]">
              <MetadataSection
                title="App Name"
                value={hypotheticalTitle}
                limit={limits.title}
                placeholder="Enter app name…"
                originalValue={originalTitle}
              loading={loadingStoreData}
                onChange={setHypotheticalTitle}
              />
              <MetadataSection
                title={activeApp.store === "android" ? subtitleLabel : "App Subtitle"}
                value={hypotheticalSubtitle}
                limit={limits.subtitle}
                placeholder={activeApp.store === "android" ? "Enter short description…" : "Enter subtitle…"}
                rows={activeApp.store === "android" ? 3 : 2}
                originalValue={storeSubtitle}
                loading={loadingStoreData}
                onChange={setHypotheticalSubtitle}
              />
              {isAndroid && (
                <MetadataSection
                  title="Full Description"
                  value={hypotheticalDescription}
                  limit={DESCRIPTION_LIMIT}
                  placeholder="Enter full description…"
                  rows={10}
                  originalValue={storeDescription}
                  loading={loadingStoreData}
                  onChange={setHypotheticalDescription}
                />
              )}
              {isIos && (
                <div className="space-y-2">
                  <MetadataSection
                    title="Keyword Field"
                    value={hypotheticalKeywordField}
                    limit={KEYWORD_FIELD_LIMIT}
                    placeholder="keywords,separated,by,commas"
                    rows={3}
                    originalValue={savedKeywordField}
                    loading={loadingKeywordField}
                    onChange={(value) => {
                      setHypotheticalKeywordField(value);
                      if (keywordFieldSave.status !== "saving") setKeywordFieldSave({ status: "idle" });
                    }}
                  />
                  {(wastedWords.length > 0 || spacedCommas) && (
                    <div className="space-y-2 rounded-xl bg-amber-500/[0.06] px-3 py-2.5 text-xs text-amber-400 light:text-amber-700 ring-1 ring-amber-500/15">
                      {wastedWords.length > 0 && (
                        <div className="space-y-1.5">
                          <p>Already in your title or subtitle. Apple counts each word once, so these can go:</p>
                          <div className="flex flex-wrap gap-1">
                            {wastedWords.map((w) => (
                              <span key={w} className="rounded-md bg-amber-500/10 px-1.5 py-0.5 font-medium">{w}</span>
                            ))}
                          </div>
                        </div>
                      )}
                      {spacedCommas && <p>Remove the spaces after commas. They use up characters.</p>}
                    </div>
                  )}
                  {(keywordFieldStatus || canSaveKeywordField) && (
                  <div className="flex items-center justify-between gap-3 px-1">
                    <p className={`text-xs ${keywordFieldStatus?.color ?? ""}`}>{keywordFieldStatus?.text}</p>
                    {canSaveKeywordField && (
                      <button
                        onClick={handleSaveKeywordField}
                        disabled={keywordFieldSave.status === "saving"}
                        title="Save this as your app's live keyword field, so Now counts it"
                        className="shrink-0 rounded-lg px-2.5 py-1 text-xs font-medium bg-indigo-500/15 light:bg-indigo-50 text-indigo-300 light:text-indigo-700 hover:bg-indigo-500/25 light:hover:bg-indigo-100 disabled:opacity-50 transition-colors"
                      >
                        {keywordFieldSave.status === "saving" ? "Saving…" : "Save as live"}
                      </button>
                    )}
                  </div>
                  )}
                </div>
              )}
              <p className="text-xs text-gray-600 light:text-gray-400">
                {isIos
                  ? <>The table updates as you type. The title counts most, then the {subtitleLabel.toLowerCase()}, then the keyword field. Nothing is published.</>
                  : <>Edit the title or {subtitleLabel.toLowerCase()} to see which tracked keywords you&rsquo;d gain or lose, and the full description to see how often each one is mentioned. The title counts most. Nothing here is saved or published.</>}
              </p>
            </div>
          </div>

          {/* Right: comparison table */}
          <div className="flex flex-col flex-1 min-w-0 lg:overflow-y-auto">
            {saveError && (
              <div className="flex items-center gap-2 px-4 py-2.5 bg-red-500/10 border-b border-red-500/20 text-red-400 light:text-red-600 text-xs">
                <ExclamationTriangleIcon className="size-4 shrink-0" />
                <span className="flex-1"><PlanLimitMessage message={saveError} /></span>
                <button onClick={() => setSaveError(null)} className="shrink-0 hover:text-red-300">
                  <XMarkIcon className="size-4" />
                </button>
              </div>
            )}
            {hasChanges && (summary.stronger > 0 || summary.weaker > 0) && (
              <div className="flex items-center gap-4 px-6 pt-6 text-sm">
                {summary.stronger > 0 && <span className="text-green-400 light:text-green-600">{summary.stronger} keyword{summary.stronger !== 1 ? "s" : ""} stronger</span>}
                {summary.weaker > 0 && <span className="text-red-400 light:text-red-600">{summary.weaker} keyword{summary.weaker !== 1 ? "s" : ""} weaker</span>}
              </div>
            )}
            <div className="p-6">
              <div className="rounded-2xl bg-[#141417] light:bg-white overflow-hidden ring-1 ring-white/[0.06] light:ring-gray-950/[0.07] light:shadow-sm">
                {!loadingKeywords && keywords.length > 0 && (
                  <CardHeader title="Tracked keywords">
                    <KeywordListSelector
                      lists={keywordLists}
                      totalCount={keywords.length}
                      countFor={countInList}
                      onExport={handleExportView}
                      copyTerms={() => shownRows.map((r) => r.term)}
                      exportLocked={!isPlanAtLeast(planSlug, "basic")}
                    />
                  </CardHeader>
                )}
                {loadingKeywords
                  ? <p className="px-5 py-8 text-center text-sm text-gray-600 light:text-gray-400">Loading tracked keywords…</p>
                  : activeList && shownRows.length === 0 && rows.length > 0
                  ? <p className="px-5 py-8 text-center text-sm text-gray-600 light:text-gray-400">This list is empty. Add keywords to it in Keyword Research, or open All keywords.</p>
                  : <SimulatedCoverageTable rows={shownRows} subtitleLabel={subtitleLabel} hasKeywordField={isIos} hasDescription={isAndroid} onInspect={inspector.selectKeyword} inspectedKeyword={inspector.inspectedKeyword} />}
              </div>
            </div>
          </div>
        </div>
      </InspectorSplit>
    </div>
  );
}
