import type { SupabaseClient } from "@supabase/supabase-js";
import type { RawIosApp } from "@/libs/store/ios-search";
import { appleFetch } from "@/libs/store/apple-search";
import { playLang } from "@/libs/store/play-language";
import {
  BEATABLE_RANGE, findBeatable, withoutApp,
  type AppRelevancy, type KeywordSignals, type SignalApp,
} from "@/libs/keyword-beatable";

// Re-exported so server callers keep one import.
export * from "@/libs/keyword-beatable";

// Beatable spots, stored per (term, store, country) in keyword_signals (see
// supabase/migrations/20261208000001_keyword_signals.sql), refreshed on every
// check by writeKeywordSignals. Server only (database, App Store and Google
// Play lookups); the rules themselves live in libs/keyword-beatable.ts, which
// client components import. No Next.js imports: libs/jobs/refresh-keyword.ts
// calls this and is bundled for the plain-Node store worker.

const DAY_MS = 24 * 60 * 60 * 1000;
// New entrants: today's top 10 vs the newest rank check at least this old.
const NEW_ENTRANT_DAYS = 28;

function isoDay(ms: number) {
  return new Date(ms).toISOString().split("T")[0];
}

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

// Terms whose signals row was written (by a check or a backfill attempt,
// empty or not) since sinceMs. Lets the list route stop re-backfilling an
// Android keyword that stays empty: no Play results, or every search failed.
export async function recentlyWrittenTerms(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any, any, any>, terms: string[], store: string, country: string, sinceMs: number,
): Promise<Set<string>> {
  const out = new Set<string>();
  const norm = [...new Set(terms.map((t) => t.toLowerCase().trim()).filter(Boolean))];
  for (let i = 0; i < norm.length; i += 150) {
    const { data } = await supabase
      .from("keyword_signals")
      .select("term")
      .eq("store", store)
      .eq("country", country.toLowerCase())
      .in("term", norm.slice(i, i + 150))
      .gte("updated_at", new Date(sinceMs).toISOString());
    for (const r of (data ?? []) as { term: string }[]) out.add(r.term);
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
//   latest rank check (last 14 days), or a fresh Google Play search when
//   there's none, plus a Google Play lookup per app.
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
    // No recent rank check: search Google Play now (no per-IP limit there,
    // unlike Apple's) so the keyword doesn't sit empty until its refresh.
    const unsearched = norm.filter((t) => !rowsByTerm.has(t)).slice(0, ANDROID_SEARCH_MAX);
    if (unsearched.length) {
      const gplay = await import("google-play-scraper");
      const api = (gplay.default ?? gplay) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
      for (let i = 0; i < unsearched.length; i += 4) {
        await Promise.all(unsearched.slice(i, i + 4).map(async (term) => {
          try {
            const apps: any[] = await api.search({ term, country: normCountry, lang: playLang(normCountry), num: BEATABLE_RANGE }); // eslint-disable-line @typescript-eslint/no-explicit-any
            if (apps.length) {
              rowsByTerm.set(term, apps.slice(0, BEATABLE_RANGE).map((a, j) => ({
                app_id: String(a.appId ?? ""), app_name: String(a.title ?? ""), app_icon: String(a.icon ?? ""), position: j + 1,
              })));
            }
          } catch {
            // stays empty until its next check
          }
        }));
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
// Fresh Play searches per backfill, for terms with no recent rank check.
const ANDROID_SEARCH_MAX = 60;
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
