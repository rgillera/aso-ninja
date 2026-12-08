import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/libs/supabase/server";
import { createAdminClient } from "@/libs/supabase/admin";
import { getWorkspacePlanState } from "@/features/subscription/actions";
import { isPlanAtLeast } from "@/features/subscription/planTiers";
import { loadRankChangeApp, analyzeRankChange } from "@/libs/keyword-rank-change";

export type { RankChangeResult, RankChangeSignal } from "@/libs/keyword-rank-change";

// GET /api/keywords/rank-change?appId=...&term=...
//
// "What changed" on the keyword side pane's Performance tab: the biggest
// rank move in the last 30 days and what happened around it. See
// libs/keyword-rank-change.ts. Pro and up, same as the Metadata Timeline and
// the Inspector it draws on.
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const appId = searchParams.get("appId") ?? "";
  const term = (searchParams.get("term") ?? "").trim().slice(0, 100);
  if (!appId || !term) return NextResponse.json({ error: "appId and term are required" }, { status: 400 });

  const supabase = (await createClient()) as unknown as SupabaseClient;
  const app = await loadRankChangeApp(supabase, appId);
  if (!app) return NextResponse.json({ error: "App not found" }, { status: 404 });

  const planState = await getWorkspacePlanState(app.workspaceId);
  const planSlug = planState && !("error" in planState) ? planState.plan.slug : "free";
  if (!isPlanAtLeast(planSlug, "pro")) return NextResponse.json({ error: "Pro feature" }, { status: 403 });

  try {
    return NextResponse.json(await analyzeRankChange(supabase, createAdminClient(), app, term));
  } catch (e) {
    console.error("rank-change failed", e);
    return NextResponse.json({ error: "Couldn't load rank changes" }, { status: 500 });
  }
}
