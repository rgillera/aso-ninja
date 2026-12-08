import { NextRequest, NextResponse, after } from "next/server";
import { unstable_cache } from "next/cache";
import { createClient, isImpersonating } from "@/libs/supabase/server";
import { trackServerEvent } from "@/libs/analytics/events";
import { fetchStoreData } from "@/libs/store/load-benchmark";
import { scoreAppsRelevancyBatch, type BatchApp } from "@/libs/keyword-relevancy";
import { inspectorPlanFor } from "@/features/aso/keywords/inspector/serverAccess";
import { canUseInspectorRelevancy, RELEVANCY_APPS_LIMIT } from "@/features/aso/keywords/inspector/limits";
import type { InspectorLocked } from "@/app/api/keywords/inspect/route";
import { applyAppRelevancy, withoutApp, type KeywordSignals } from "@/libs/keyword-signals";

export type InspectorRelevancy = {
  // Keyed by store id: App Store track id, or Google Play package name.
  // An app missing here has no score (listing or LLM reply left it out).
  scores: Record<string, number>;
  // The active app's score (yourId), wherever it ranks: from scores when
  // it's in the top 10, else scored on its own. Missing = no score.
  yours?: number;
  // Beatable spots recounted with these scores ("off-target" included), so
  // Keyword Research's row matches the Inspector's card. Your own app left out.
  signals?: KeywordSignals;
};

// One LLM call and one embedding call per keyword, storefront and result
// set, kept for 7 days and shared by every workspace (nothing user-specific
// is in the key). A score only moves when the keyword or a listing does, and
// a changed top 10 is a new key, so it's scored fresh anyway. Listings come
// from the same 6h per-app cache the estimates step fills for these rows, so
// a warm lookup costs no store requests. ids are the results in rank order
// (their names are the market context, as for a tracked keyword). Throws (so
// nothing is cached) when the LLM gave no usable reply.
const cachedBatchScores = unstable_cache(
  async (term: string, store: "ios" | "android", country: string, ids: string[]) => {
    const listings = await Promise.all(ids.map((id) =>
      fetchStoreData(store, store === "ios" ? id : "", store === "android" ? id : "", country)
    ));
    const apps: BatchApp[] = [];
    const topTitles: string[] = [];
    listings.forEach((data, i) => {
      if (!data?.name) return;
      topTitles.push(data.name);
      apps.push({ id: ids[i], name: data.name, subtitle: data.subtitle ?? "", description: data.description ?? "" });
    });
    const scores = await scoreAppsRelevancyBatch(term, apps, topTitles, country);
    if (!scores) throw new Error("relevancy batch failed");
    return scores;
  },
  // v2: storefront-aware prompt + whole-title match; drops week-old v1 scores.
  ["inspector-relevancy-v2"],
  { revalidate: 7 * 24 * 60 * 60 },
);

// The active app when it ranks below the top 10 (or not at all): scored on
// its own with the same rules, the top results' names as market context, so
// it never changes the shared top-10 batch key. Same 7-day cache, keyed by
// the app too.
const cachedSingleScore = unstable_cache(
  async (term: string, store: "ios" | "android", country: string, yourId: string, topIds: string[]) => {
    const fetch1 = (id: string) => fetchStoreData(store, store === "ios" ? id : "", store === "android" ? id : "", country);
    const [data, ...top] = await Promise.all([fetch1(yourId), ...topIds.map(fetch1)]);
    if (!data?.name) return null;
    const topTitles = top.map((d) => d?.name).filter((n): n is string => !!n);
    const scores = await scoreAppsRelevancyBatch(
      term,
      [{ id: yourId, name: data.name, subtitle: data.subtitle ?? "", description: data.description ?? "" }],
      topTitles,
      country,
    );
    if (!scores) throw new Error("relevancy failed");
    return scores[yourId] ?? null;
  },
  ["inspector-relevancy-yours-v1"],
  { revalidate: 7 * 24 * 60 * 60 },
);

