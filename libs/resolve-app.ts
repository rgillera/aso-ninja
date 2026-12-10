import type { createClient } from "@/libs/supabase/server";
import { createAdminClient } from "@/libs/supabase/admin";
import { syncAppDownloads } from "@/libs/store-connections/sync";

type UserClient = Awaited<ReturnType<typeof createClient>>;

// What a client sends to name the app a save belongs to: its apps row id when
// it has one, otherwise the listing's identity, so a keyword, prompt,
// competitor or combination group can be saved for a previewed app that
// hasn't been followed yet.
export type AppRef = {
  appId?: string; bundleId?: string; storeId?: string; appName?: string;
  iconUrl?: string | null; store?: string; country?: string;
};

// Resolves the apps row for a save: the client's appId as is, otherwise an
// upsert from the listing's identity. No appId and incomplete identity gives
// no appId (each caller decides whether that's an error). error is set when
// the upsert was rejected (the plan's app limit trigger, RLS): the caller must
// stop there, or it would spend the workspace's quota on an untracked app.
//
// DO UPDATE (not ignoreDuplicates + a fallback SELECT, which was a TOCTOU
// race when several saves for a new app land at once) returns the row
// atomically, so concurrent callers all resolve the same id. icon_url is only
// written when sent, so a save without one keeps the stored icon.
export async function resolveAppId(
  supabase: UserClient, workspaceId: string, ref: AppRef,
): Promise<{ appId?: string; error?: string }> {
  if (ref.appId) return { appId: ref.appId };
  const { bundleId, storeId, appName, store } = ref;
  if (!bundleId || !storeId || !appName || !store) return {};

  const { data: app, error } = await supabase
    .from("apps")
    .upsert(
      {
        workspace_id: workspaceId, name: appName, store, bundle_id: bundleId, store_id: storeId,
        ...(ref.iconUrl !== undefined ? { icon_url: ref.iconUrl } : {}),
        country: (ref.country ?? "us").toUpperCase(), updated_at: new Date().toISOString(),
      },
      { onConflict: "workspace_id,store,bundle_id,country" }
    )
    .select("id")
    .single();
  if (error) return { error: error.message };
  if (!app) return {};

  await syncNewConnectedCountry(app.id);
  return { appId: app.id };
}

// A country added for a bundle already connected under another country gets
// auto-marked 'connected' by trg_auto_connect_new_country_app (one credential
// covers every storefront), but nothing starts its first sync, so it would sit
// pending (clock icon) until the next daily cron. Rare path: one lookup
// otherwise. Best-effort: a sync failure (report not ready yet, see
// app/api/apps/[id]/connect/route.ts) must not fail the surrounding request.
export async function syncNewConnectedCountry(appId: string) {
  const admin = createAdminClient();
  const { data: connection } = await admin
    .from("app_store_connections")
    .select("status, last_synced_on")
    .eq("app_id", appId)
    .maybeSingle();
  if (connection?.status === "connected" && !connection.last_synced_on) {
    await syncAppDownloads(appId, admin).catch(() => {});
  }
}
