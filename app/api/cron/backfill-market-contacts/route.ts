import { NextResponse } from "next/server";
import { createAdminClient } from "@/libs/supabase/admin";
import { fetchAndroidDeveloperContact } from "@/libs/store/googleplay";

// Backfills developer contact info (email, website, privacy policy) for
// Android market_apps. The chart crawl's list() call doesn't return these, and
// one app() call per app won't fit in that crawl's time budget, so this runs
// separately and works through the pending rows a batch at a time.
// iOS is skipped: Apple doesn't expose developer emails anywhere.
export const maxDuration = 60;
const TIME_BUDGET_MS = 45_000;
const BATCH_SIZE = 400; // upper bound per run; the time budget usually stops it first
const CONCURRENCY = 4; // low on purpose, to stay under Play's scraping rate limits
// A run of consecutive failures usually means Play is throttling us, not that
// the apps are gone. Stop early and leave those rows unmarked for a later run.
const MAX_CONSECUTIVE_FAILURES = 8;

type Pending = { id: string; store_id: string; last_country: string | null };

export async function GET(req: Request) {
  if (req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const limit = Math.min(Number(searchParams.get("limit")) || BATCH_SIZE, BATCH_SIZE);

  // Service role: market_app_contacts has RLS with no policies.
  const supabase = createAdminClient();

  const { data: pending, error } = await supabase
    .from("market_apps")
    .select("id, store_id, last_country")
    .eq("store", "android")
    .is("contact_fetched_at", null)
    .order("last_seen_at", { ascending: false })
    .limit(limit);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const queue = [...((pending ?? []) as Pending[])];
  const start = Date.now();
  let fetched = 0;
  let withEmail = 0;
  let failures = 0;
  let consecutiveFailures = 0;
  let throttled = false;

  async function worker() {
    while (queue.length > 0 && !throttled && Date.now() - start < TIME_BUDGET_MS) {
      const app = queue.shift()!;
      const contact = await fetchAndroidDeveloperContact(app.store_id, app.last_country ?? "US");

      if (!contact) {
        failures++;
        consecutiveFailures++;
        if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) { throttled = true; return; }
        // A lone failure is most likely a removed listing: mark it as attempted
        // so it doesn't sit at the front of the queue forever.
        await supabase.from("market_apps").update({ contact_fetched_at: new Date().toISOString() }).eq("id", app.id);
        continue;
      }
      consecutiveFailures = 0;

      const now = new Date().toISOString();
      const { error: upsertError } = await supabase.from("market_app_contacts").upsert(
        { market_app_id: app.id, email: contact.email, website: contact.website, privacy_policy: contact.privacyPolicy, fetched_at: now },
        { onConflict: "market_app_id" }
      );
      if (upsertError) { failures++; continue; }
      await supabase.from("market_apps").update({ contact_fetched_at: now }).eq("id", app.id);
      fetched++;
      if (contact.email) withEmail++;
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  return NextResponse.json({
    pendingInBatch: pending?.length ?? 0,
    fetched,
    withEmail,
    failures,
    throttled,
    elapsedMs: Date.now() - start,
  });
}
