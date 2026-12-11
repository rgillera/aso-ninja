"use server";

import { after } from "next/server";
import { revalidatePath, refresh } from "next/cache";
import { redirect } from "next/navigation";
import { createClient, isImpersonating } from "@/libs/supabase/server";
import { VIEW_ONLY_ERROR } from "@/libs/admin/impersonation";
import { syncNewConnectedCountry } from "@/libs/resolve-app";
import { trackCurrentUserEvent } from "@/libs/analytics/events";
import type { AppStore } from "@/libs/contracts";

export type AppState = { error?: string; field?: string } | null;

export async function createAppAction(
  _prev: AppState,
  formData: FormData
): Promise<AppState> {
  if (await isImpersonating()) return { error: VIEW_ONLY_ERROR };
  const workspaceId = formData.get("workspace_id") as string;
  const name = (formData.get("name") as string)?.trim();
  const store = formData.get("store") as AppStore;
  const bundleId = (formData.get("bundle_id") as string)?.trim();
  const storeId = (formData.get("store_id") as string)?.trim();
  const iconUrl = (formData.get("icon_url") as string)?.trim() || null;

  if (!name) return { error: "App name is required.", field: "name" };
  if (!store) return { error: "Select a store.", field: "store" };
  if (!bundleId) return { error: "Bundle ID is required.", field: "bundle_id" };
  if (!storeId) return { error: "Store ID is required.", field: "store_id" };

  const supabase = await createClient();
  const { error } = await supabase.from("apps").insert({
    workspace_id: workspaceId,
    name,
    store,
    bundle_id: bundleId,
    store_id: storeId,
    icon_url: iconUrl,
  });

  if (error?.code === "23505")
    return { error: "This app is already added to the workspace.", field: "bundle_id" };
  if (error) return { error: error.message };

  after(() => trackCurrentUserEvent("App Added", { store }));
  revalidatePath("/dashboard");
  refresh();
  return null;
}

export async function deleteAppAction(appId: string): Promise<void> {
  if (await isImpersonating()) return;
  const supabase = await createClient();
  await supabase.from("apps").delete().eq("id", appId);
  revalidatePath("/dashboard");
  // revalidatePath only invalidates the cache for future requests — it doesn't
  // push fresh data to this already-mounted page. Without refresh(), the row
  // deletes server-side but the country chip (or app row) stays visible until
  // some later, unrelated navigation happens to catch it up.
  refresh();
}

// Picks which app (country row) stays active when the workspace is over its
// plan's app limit — see set_active_app in
// supabase/migrations/20261017000002_free_app_limit_grace.sql.
export async function setActiveAppAction(appId: string): Promise<{ error?: string }> {
  if (await isImpersonating()) return { error: VIEW_ONLY_ERROR };
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_active_app", { p_app_id: appId });
  if (error) return { error: error.message };
  revalidatePath("/dashboard");
  refresh();
  return {};
}

export type FollowAppInput = {
  workspaceId: string;
  name: string;
  store: AppStore;
  bundleId: string;
  storeId: string;
  iconUrl: string | null;
  country: string | null;
  // Set when following from the untracked-preview route: the action redirects
  // to this sub-page of the newly tracked app in the same response, instead
  // of re-rendering the preview and then navigating (two full renders).
  redirectToSubpage?: "report" | "preview" | "timeline" | "benchmark";
};

export async function followAppAction(
  input: FollowAppInput
): Promise<{ id: string } | { error: string }> {
  if (await isImpersonating()) return { error: VIEW_ONLY_ERROR };
  const supabase = await createClient();
  // Upsert instead of insert: if the row already exists (e.g. the UI's
  // followed-state was stale), this just returns its id and resyncs the
  // header instead of erroring on the unique constraint.
  const { data, error } = await supabase
    .from("apps")
    .upsert(
      {
        workspace_id: input.workspaceId,
        name: input.name,
        store: input.store,
        bundle_id: input.bundleId,
        store_id: input.storeId,
        icon_url: input.iconUrl,
        country: input.country?.toUpperCase() ?? null,
      },
      { onConflict: "workspace_id,store,bundle_id,country" }
    )
    .select("id")
    .single();

  if (error || !data) return { error: error?.message ?? "Failed to follow app." };

  // First sync for a country added to an already-connected bundle (see
  // libs/resolve-app.ts). Runs after the response so a first sync doesn't
  // hold up the follow; the row shows pending until it finishes.
  const appId = data.id;
  after(() => syncNewConnectedCountry(appId));

  revalidatePath("/dashboard");
  if (input.redirectToSubpage) redirect(`/dashboard/apps/${data.id}/${input.redirectToSubpage}`);
  refresh();
  return { id: data.id };
}
