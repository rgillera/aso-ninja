import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/libs/supabase/server";
import { inspectorPlanFor } from "@/features/aso/keywords/inspector/serverAccess";
import { isPlanAtLeast } from "@/features/subscription/planTiers";
import { readKeywordSignals, type KeywordSignals } from "@/libs/keyword-signals";

// GET /api/keywords/signals?workspaceId=...&store=...&country=...&terms=a,b[&storeId=...]
// storeId: the tracking app, left out of its own Beatable count.
// Beatable spots for keywords added this session (the list route
// covers the ones loaded with the page). Pro and up, like the list route;
// the workspace only counts if the user is a member of it (inspectorPlanFor).
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const workspaceId = searchParams.get("workspaceId") ?? "";
  const store = searchParams.get("store") === "android" ? "android" : "ios";
  const country = (searchParams.get("country") ?? "us").toLowerCase();
  const storeId = searchParams.get("storeId") ?? undefined;
  const terms = (searchParams.get("terms") ?? "").split(",").map((t) => decodeURIComponent(t.trim())).filter(Boolean).slice(0, 500);
  if (!terms.length) return NextResponse.json({});

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const plan = await inspectorPlanFor(supabase, user.id, workspaceId);
  if (!plan || !isPlanAtLeast(plan, "pro")) return NextResponse.json({});

  const signals = await readKeywordSignals(supabase, terms, store, country, storeId);
  const out: Record<string, KeywordSignals> = {};
  for (const term of terms) {
    const s = signals.get(term.toLowerCase().trim());
    if (s) out[term] = s;
  }
  return NextResponse.json(out);
}
