import { NextResponse } from "next/server";
import { createAdminClient } from "@/libs/supabase/admin";
import { fetchAndSaveContact, markContactAttempted, type PendingContactApp } from "@/libs/jobs/market-contact";

// Backfills developer contact info (email, website, privacy policy) for
// Android market_apps. The chart crawl's list() call doesn't return these, and
// one app() call per app won't fit in that crawl's time budget, so this runs
// separately and works through the pending rows a batch at a time.
// iOS is skipped: Apple doesn't expose developer emails anywhere.
// The store worker now does this continuously as market_contact jobs
// (worker/index.ts); this route is no longer scheduled in vercel.json and is
// kept for manual runs.
export const maxDuration = 60;
const TIME_BUDGET_MS = 45_000;
const BATCH_SIZE = 400; // upper bound per run; the time budget usually stops it first
const CONCURRENCY = 4; // low on purpose, to stay under Play's scraping rate limits
// A run of consecutive failures usually means Play is throttling us, not that
// the apps are gone. Stop early and leave those rows unmarked for a later run.
const MAX_CONSECUTIVE_FAILURES = 8;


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

  const queue = [...((pending ?? []) as PendingContactApp[])];
  const start = Date.now();
  let fetched = 0;
  let withEmail = 0;
  let failures = 0;
  let consecutiveFailures = 0;
  let throttled = false;

  async function worker() {
    while (queue.length > 0 && !throttled && Date.now() - start < TIME_BUDGET_MS) {
      const app = queue.shift()!;
      const result = await fetchAndSaveContact(supabase, app);

      if (result.status === "missing") {
        failures++;
        consecutiveFailures++;
        if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) { throttled = true; return; }
        // A lone failure is most likely a removed listing: mark it as attempted
        // so it doesn't sit at the front of the queue forever.
        await markContactAttempted(supabase, app.id);
        continue;
      }
      consecutiveFailures = 0;
      if (result.status === "failed") { failures++; continue; }
      fetched++;
      if (result.hasEmail) withEmail++;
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
