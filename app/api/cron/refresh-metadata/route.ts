import { NextResponse } from "next/server";
import { createAdminClient } from "@/libs/supabase/admin";
import { refreshListingMetadata, type MetadataListing } from "@/libs/jobs/metadata-refresh";

// The store workers (worker/index.ts, metadata_refresh jobs) take every stale
// listing once a day, so this route is no longer scheduled in vercel.json; it
// stays for manual runs or if the workers are down.
//
// Vercel: 300s on Pro, 60s on Hobby — same cap as refresh-keywords. iOS calls
// are serialized 3.5s apart via enqueueAppleRequest, so 60 listings is what
// fits in one run (200 used to get the run killed partway). Run it again for
// more: listings beyond the limit are still "missing today's snapshot" on
// the next run, since stale_metadata_apps always re-evaluates from scratch,
// and once every listing has one a run returns right away. See that
// function's migrations for why the staleness + plan filtering happens in
// SQL rather than after an app-side `.limit()`.
export const maxDuration = 300;
const BATCH_LIMIT = 60;

// Timeline (and the history it's built from) is a Pro feature — apps
// belonging to workspaces below that plan are never fetched or recorded,
// same gate as the live /api/metadata/timeline route.
export async function GET(req: Request) {
  if (req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = createAdminClient();
  const today = new Date().toISOString().slice(0, 10);

  const { data: eligible, error: staleError } = await supabase.rpc("stale_metadata_apps", {
    p_today: today,
    p_limit: BATCH_LIMIT,
  });

  if (staleError) return NextResponse.json({ error: staleError.message }, { status: 500 });
  if (!eligible?.length) return NextResponse.json({ recorded: 0, message: "No Pro apps pending today's snapshot" });

  let recorded = 0;
  let failed = 0;
  let removed = 0;

  for (const listing of eligible as MetadataListing[]) {
    const result = await refreshListingMetadata(supabase, listing);
    if (result === "ok") recorded++;
    else if (result === "removed") removed++;
    else failed++;
  }

  return NextResponse.json({
    recorded,
    failed,
    removed,
    eligible: eligible.length,
  });
}
