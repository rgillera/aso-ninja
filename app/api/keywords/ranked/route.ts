import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/libs/supabase/server";
import { normalizeTerm } from "@/libs/keyword-term";

export type RankedKeyword = {
  term: string;
  volume: number | null;
  rank: number;
  rankDate: string;
  prevRank: number | null;
  prevDate: string | null;
};

export type RankedHistoryPoint = {
  date: string;
  count: number;
};

export type RankedKeywordsResult = {
  keywords: RankedKeyword[];
  history: RankedHistoryPoint[];
};

// GET /api/keywords/ranked?storeId=123456&store=ios&country=us
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const storeId = searchParams.get("storeId") ?? "";
  const store   = searchParams.get("store") ?? "ios";
  const country = (searchParams.get("country") ?? "us").toLowerCase();

  if (!storeId) return NextResponse.json({ keywords: [], history: [] });

  const supabase = await createClient();

  // Rolled up in Postgres and returned as one jsonb value (see
  // 20261007000003_keyword_ranked_summary_rpc.sql): pulling every rank row
  // here got silently cut off at PostgREST's 1000-row cap regardless of
  // .limit(), dropping keywords late in the alphabet and undercounting the
  // chart.
  const { data } = await supabase.rpc("keyword_ranked_summary", {
    p_app_id: storeId, p_store: store, p_country: country,
  });

  return NextResponse.json({
    keywords: data?.keywords ?? [],
    history: data?.history ?? [],
  } satisfies RankedKeywordsResult);
}

// POST /api/keywords/ranked
// body: { storeId, store, country, terms: string[] }
// The "Ranked Over Time" history for just these keywords (an open keyword
// list). POST so a long list doesn't overflow the query string.
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => ({}))) as {
    storeId?: unknown; store?: unknown; country?: unknown; terms?: unknown;
  };
  const storeId = typeof body.storeId === "string" ? body.storeId : "";
  const store   = typeof body.store === "string" && body.store ? body.store : "ios";
  const country = (typeof body.country === "string" && body.country ? body.country : "us").toLowerCase();
  const terms = [...new Set(
    (Array.isArray(body.terms) ? body.terms : [])
      .filter((t): t is string => typeof t === "string")
      .map(normalizeTerm)
      .filter(Boolean)
  )];
  if (!storeId || !terms.length) return NextResponse.json({ history: [] });

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("keyword_ranked_history_for_terms", {
    p_app_id: storeId, p_store: store, p_country: country, p_terms: terms,
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ history: (data ?? []) as RankedHistoryPoint[] });
}
