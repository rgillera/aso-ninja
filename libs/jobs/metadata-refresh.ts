import type { createAdminClient } from "@/libs/supabase/admin";
import { fetchIosStoreData } from "@/libs/store/appstore";
import { fetchAndroidStoreData } from "@/libs/store/googleplay";
import { recordMetadataSnapshot } from "@/libs/store/metadata-snapshots";
import { enqueueAppleRequest } from "@/libs/apple-rate-limiter";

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

export async function refreshListingMetadata(supabase: AdminClient, listing: MetadataListing): Promise<"ok" | "failed"> {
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
    if (!storeData) return "failed";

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
