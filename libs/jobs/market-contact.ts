import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAndroidDeveloperContact } from "@/libs/store/googleplay";

// Android developer-contact and install-count backfill for market_apps, shared by the store
// worker (one market_contact job per app) and the backfill-market-contacts
// cron route (kept for manual runs). iOS is skipped: Apple doesn't expose
// developer emails anywhere.

export type PendingContactApp = { id: string; store_id: string; last_country: string | null };

// "missing": Play returned nothing for this app. One on its own is most
// likely a removed listing (the caller marks it attempted); a run of them
// means Play is throttling us, and the caller should back off instead.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchAndSaveContact(supabase: SupabaseClient<any, any, any>, app: PendingContactApp): Promise<{ status: "ok"; hasEmail: boolean } | { status: "missing" } | { status: "failed"; error: string }> {
  const contact = await fetchAndroidDeveloperContact(app.store_id, app.last_country ?? "US");
  if (!contact) return { status: "missing" };

  const now = new Date().toISOString();
  // fetched_at is left to its column default: the full export's batches are
  // ordered by it, so a refetch (for installs) must not move existing rows.
  const { error } = await supabase.from("market_app_contacts").upsert(
    { market_app_id: app.id, email: contact.email, website: contact.website, privacy_policy: contact.privacyPolicy },
    { onConflict: "market_app_id" }
  );
  if (error) return { status: "failed", error: error.message };
  const { error: appError } = await supabase.from("market_apps")
    .update({ contact_fetched_at: now, installs: contact.installs, installs_checked_at: now }).eq("id", app.id);
  if (appError) return { status: "failed", error: appError.message };
  return { status: "ok", hasEmail: Boolean(contact.email) };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function markContactAttempted(supabase: SupabaseClient<any, any, any>, appId: string) {
  const now = new Date().toISOString();
  await supabase.from("market_apps").update({ contact_fetched_at: now, installs_checked_at: now }).eq("id", appId);
}
