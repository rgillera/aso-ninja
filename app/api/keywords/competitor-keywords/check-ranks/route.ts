import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/libs/supabase/server";
import { createAdminClient } from "@/libs/supabase/admin";
import { getWorkspacePlanState } from "@/features/subscription/actions";
import { isPlanAtLeast } from "@/features/subscription/planTiers";
import {
  computeCompetitorKeywords, parseCompetitorKeywordsParams, todayUtc, RANK_CHECK_MAX_TERMS,
} from "@/libs/competitor-keywords";

// "Check ranks" on the Competitor Gap tab's "Competitors target these"
// section: queues a rank check (an ordinary rank_refresh job, run by the
// store workers) for the strongest words competitors target that have no
// rank data yet. A check records every app in the store's results, so the
// words move into the ranked sections, or drop off the list when neither
// the app nor a competitor ranks (libs/competitor-keywords.ts), and aren't
// checked again for 7 days. That bounds the cost: at most the listed words
// per competitor set per week, RANK_CHECK_MAX_TERMS at a time.
//
// The server picks the words itself (the client can't name arbitrary terms
// to search), and it's Pro and above, like the tab and daily rank checks.

// Ahead of the daily rank jobs (1 for Pro and above, 0 for Free/Basic):
// someone is waiting on these.
const CHECK_PRIORITY = 2;

export type CheckRanksResult = { terms: string[] } | { error: string };
export type CheckRanksStatus = { pending: number };

// POST { workspaceId, storeId, store, country, competitorIds: string[] }
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null) as {
    workspaceId?: string; storeId?: string; store?: string; country?: string; competitorIds?: string[];
  } | null;
  const workspaceId = body?.workspaceId ?? "";
  const params = parseCompetitorKeywordsParams((name) => {
    if (name === "competitorIds") return (body?.competitorIds ?? []).join(",");
    const v = body?.[name as "storeId" | "store" | "country"];
    return typeof v === "string" ? v : null;
  });
  if (!workspaceId || !params) return NextResponse.json({ error: "Missing app or competitors." } satisfies CheckRanksResult, { status: 400 });

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in." } satisfies CheckRanksResult, { status: 401 });

  const planState = await getWorkspacePlanState(workspaceId);
  const planSlug = "error" in planState ? "free" : planState.plan.slug;
  if (!isPlanAtLeast(planSlug, "pro")) {
    return NextResponse.json({ error: "Checking ranks is a Pro feature." } satisfies CheckRanksResult, { status: 403 });
  }

  // The app must be in this workspace (RLS: only a member sees it), and only
  // its own active competitors are compared.
  const { data: app } = await supabase
    .from("apps")
    .select("id")
    .eq("workspace_id", workspaceId)
    .eq("store_id", params.storeId)
    .eq("store", params.store)
    .eq("status", "active")
    .limit(1)
    .maybeSingle();
  if (!app) return NextResponse.json({ error: "App not found." } satisfies CheckRanksResult, { status: 404 });
  const { data: competitorRows } = await supabase
    .from("app_competitors")
    .select("store_id")
    .eq("app_id", app.id)
    .eq("status", "active");
  const allowed = new Set((competitorRows ?? []).map((c) => c.store_id as string));
  const competitorIds = params.competitorIds.filter((id) => allowed.has(id));
  if (!competitorIds.length) return NextResponse.json({ error: "No competitors to compare." } satisfies CheckRanksResult, { status: 400 });

  const admin = createAdminClient();
  const gap = await computeCompetitorKeywords(supabase, admin, { ...params, competitorIds });
  const checking = new Set(gap.checking);
  const terms = gap.keywords
    .filter((k) => k.bucket === "unchecked" && !checking.has(k.term))
    .slice(0, RANK_CHECK_MAX_TERMS)
    .map((k) => k.term);
  if (!terms.length) return NextResponse.json({ terms } satisfies CheckRanksResult);

  const { error: insertError } = await admin
    .from("store_jobs")
    .upsert(
      terms.map((term) => ({ kind: "rank_refresh", term, store: params.store, country: params.country, priority: CHECK_PRIORITY })),
      { onConflict: "kind,term,store,country,run_date", ignoreDuplicates: true },
    );
  if (insertError) {
    console.error("[check-ranks] queue failed:", insertError.message);
    return NextResponse.json({ error: "Couldn't start the check. Try again." } satisfies CheckRanksResult, { status: 500 });
  }
  // A term already queued today (a Free/Basic workspace tracks it, say)
  // keeps its row: move it up so it runs with the rest.
  await admin
    .from("store_jobs")
    .update({ priority: CHECK_PRIORITY })
    .eq("kind", "rank_refresh")
    .eq("store", params.store)
    .eq("country", params.country)
    .eq("run_date", todayUtc())
    .eq("status", "queued")
    .lt("priority", CHECK_PRIORITY)
    .in("term", terms);

  return NextResponse.json({ terms } satisfies CheckRanksResult);
}

// GET ?store=ios&country=us&term=a&term=b: how many of these terms still
// have a rank check queued or running today. Polled while a check runs; much
// cheaper than reloading the whole gap (which fetches every listing).
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const store = searchParams.get("store") === "android" ? "android" : "ios";
  const country = (searchParams.get("country") ?? "us").toLowerCase();
  const terms = searchParams.getAll("term").slice(0, 50);
  if (!terms.length) return NextResponse.json({ pending: 0 } satisfies CheckRanksStatus);

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ pending: 0 } satisfies CheckRanksStatus, { status: 401 });

  const { count } = await createAdminClient()
    .from("store_jobs")
    .select("id", { count: "exact", head: true })
    .eq("kind", "rank_refresh")
    .eq("store", store)
    .eq("country", country)
    .eq("run_date", todayUtc())
    .in("status", ["queued", "running"])
    .in("term", terms);
  return NextResponse.json({ pending: count ?? 0 } satisfies CheckRanksStatus);
}