// POST /api/keywords/inspect/relevancy
// body: { term, store, country, workspaceId, ids: string[], appId?, yourId? }
// Keyword Inspector's relevancy column: how well the keyword fits each of
// the top 10 results, loaded after the list renders. Pro and above (see
// canUseInspectorRelevancy). It doesn't draw from the plan's relevancy pool:
// it scores other people's apps, nothing gets tracked.
//
// appId: the active app. When it's in the results and tracks this term in
// this storefront, its row shows its stored Keyword Research relevancy, so
// the two screens agree. It's still scored in the shared batch (one more app
// in the same call), so the cache entry stays the same for everyone.
//
// yourId: the active app's store id, for the score beside "Your app ranks".
// Outside the top 10 it's the tracked relevancy when there is one, else
// scored on its own (cachedSingleScore).
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const { term: rawTerm, store: rawStore, country: rawCountry, workspaceId, ids: rawIds, appId, yourId: rawYourId } = body as {
    term?: string; store?: string; country?: string; workspaceId?: string; ids?: unknown[]; appId?: string; yourId?: unknown;
  };
  const term = (rawTerm ?? "").trim().toLowerCase();
  const store = rawStore === "android" ? "android" : "ios";
  const country = (rawCountry ?? "us").toLowerCase();
  if (!term || term.length > 100) return NextResponse.json({ error: "Invalid keyword." }, { status: 400 });
  if (!/^[a-z]{2}$/.test(country)) return NextResponse.json({ error: "Invalid country." }, { status: 400 });

  const validId = (id: unknown): id is string => typeof id === "string" && id.length > 0 && id.length <= 200
    && (store === "android" || /^\d+$/.test(id));
  const ids = [...new Set((Array.isArray(rawIds) ? rawIds : []).filter(validId))]
    .slice(0, RELEVANCY_APPS_LIMIT);
  const yourId = validId(rawYourId) ? rawYourId : undefined;
  if (!ids.length) return NextResponse.json({ scores: {} } satisfies InspectorRelevancy);

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const plan = await inspectorPlanFor(supabase, user.id, workspaceId ?? "");
  if (!plan || !canUseInspectorRelevancy(plan)) {
    return NextResponse.json({
      error: "Relevancy for top results is a Pro feature.",
      code: "plan_required",
    } satisfies InspectorLocked, { status: 403 });
  }

  const tracked: Record<string, number> = {};
  if (appId) {
    const { data: row } = await supabase
      .from("keyword_metrics")
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .select("relevancy, relevancy_scored, apps!inner(store, country, store_id), keywords!inner(term)" as any)
      .eq("app_id", appId)
      .eq("keywords.term", term)
      .maybeSingle();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = row as any;
    if (r?.relevancy_scored && r.relevancy !== null && r.apps.store === store
      && (r.apps.country ?? "us").toLowerCase() === country) {
      tracked[String(r.apps.store_id)] = r.relevancy;
    }
  }

  let batch: Record<string, number>;
  try {
    batch = await cachedBatchScores(term, store, country, ids);
  } catch {
    return NextResponse.json({ error: "Couldn't score relevancy right now." }, { status: 502 });
  }
  const scores: Record<string, number> = { ...batch };
  for (const [id, score] of Object.entries(tracked)) if (ids.includes(id)) scores[id] = score;

  let yours: number | undefined;
  if (yourId) {
    yours = scores[yourId] ?? tracked[yourId];
    if (yours === undefined && !ids.includes(yourId)) {
      // A failure here only loses this one score, not the column.
      yours = (await cachedSingleScore(term, store, country, yourId, ids.slice(0, 5)).catch(() => null)) ?? undefined;
    }
  }

  if (!(await isImpersonating())) {
    after(() => trackServerEvent(user.id, "Inspector Relevancy Loaded", { store, country, apps: Object.keys(scores).length }));
  }

  // Only the batch scores: they're about the keyword, while `tracked` is one
  // workspace's own stored score for its app.
  const signals = await applyAppRelevancy(supabase, { term, store, country, scores: batch }).catch(() => null);

  return NextResponse.json({
    scores,
    ...(yours !== undefined ? { yours } : {}),
    ...(signals ? { signals: withoutApp(signals, yourId) } : {}),
  } satisfies InspectorRelevancy);
}
