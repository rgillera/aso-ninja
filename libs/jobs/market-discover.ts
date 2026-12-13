import type { SupabaseClient } from "@supabase/supabase-js";
import { ensureHttps, formatPrice, playInstalls } from "@/libs/store/googleplay";

// Android catalog discovery, run by the store worker as market_discover jobs
// (one per seed app). Play's top charts only reach ~200 apps per chart, so
// the chart crawl alone adds a few hundred new apps a day. Each app's
// "similar apps" list reaches past the charts: a sample of 25 catalog apps
// found 288 apps not yet in the catalog (~11 per seed). Every app found
// becomes a seed itself later, so this keeps going.
//
// A new app is looked up once with app(), which gives both its catalog row
// and its developer contact, so it never needs a market_contact job.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Supabase = SupabaseClient<any, any, any>;
export type DiscoverSeed = { id: string; store_id: string; country: string };
export type DiscoverResult =
  | { status: "ok"; found: number; added: number }
  | { status: "throttled" }
  | { status: "failed"; error: string };

const LANG = "en";
const DETAIL_GAP_MS = 600;
// Same rule as the contact backfill: this many empty app() answers in a row
// is Play throttling us, not removed listings.
const MISSES_BEFORE_THROTTLED = 8;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function markSeedChecked(supabase: Supabase, seedId: string) {
  await supabase.from("market_apps").update({ similar_checked_at: new Date().toISOString() }).eq("id", seedId);
}

export async function discoverFromSeed(supabase: Supabase, seed: DiscoverSeed): Promise<DiscoverResult> {
  const gplay = await import("google-play-scraper");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const api: any = gplay.default ?? gplay;
  const country = seed.country.toLowerCase();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let similar: any[];
  try {
    similar = await api.similar({ appId: seed.store_id, lang: LANG, country });
  } catch (err) {
    // Seed gone from Play, or Play shows no similar apps for it: nothing to
    // find, don't ask again.
    const status = (err as { status?: number })?.status;
    const message = (err as Error)?.message ?? "";
    if (status === 404 || message.includes("fantasy-land") || message.includes("Similar apps not found")) {
      await markSeedChecked(supabase, seed.id);
      return { status: "ok", found: 0, added: 0 };
    }
    return { status: "failed", error: `similar: ${message || String(err)}` };
  }

  const ids = [...new Set(similar.map((a) => a?.appId).filter((id): id is string => typeof id === "string" && !!id))];
  if (!ids.length) {
    await markSeedChecked(supabase, seed.id);
    return { status: "ok", found: 0, added: 0 };
  }

  const { data: known, error: knownError } = await supabase
    .from("market_apps").select("store_id").eq("store", "android").in("store_id", ids);
  if (knownError) return { status: "failed", error: `db: ${knownError.message}` };
  const knownIds = new Set((known ?? []).map((r) => r.store_id as string));
  const fresh = ids.filter((id) => !knownIds.has(id));

  let added = 0;
  let misses = 0;
  for (const appId of fresh) {
    // Checked again right before the lookup: the other droplet's discover or
    // chart jobs may have added it since the batch check above.
    const { data: existing } = await supabase
      .from("market_apps").select("id").eq("store", "android").eq("store_id", appId).maybeSingle();
    if (existing) continue;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let app: any;
    try {
      app = await api.app({ appId, lang: LANG, country });
    } catch (err) {
      if ((err as { status?: number })?.status === 404) { misses = 0; continue; }
      if (++misses >= MISSES_BEFORE_THROTTLED) return { status: "throttled" };
      await sleep(DETAIL_GAP_MS);
      continue;
    }
    misses = 0;

    const now = new Date().toISOString();
    const price = typeof app.price === "number" ? app.price : 0;
    const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
    // Insert-only (ignoreDuplicates): one row per app is the table's unique
    // (store, store_id); if a chart or the other droplet added it in the
    // meantime, that row (with its chart and rank) is left as it is.
    const { data: inserted, error } = await supabase.from("market_apps").upsert({
      store: "android",
      store_id: appId,
      bundle_id: appId,
      name: app.title ?? appId,
      developer: app.developer ?? null,
      icon_url: app.icon ? ensureHttps(app.icon) : null,
      price,
      price_label: app.free !== false ? "Free" : formatPrice(price, typeof app.currency === "string" ? app.currency : "USD"),
      genre: app.genre ?? null,
      url: app.url ?? `https://play.google.com/store/apps/details?id=${appId}`,
      rating: typeof app.score === "number" ? app.score : null,
      rating_count: typeof app.ratings === "number" ? app.ratings : null,
      app_updated_at: typeof app.updated === "number" ? new Date(app.updated).toISOString() : null,
      // Not from a chart: no rank or chart. Category is Play's own genre id
      // (same ids the chart crawl uses), so Explorer's category filter works.
      last_rank: null,
      last_chart: "similar",
      last_category: app.genreId ?? null,
      last_country: seed.country.toUpperCase(),
      last_seen_at: now,
      contact_fetched_at: now,
      installs: playInstalls(app),
      installs_checked_at: now,
    }, { onConflict: "store,store_id", ignoreDuplicates: true }).select("id");
    if (error) return { status: "failed", error: `db: ${error.message}` };
    const row = inserted?.[0];
    if (!row) { await sleep(DETAIL_GAP_MS); continue; }

    await supabase.from("market_app_contacts").upsert(
      { market_app_id: row.id, email: str(app.developerEmail), website: str(app.developerWebsite), privacy_policy: str(app.privacyPolicy), fetched_at: now },
      { onConflict: "market_app_id" }
    );
    added++;
    await sleep(DETAIL_GAP_MS);
  }

  await markSeedChecked(supabase, seed.id);
  return { status: "ok", found: fresh.length, added };
}
