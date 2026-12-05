import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { buildCombos, crawlCombo, type Combo } from "@/libs/jobs/market-crawl";

// The store worker now crawls every combo daily as market_chart jobs
// (worker/index.ts); this route is no longer scheduled in vercel.json and is
// kept for manual runs. Crawl logic lives in libs/jobs/market-crawl.ts.
export const maxDuration = 60;
const TIME_BUDGET_MS = 45_000; // leaves ~15s buffer under the 60s hard cap
// Combos fetched at once. Kept modest so Apple's lookup API and Play don't
// start throttling (itunesFetch already backs off on 429/503).
const CONCURRENCY = 6;

export async function GET(req: Request) {
  if (req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Optional cap for manual/test invocations, on top of the time budget —
  // the real cron trigger never sets this.
  const { searchParams } = new URL(req.url);
  const maxCombos = Number(searchParams.get("maxCombos")) || Infinity;

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  );

  const combos = buildCombos();

  const { data: state } = await supabase.from("market_crawl_state").select("cursor").eq("id", 1).single();
  const startCursor = state?.cursor ?? 0;

  const start = Date.now();
  let processed = 0;
  let failures = 0;
  let rowsUpserted = 0;
  const failed: string[] = [];
  const label = (c: Combo) => `${c.store}/${c.chart}/${c.category ?? "all"}`;

  // Each combo is mostly waiting on Apple/Google, so a few run at once.
  // Workers claim combos strictly in cursor order and only stop claiming at
  // the time budget (in-flight ones still finish), so everything before the
  // new cursor has been attempted and nothing is skipped.
  async function worker() {
    while (processed < maxCombos && processed < combos.length && Date.now() - start < TIME_BUDGET_MS) {
      const combo = combos[(startCursor + processed) % combos.length];
      processed++;

      const result = await crawlCombo(supabase, combo);
      if ("error" in result) { failures++; failed.push(`${label(combo)}${result.error.startsWith("db") ? ` (${result.error})` : ""}`); continue; }
      rowsUpserted += result.rows;
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  const newCursor = (startCursor + processed) % combos.length;
  await supabase.from("market_crawl_state").update({ cursor: newCursor, updated_at: new Date().toISOString() }).eq("id", 1);

  return NextResponse.json({
    processed,
    failures,
    rowsUpserted,
    failed,
    cursor: { from: startCursor, to: newCursor, totalCombos: combos.length },
  });
}
