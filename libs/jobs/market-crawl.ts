import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchTopCharts } from "@/libs/store/appstore";
import { fetchAndroidTopCharts } from "@/libs/store/googleplay";
import { IOS_CATEGORIES, ANDROID_CATEGORIES } from "@/libs/categories";
import type { ChartApp } from "@/libs/contracts";
import { fetchAndSaveContact, markContactAttempted } from "@/libs/jobs/market-contact";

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
// Android only, on top of CRAWL_COUNTRIES (2026-12-05), to grow the catalog
// and its developer emails. Crawled with English listings (lang "en"), so the
// locale problem above doesn't apply: names stay English. A sample of each
// country's charts was 35-64% apps not yet in the catalog. Appended after the
// main loop so the cron route's cursor order for existing combos is kept.
export const ANDROID_EXTRA_COUNTRIES = [
  "DE", "FR", "IT", "ES", "NL", "PL", "TR", "BR", "MX", "AR", "CO", "ID", "PH",
  "VN", "TH", "MY", "JP", "KR", "TW", "PK", "NG", "ZA", "EG", "SA", "AE", "IE", "NZ",
];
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
  for (const country of ANDROID_EXTRA_COUNTRIES) {
    for (const chart of ANDROID_CHARTS) {
      for (const category of [null, ...ANDROID_CATEGORIES.map((c) => c.id)]) {
        combos.push({ store: "android", country, chart, category });
      }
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
  // English listings everywhere: one catalog row per app, named the same
  // whichever country's chart saw it last.
  return fetchAndroidTopCharts({ country: combo.country.toLowerCase(), category: combo.category, chart: combo.chart as "free" | "paid" | "grossing", limit: 200, lang: "en" });
}

export function comboLabel(c: Combo): string {
  return `${c.store}/${c.country}/${c.chart}/${c.category ?? "all"}`;
}

// New Android apps get their developer contact (email, website, privacy
// policy) fetched right after the chart adds them, so they don't wait for the
// daily market_contact backfill. Capped per chart so one job stays short (the
// worker claims 10 at a time and requeues anything running past 15 min); the
// rest stay pending and the backfill picks them up.
const INLINE_CONTACTS_MAX = 30;
const INLINE_CONTACT_GAP_MS = 1_000;
// Same rule as the backfill: Play returning nothing for this many apps in a
// row is throttling, not removed listings. Stop and leave them pending.
const INLINE_CONTACT_MISSES_BEFORE_STOP = 8;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function fetchNewContacts(supabase: SupabaseClient<any, any, any>, rows: { id: string; store_id: string; contact_fetched_at: string | null }[], country: string) {
  const pending = rows.filter((r) => !r.contact_fetched_at).slice(0, INLINE_CONTACTS_MAX);
  let fetched = 0;
  let misses = 0;
  const missed: string[] = [];
  for (const app of pending) {
    const result = await fetchAndSaveContact(supabase, { id: app.id, store_id: app.store_id, last_country: country });
    if (result.status === "missing") {
      missed.push(app.id);
      if (++misses >= INLINE_CONTACT_MISSES_BEFORE_STOP) return fetched;
    } else {
      // A lone miss before a success was a removed listing, as in the backfill.
      for (const id of missed) await markContactAttempted(supabase, id);
      missed.length = 0;
      misses = 0;
      if (result.status === "ok") fetched++;
    }
    await new Promise((r) => setTimeout(r, INLINE_CONTACT_GAP_MS));
  }
  return fetched;
}

// Fetches one chart and upserts its apps into market_apps. null = the chart
// fetch failed; otherwise the number of rows written (0 for an empty chart).
// contacts: also fetch developer contacts for Android apps that don't have
// one yet (the store worker turns this on; the manual cron route doesn't).
export async function crawlCombo(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any, any, any>, combo: Combo, { contacts = false }: { contacts?: boolean } = {},
): Promise<{ rows: number; contacts: number } | { error: string }> {
  const apps = await fetchCombo(combo);
  if (!apps) return { error: "chart fetch failed" };
  if (apps.length === 0) return { rows: 0, contacts: 0 };
  // Charts can list the same app twice; Postgres rejects an upsert that hits
  // one row twice ("ON CONFLICT DO UPDATE command cannot affect row a second
  // time"), so keep the first (best-ranked) entry per store_id.
  const seen = new Set<string>();
  const unique = apps.filter((a) => !seen.has(a.storeId) && !!seen.add(a.storeId));
  const { data, error } = await supabase
    .from("market_apps")
    .upsert(unique.map((a) => toRow(a, combo)), { onConflict: "store,store_id" })
    .select("id, store_id, contact_fetched_at");
  if (error) return { error: `db: ${error.message}` };
  const fetched = contacts && combo.store === "android" && data?.length ? await fetchNewContacts(supabase, data, combo.country) : 0;
  return { rows: unique.length, contacts: fetched };
}
