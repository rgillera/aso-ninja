import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/libs/supabase/server";
import {
  computeCompetitorKeywords, parseCompetitorKeywordsParams, EMPTY_COMPETITOR_KEYWORDS,
} from "@/libs/competitor-keywords";

export type {
  GapBucket, CompetitorRank, CompetitorKeyword, CompetitorKeywordsResult,
} from "@/libs/competitor-keywords";

// GET /api/keywords/competitor-keywords?storeId=X&competitorIds=id1,id2,...&country=us&store=ios|android
// See libs/competitor-keywords.ts.
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const params = parseCompetitorKeywordsParams((name) => searchParams.get(name));
  if (!params) return NextResponse.json(EMPTY_COMPETITOR_KEYWORDS);
  const result = await computeCompetitorKeywords(await createClient(), params);
  return NextResponse.json(result);
}
