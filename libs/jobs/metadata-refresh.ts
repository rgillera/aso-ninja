import type { createAdminClient } from "@/libs/supabase/admin";
import { fetchIosStoreData } from "@/libs/store/appstore";
import { fetchAndroidStoreData } from "@/libs/store/googleplay";
import { recordMetadataSnapshot } from "@/libs/store/metadata-snapshots";
import { enqueueAppleRequest } from "@/libs/apple-rate-limiter";
import { playLang } from "@/libs/store/play-language";

// One listing's daily metadata snapshot (Pro timeline), shared by the store
// worker's metadata_refresh jobs (worker/index.ts) and the
// app/api/cron/refresh-metadata route. Listings come from
// stale_metadata_apps: Pro-and-above apps and their competitors that have no
// snapshot for today.
//
// No Next.js imports beyond next/cache: the worker bundles this file.

type AdminClient = ReturnType<typeof createAdminClient>;

// A followed app, or one of its competitors (competitor_id set). For an iOS
// competitor bundle_id is "" until the first fetch fills it in.
export type MetadataListing = {
  id: string;
  workspace_id: string;
  store: "ios" | "android";
  bundle_id: string;
  store_id: string;
  country: string | null;
  competitor_id: string | null;
};

// Only asked after a fetch came back empty, to tell a listing that's gone from
// the store (deleted, or pulled from this country) apart from a fetch that
// failed. "unknown" when the check itself fails: that stays a failure.
async function listingGone(listing: MetadataListing, country: string): Promise<boolean | "unknown"> {
  try {
    if (listing.store === "ios") {
      const res = await enqueueAppleRequest(() =>
        fetch(`https://itunes.apple.com/lookup?id=${encodeURIComponent(listing.store_id)}&country=${country}`, { cache: "no-store" })
      );
      if (!res.ok) return "unknown";
      const json = await res.json();
      return json?.resultCount === 0;
    }
    const gplay = await import("google-play-scraper");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const api: any = gplay.default ?? gplay;
    try {
      await api.app({ appId: listing.bundle_id, country: country.toLowerCase(), lang: playLang(country) });
      return false;
    } catch (err) {
      return (err as { status?: number })?.status === 404 ? true : "unknown";
    }
  } catch {
    return "unknown";
  }
}

// "removed": the store says the listing no longer exists (deleted, or not
// available in this country). Not a failure: there is nothing to snapshot.
export async function refreshListingMetadata(supabase: AdminClient, listing: MetadataListing): Promise<"ok" | "failed" | "removed"> {
  try {
    const country = listing.country ?? "US";
    // iOS takes one slot of the Apple queue (low priority, so user searches on
    // the worker still go first).
    const storeData = listing.store === "ios"
      ? listing.store_id
        ? await enqueueAppleRequest(() => fetchIosStoreData(listing.store_id, country, { fresh: true }))
        : null
      : listing.bundle_id
        ? await fetchAndroidStoreData(listing.bundle_id, country, { fresh: true })
        : null;
    if (!storeData) {
      const hasId = listing.store === "ios" ? !!listing.store_id : !!listing.bundle_id;
      return hasId && (await listingGone(listing, country)) === true ? "removed" : "failed";
    }

    const bundleId = listing.bundle_id || storeData.bundleId || "";
    if (listing.competitor_id && !listing.bundle_id && bundleId) {
      // Every competitor row for this app, in any workspace.
      await supabase.from("app_competitors").update({ bundle_id: bundleId }).eq("store_id", listing.store_id).is("bundle_id", null);
    }
    await recordMetadataSnapshot(supabase, {
      appId: listing.competitor_id ? null : listing.id,
      store: listing.store,
      storeId: listing.store_id,
      bundleId,
      country,
    }, storeData);
    return "ok";
  } catch {
    return "failed";
  }
}
