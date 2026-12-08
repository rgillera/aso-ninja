import type { SupabaseClient } from "@supabase/supabase-js";
import type { RawIosApp } from "@/libs/store/ios-search";
import { appleFetch } from "@/libs/store/apple-search";
import { playLang } from "@/libs/store/play-language";

// Beatable spots, stored per (term, store, country) in keyword_signals (see
// supabase/migrations/20261208000001_keyword_signals.sql), refreshed on every
// check by writeKeywordSignals. No Next.js imports: libs/jobs/refresh-keyword.ts
// calls this and is bundled for the plain-Node store worker.

// ── Beatable spots ───────────────────────────────────────────────────────
// A top-10 app this thin is one an ordinary app can realistically displace,
// even when Difficulty (top-5 average ratings) looks high. Shared with the
// Inspector's "Beatable spots" card (findWeakSpots), which adds relevancy on
// top, so the table and the Inspector agree on what counts.
export const BEATABLE_RANGE = 10;
export const WEAK_RATING_COUNT = 5_000;
export const WEAK_STARS = 3.5;
export const STALE_UPDATE_DAYS = 365;

const DAY_MS = 24 * 60 * 60 * 1000;
// New entrants: today's top 10 vs the newest rank check at least this old.
const NEW_ENTRANT_DAYS = 28;

// null = unknown for this result (Google Play's plain search has no rating
// count or update date; only the top 5 get a detail lookup), so that rule is
// skipped rather than read as 0.
export type SignalApp = {
  position: number;
  id: string;
  name: string;
  icon: string;
  ratingCount: number | null;
  stars: number | null;
  updatedAt: number | null; // ms epoch of the current version's release
};

export type BeatableApp = { position: number; id: string; name: string; icon: string; reasons: string[] };

