import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchTopCharts } from "@/libs/store/appstore";
import { fetchAndroidTopCharts } from "@/libs/store/googleplay";
import { IOS_CATEGORIES, ANDROID_CATEGORIES } from "@/libs/categories";
import type { ChartApp } from "@/libs/contracts";

// Market Intelligence chart crawl, shared by the store worker (one
// market_chart job per combo, every combo every day) and the
// crawl-market-apps cron route (cursor-based slices, kept for manual runs).

// Each country is ~199 combos (every category x chart type x both stores).
// With CONCURRENCY workers a run clears roughly one country's worth inside
// the time budget, so the cron runs every 3 hours (vercel.json) and the
// persisted cursor carries the cycle across runs: ~1 full cycle per day.
//
// English-language stores only: the same app shows up in many countries'
// charts, and each upsert overwrites name/genre with that store's locale, so
// a DE or JP store would flip English names to translated ones. A test crawl
// of GB on top of US added ~36% new apps, so the regional long tail is real.
// Adding a country shifts the cursor once (see buildCombos) — harmless.
export const CRAWL_COUNTRIES = ["US", "GB", "CA", "AU", "IN", "SG"];
const IOS_CHARTS = ["free", "paid", "grossing", "new"] as const;
const ANDROID_CHARTS = ["free", "paid", "grossing"] as const;

export type Combo = { store: "ios" | "android"; country: string; chart: string; category: string | null };

// Deterministic order — must stay stable across runs, since the cursor is
// just a numeric offset into this list. Adding/removing categories or
// countries shifts everything after the change, which just means some
// combos get skipped or repeated once; not worth guarding against.
//
// iOS and Android combos are interleaved rather than run as two back-to-back
// blocks: Android's list() call is ~5x faster per combo than iOS's RSS-fetch-
// plus-ratings-lookup, so a plain "all iOS then all Android" order meant iOS
// alone took the first ~6 days before Android was touched at all. Alternating
// means every day's batch makes progress on both, even though Android still
// races ahead and finishes its half of the cycle much sooner.
export function buildCombos(): Combo[] {
  const combos: Combo[] = [];
  for (const country of CRAWL_COUNTRIES) {
    const iosCombos: Combo[] = [];
    for (const chart of IOS_CHARTS) {
      for (const category of [null, ...IOS_CATEGORIES.map((c) => c.id)]) {
        iosCombos.push({ store: "ios", country, chart, category });
      }
    }
    const androidCombos: Combo[] = [];
    for (const chart of ANDROID_CHARTS) {
      for (const category of [null, ...ANDROID_CATEGORIES.map((c) => c.id)]) {
        androidCombos.push({ store: "android", country, chart, category });
      }
    }
    const max = Math.max(iosCombos.length, androidCombos.length);
    for (let i = 0; i < max; i++) {
      if (iosCombos[i]) combos.push(iosCombos[i]);
      if (androidCombos[i]) combos.push(androidCombos[i]);
    }
  }
  return combos;
}

export function toRow(app: ChartApp, combo: Combo) {
  return {
    store: app.store,
    store_id: app.storeId,
    bundle_id: app.bundleId ?? null,
    name: app.name,
    developer: app.developer,
    icon_url: app.iconUrl,
    price: app.price,
    price_label: app.priceLabel,
    genre: app.genre,
    url: app.url,
    rating: app.rating,
    rating_count: app.ratingCount,
    app_updated_at: app.lastUpdatedAt ? new Date(app.lastUpdatedAt).toISOString() : null,
    last_rank: app.rank,
    last_chart: combo.chart,
    last_category: combo.category ?? "all",
    last_country: combo.country,
    last_seen_at: new Date().toISOString(),
  };
}

export async function fetchCombo(combo: Combo): Promise<ChartApp[] | null> {
  if (combo.store === "ios") {
    return fetchTopCharts({ country: combo.country, device: "iphone", chart: combo.chart as "free" | "paid" | "grossing" | "new", genreId: combo.category, limit: 100 });
  }
  return fetchAndroidTopCharts({ country: combo.country.toLowerCase(), category: combo.category, chart: combo.chart as "free" | "paid" | "grossing", limit: 200 });
}

export function comboLabel(c: Combo): string {
  return `${c.store}/${c.country}/${c.chart}/${c.category ?? "all"}`;
}

// Fetches one chart and upserts its apps into market_apps. null = the chart
// fetch failed; otherwise the number of rows written (0 for an empty chart).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function crawlCombo(supabase: SupabaseClient<any, any, any>, combo: Combo): Promise<{ rows: number } | { error: string }> {
  const apps = await fetchCombo(combo);
  if (!apps) return { error: "chart fetch failed" };
  if (apps.length === 0) return { rows: 0 };
  const { error } = await supabase.from("market_apps").upsert(apps.map((a) => toRow(a, combo)), { onConflict: "store,store_id" });
  return error ? { error: `db: ${error.message}` } : { rows: apps.length };
}