export function formatRatingCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1_000)}K`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(n);
}

export function beatableReasons(
  app: { ratingCount: number | null; stars: number | null; updatedAt: number | null },
  now = Date.now(),
): string[] {
  const reasons: string[] = [];
  if (app.ratingCount !== null && app.ratingCount < WEAK_RATING_COUNT) {
    reasons.push(app.ratingCount === 0 ? "no ratings yet" : `only ${formatRatingCount(app.ratingCount)} ratings`);
  }
  if (app.stars !== null && app.stars > 0 && app.stars < WEAK_STARS) reasons.push(`rated ${app.stars.toFixed(1)}★`);
  if (app.updatedAt !== null) {
    const days = Math.floor((now - app.updatedAt) / DAY_MS);
    if (days >= STALE_UPDATE_DAYS) {
      const months = Math.floor(days / 30.4);
      reasons.push(months >= 24 ? `no update in ${Math.floor(months / 12)} years` : `no update in ${months} months`);
    }
  }
  return reasons;
}

// Relevancy (how well an app fits the keyword, 0-100) from the Inspector's
// scoring of the top results. Under WEAK_RELEVANCY the keyword is at most a
// secondary use case for that app (41-60 in the scoring prompt's bands;
// 40 and below is "loosely related"), so it ranks on title words or
// authority more than intent, and an app built for the keyword can take its
// spot. 60+ counts as highly relevant.
export const WEAK_RELEVANCY = 60;
export const OFF_TARGET_RELEVANCY = 40;

// The reason shown for a top app that isn't highly relevant, or null.
export function relevancyReason(score: number | undefined): string | null {
  if (score === undefined || score >= WEAK_RELEVANCY) return null;
  return score <= OFF_TARGET_RELEVANCY ? "off-target" : "side feature";
}
// The batch prompt scores a brand 90-100 for its own app and 0-10 for every
// other (embeddings lift those to roughly 20-30).
export const BRAND_RELEVANCY = 90;
export type AppRelevancy = Record<string, number>;

// A brand search ("myfitnesspal"): one top-10 app scores as the brand's own
// and every other scored app is off-target. Those others aren't openings
// worth chasing, since searchers want the brand, so relevancy is left out
// then. Needs a few scored apps, so a sparse reply can't look like one.
// Returns the brand app's id, or null.
export function brandSearchId(topIds: string[], relevancy: AppRelevancy | null | undefined): string | null {
  if (!relevancy) return null;
  const scored = topIds.slice(0, BEATABLE_RANGE).flatMap((id) => (relevancy[id] === undefined ? [] : [{ id, score: relevancy[id] }]));
  const brand = scored.filter((s) => s.score >= BRAND_RELEVANCY);
  if (scored.length < 4 || brand.length !== 1) return null;
  return scored.every((s) => s === brand[0] || s.score < OFF_TARGET_RELEVANCY) ? brand[0].id : null;
}

export function findBeatable(top: SignalApp[], now = Date.now(), relevancy?: AppRelevancy | null): BeatableApp[] {
  const fit = relevancy && !brandSearchId(top.map((a) => a.id), relevancy) ? relevancy : null;
  return top.slice(0, BEATABLE_RANGE).flatMap((a) => {
    const reasons = beatableReasons(a, now);
    const fitReason = fit ? relevancyReason(fit[a.id]) : null;
    if (fitReason) reasons.push(fitReason);
    return reasons.length ? [{ position: a.position, id: a.id, name: a.name, icon: a.icon, reasons }] : [];
  });
}

// Your own app isn't an opening for you: drop it from the count (the
// Inspector's card does the same).
export function withoutApp(s: KeywordSignals, storeId: string | null | undefined): KeywordSignals {
  if (!storeId || !s.beatableApps.some((a) => a.id === storeId)) return s;
  const beatableApps = s.beatableApps.filter((a) => a.id !== storeId);
  return { ...s, beatableApps, beatableCount: beatableApps.length };
}

function isoDay(ms: number) {
  return new Date(ms).toISOString().split("T")[0];
}

// The client-facing shape, read by /api/keywords/list, /api/keywords/signals
// and /api/keywords/inspect.
export type KeywordSignals = {
  beatableCount: number;
  beatableChecked: number;
  beatableApps: BeatableApp[];
  newEntrants: number | null;
};

export const SIGNALS_COLUMNS =
  "term, beatable_count, beatable_checked, beatable_apps, new_entrants";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function signalsFromRow(r: any): KeywordSignals {
  return {
    beatableCount: r.beatable_count ?? 0,
    beatableChecked: r.beatable_checked ?? 0,
    beatableApps: Array.isArray(r.beatable_apps) ? r.beatable_apps : [],
    newEntrants: r.new_entrants ?? null,
  };
}

// Only spots above the tracking app count: an app ranked below yours is one
// you already beat. With your app at #6, the judged spots are #1-#5. Unranked
// or outside the top 10, every top-10 spot counts. Applied where the app's
// rank is known (the table row), not when storing, since signals are shared.
export function beatableAbove(s: KeywordSignals, rank: number | null | undefined): KeywordSignals {
  if (!rank || rank > BEATABLE_RANGE) return s;
  const beatableApps = s.beatableApps.filter((a) => a.position < rank);
  return { ...s, beatableApps, beatableCount: beatableApps.length, beatableChecked: Math.min(rank - 1, s.beatableChecked) };
}

// Signals for many terms in one storefront, keyed by lowercased term.
// excludeStoreId: the tracking app's own store id (see withoutApp).
export async function readKeywordSignals(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any, any, any>, terms: string[], store: string, country: string, excludeStoreId?: string | null,
): Promise<Map<string, KeywordSignals>> {
  const out = new Map<string, KeywordSignals>();
  const norm = [...new Set(terms.map((t) => t.toLowerCase().trim()).filter(Boolean))];
  // Chunked: a long .in() list overflows the request URL.
  for (let i = 0; i < norm.length; i += 150) {
    const { data } = await supabase
      .from("keyword_signals")
      .select(SIGNALS_COLUMNS)
      .eq("store", store)
      .eq("country", country.toLowerCase())
      .in("term", norm.slice(i, i + 150));
    for (const r of data ?? []) out.set((r as { term: string }).term, withoutApp(signalsFromRow(r), excludeStoreId));
  }
  return out;
}

// The Inspector just scored the top results' relevancy for this keyword:
// keep the scores (merged over older ones) and recount Beatable with
// relevancy included ("off-target" / "side feature"), from the stored top 10. Returns the new signals, or
// null when there's no row to update yet.
export async function applyAppRelevancy(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any, any, any>,
  { term, store, country, scores }: { term: string; store: "ios" | "android"; country: string; scores: AppRelevancy },
): Promise<KeywordSignals | null> {
  const normTerm = term.toLowerCase().trim();
  const normCountry = country.toLowerCase();
  const { data: row } = await supabase.from("keyword_signals")
    .select(`${SIGNALS_COLUMNS}, top_apps, app_relevancy`)
    .eq("term", normTerm).eq("store", store).eq("country", normCountry)
    .maybeSingle();
  if (!row) return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const r = row as any;
  const relevancy: AppRelevancy = { ...(r.app_relevancy ?? {}), ...scores };
  const top: SignalApp[] = Array.isArray(r.top_apps) ? r.top_apps : [];
  if (!top.length) {
    await supabase.from("keyword_signals").update({ app_relevancy: relevancy })
      .eq("term", normTerm).eq("store", store).eq("country", normCountry);
    return signalsFromRow(r);
  }
  const beatable = findBeatable(top, Date.now(), relevancy);
  const { error } = await supabase.from("keyword_signals")
    .update({ app_relevancy: relevancy, beatable_apps: beatable, beatable_count: beatable.length })
    .eq("term", normTerm).eq("store", store).eq("country", normCountry);
  if (error) return null;
  return signalsFromRow({ ...r, beatable_apps: beatable, beatable_count: beatable.length });
}

// Recomputes and stores Beatable spots for one keyword. Call after today's
// keyword_rankings_history rows are written, so "now" is today's check. Best-effort: a failure here never fails the check.
export async function writeKeywordSignals(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any, any, any>,
  { term, store, country, top }: { term: string; store: "ios" | "android"; country: string; top: SignalApp[] },
): Promise<void> {
  try {
    const normTerm = term.toLowerCase().trim();
    const normCountry = country.toLowerCase();
    const now = Date.now();
    const maxFrom = isoDay(now - NEW_ENTRANT_DAYS * DAY_MS);

    const [baselineDayRes, existingRes] = await Promise.all([
      // The most recent rank-check day at least ~4 weeks back.
      supabase.from("keyword_rankings_history")
        .select("recorded_on")
        .eq("keyword", normTerm).eq("store", store).eq("country", normCountry)
        .lte("recorded_on", maxFrom)
        .gte("recorded_on", isoDay(now - 60 * DAY_MS))
        .not("position", "is", null)
        .order("recorded_on", { ascending: false })
        .limit(1)
        .maybeSingle(),
      // Relevancy the Inspector stored for these apps earlier (applyAppRelevancy).
      supabase.from("keyword_signals")
        .select("app_relevancy")
        .eq("term", normTerm).eq("store", store).eq("country", normCountry)
        .maybeSingle(),
    ]);

    // New entrants: today's top 10 vs the baseline day's top 10.
    let newEntrants: number | null = null;
    const baselineDay = (baselineDayRes.data as { recorded_on: string } | null)?.recorded_on;
    if (baselineDay && top.length) {
      const { data: before } = await supabase.from("keyword_rankings_history")
        .select("app_id")
        .eq("keyword", normTerm).eq("store", store).eq("country", normCountry)
        .eq("recorded_on", baselineDay)
        .lte("position", BEATABLE_RANGE);
      const beforeIds = new Set(((before ?? []) as { app_id: string }[]).map((r) => r.app_id));
      // A thin baseline (an iPad-only marker row, say) isn't a top 10 to compare to.
      if (beforeIds.size >= Math.min(5, top.length)) {
        newEntrants = top.slice(0, BEATABLE_RANGE).filter((a) => !beforeIds.has(a.id)).length;
      }
    }

    const relevancy = ((existingRes.data as { app_relevancy?: AppRelevancy } | null)?.app_relevancy) ?? null;
    const beatable = findBeatable(top, now, relevancy);
    await supabase.from("keyword_signals").upsert({
      term: normTerm, store, country: normCountry,
      beatable_count: beatable.length,
      beatable_checked: Math.min(top.length, BEATABLE_RANGE),
      beatable_apps: beatable,
      new_entrants: newEntrants,
      top_apps: top.slice(0, BEATABLE_RANGE),
      updated_at: new Date(now).toISOString(),
    }, { onConflict: "term,store,country" });
  } catch {
    // Signals are an extra; the check itself already succeeded.
  }
}

// ── Mappers from each store's raw search result ──────────────────────────

// iTunes search JSON (as kept in RawIosApp, or the raw API object).
export function signalAppsFromIos(
  apps: { trackId: number; trackName: string; artworkUrl?: string; userRatingCount: number; averageUserRating?: number | null; currentVersionReleaseDate?: string | null }[],
): SignalApp[] {
  return apps.slice(0, BEATABLE_RANGE).map((a, i) => ({
    position: i + 1,
    id: String(a.trackId || a.trackName),
    name: a.trackName,
    icon: a.artworkUrl ?? "",
    ratingCount: a.userRatingCount ?? 0,
    // Old cached raw_apps rows predate these fields: unknown, not 0.
    stars: typeof a.averageUserRating === "number" ? a.averageUserRating : null,
    updatedAt: a.currentVersionReleaseDate ? Date.parse(a.currentVersionReleaseDate) || null : null,
  }));
}

// google-play-scraper search() results, plus the detail lookups the caller
// already made for the top 5 (ratings + updated), by index.
export function signalAppsFromAndroid(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  apps: any[], details: ({ ratings: number | null; updated: number | null } | null)[],
): SignalApp[] {
  return apps.slice(0, BEATABLE_RANGE).map((a, i) => ({
    position: i + 1,
    id: String(a.appId ?? a.title ?? ""),
    name: String(a.title ?? ""),
    icon: String(a.icon ?? ""),
    ratingCount: details[i]?.ratings ?? null,
    stars: typeof a.score === "number" && a.score > 0 ? a.score : null,
    updatedAt: details[i]?.updated ?? null,
  }));
}

// ── Backfill ─────────────────────────────────────────────────────────────
// Signals for tracked keywords that have none yet (tracked before signals
// existed, and not re-checked since), without a new store search:
// - iOS: the latest raw_apps kept for the last 7 days, plus batched id
//   lookups for stars/update dates on rows saved before raw_apps had them.
// - Android: no result details are stored, so the top 10 comes from the
//   latest rank check (last 14 days) plus a Google Play lookup per app.
// A keyword with neither gets an empty row ("–") until its next real check.
const BACKFILL_CONCURRENCY = 8;

export async function backfillKeywordSignals(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any, any, any>, terms: string[], store: "ios" | "android", country: string,
): Promise<void> {
  const normCountry = country.toLowerCase();
  const norm = [...new Set(terms.map((t) => t.toLowerCase().trim()).filter(Boolean))];
  if (!norm.length) return;

  // Only the top 10 of each stored result set (a full one is up to 200 apps).
  const topByTerm = new Map<string, SignalApp[]>();
  if (store === "ios") {
    const rawByTerm = new Map<string, RawIosApp[]>();
    const cols = Array.from({ length: BEATABLE_RANGE }, (_, i) => `a${i}:raw_apps->${i}`).join(", ");
    for (let i = 0; i < norm.length; i += 100) {
      const { data } = await supabase.from("keyword_volume_history")
        .select(`term, recorded_on, ${cols}`)
        .eq("store", "ios").eq("country", normCountry)
        .in("term", norm.slice(i, i + 100))
        .not("raw_apps", "is", null)
        .gte("recorded_on", isoDay(Date.now() - 7 * DAY_MS))
        .order("recorded_on", { ascending: false });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const row of (data ?? []) as any[]) {
        if (rawByTerm.has(row.term)) continue; // newest first
        rawByTerm.set(row.term, Array.from({ length: BEATABLE_RANGE }, (_, j) => row[`a${j}`]).filter(Boolean));
      }
    }
    // Rows saved before raw_apps kept stars and update dates: fetch those
    // two fields with batched id lookups so every rule applies.
    const missing = [...new Set([...rawByTerm.values()].flat()
      .filter((a) => a.trackId && !("averageUserRating" in a))
      .map((a) => a.trackId))];
    const details = await lookupIosDetails(missing, normCountry);
    for (const [term, apps] of rawByTerm) {
      topByTerm.set(term, signalAppsFromIos(apps.map((a) => details.has(a.trackId) ? { ...a, ...details.get(a.trackId) } : a)));
    }
  } else {
    // Android keeps no result details, only rank rows: take each term's
    // latest top 10 from keyword_rankings_history and look the apps up.
    const rowsByTerm = new Map<string, { app_id: string; app_name: string; app_icon: string; position: number }[]>();
    for (let i = 0; i < norm.length; i += 50) {
      const { data } = await supabase.from("keyword_rankings_history")
        .select("keyword, recorded_on, position, app_id, app_name, app_icon")
        .eq("store", "android").eq("country", normCountry)
        .in("keyword", norm.slice(i, i + 50))
        .gte("recorded_on", isoDay(Date.now() - 14 * DAY_MS))
        .lte("position", BEATABLE_RANGE)
        .order("recorded_on", { ascending: false })
        .order("position", { ascending: true });
      const latestDay = new Map<string, string>();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const r of (data ?? []) as any[]) {
        if (!latestDay.has(r.keyword)) latestDay.set(r.keyword, r.recorded_on);
        if (latestDay.get(r.keyword) !== r.recorded_on || r.position === null) continue;
        const list = rowsByTerm.get(r.keyword) ?? [];
        list.push(r);
        rowsByTerm.set(r.keyword, list);
      }
    }
    const details = await lookupAndroidDetails([...new Set([...rowsByTerm.values()].flat().map((r) => r.app_id))], normCountry);
    for (const [term, rows] of rowsByTerm) {
      topByTerm.set(term, rows.map((r) => {
        const d = details.get(r.app_id);
        return {
          position: r.position, id: r.app_id, name: r.app_name, icon: r.app_icon,
          ratingCount: d?.ratings ?? null, stars: d?.stars ?? null, updatedAt: d?.updated ?? null,
        };
      }));
    }
  }

  for (let i = 0; i < norm.length; i += BACKFILL_CONCURRENCY) {
    await Promise.all(norm.slice(i, i + BACKFILL_CONCURRENCY).map((term) =>
      writeKeywordSignals(supabase, { term, store, country: normCountry, top: topByTerm.get(term) ?? [] })));
  }
}

// Stars + current version date for App Store ids, 150 per lookup request.
// A failed batch just leaves those apps without the two fields.
async function lookupIosDetails(ids: number[], country: string) {
  const out = new Map<number, { averageUserRating: number | null; currentVersionReleaseDate: string | null }>();
  const batches: number[][] = [];
  for (let i = 0; i < ids.length; i += 150) batches.push(ids.slice(i, i + 150));
  // A few at a time: each 150-id lookup takes Apple ~1-2s.
  for (let i = 0; i < batches.length; i += 3) {
    await Promise.all(batches.slice(i, i + 3).map(async (batch) => {
      try {
        const res = await appleFetch(`https://itunes.apple.com/lookup?id=${batch.join(",")}&country=${country}`);
        if (!res.ok) return;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        for (const r of ((await res.json()).results ?? []) as any[]) {
          if (!r.trackId) continue;
          out.set(r.trackId, {
            averageUserRating: typeof r.averageUserRating === "number" ? r.averageUserRating : null,
            currentVersionReleaseDate: r.currentVersionReleaseDate ?? null,
          });
        }
      } catch {
        // leave these without details
      }
    }));
  }
  return out;
}

// Ratings, stars and last update for Google Play apps, a few lookups at a
// time; each app once, however many keywords it ranks for. A failed lookup
// leaves that app's rules unknown (skipped), never 0.
const ANDROID_LOOKUP_MAX = 300;
async function lookupAndroidDetails(appIds: string[], country: string) {
  const out = new Map<string, { ratings: number | null; stars: number | null; updated: number | null }>();
  if (!appIds.length) return out;
  const gplay = await import("google-play-scraper");
  const api = (gplay.default ?? gplay) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const ids = appIds.slice(0, ANDROID_LOOKUP_MAX);
  for (let i = 0; i < ids.length; i += 8) {
    await Promise.all(ids.slice(i, i + 8).map(async (appId) => {
      try {
        const full: any = await api.app({ appId, country, lang: playLang(country) }); // eslint-disable-line @typescript-eslint/no-explicit-any
        out.set(appId, {
          ratings: typeof full?.ratings === "number" ? full.ratings : null,
          stars: typeof full?.score === "number" && full.score > 0 ? full.score : null,
          updated: typeof full?.updated === "number" ? full.updated : null,
        });
      } catch {
        // unknown for this app
      }
    }));
  }
  return out;
}
