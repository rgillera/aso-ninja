import type { SupabaseClient } from "@supabase/supabase-js";
import { findRankIdx, computeChance } from "@/libs/keyword-rank-match";
import { recomputeOpportunity } from "@/libs/keyword-volume";

// Shared by every writer of a tracked keyword_metrics row: the store worker's
// daily refresh (libs/jobs/refresh-keyword.ts, also the admin force refresh),
// a live check (libs/keyword-core-metrics.ts), the Keyword Inspector
// (app/api/keywords/inspect) and the iPad rank patch (libs/store/ipad-only.ts).
// Each decides which fields it owns (only the daily refresh moves rank for
// every app, since it also sends the rank-change pushes); the math here is
// what keeps them from drifting apart. No Next.js imports: the worker
// bundles this.

type OpportunityRow = { relevancy: number | null; relevancy_scored: boolean | null; opportunity: number | null };

// 1-based rank of an app in a store's result list, or null if it isn't there.
// Store id first, name as fallback (see findRankIdx).
export function rankInResults(
  names: string[], ids: (string | number | null | undefined)[] | undefined,
  app: { name: string; store_id?: string | number | null },
): number | null {
  const idx = findRankIdx(names, app.name, ids, app.store_id == null ? null : String(app.store_id));
  return idx >= 0 ? idx + 1 : null;
}

// Chance and opportunity for one row from its rank and the keyword's volume
// and difficulty. restricted (the store hides this term's results, see
// isRestrictedSearch) scores Chance 0. Opportunity is recomputed from the
// stored relevancy, never re-scored: no AI cost, and a refresh can't clobber
// a Gemini-scored relevancy.
export function scoreTrackedRow(
  row: OpportunityRow,
  { rank, volume, diff, restricted = false }: { rank: number | null; volume: number; diff: number; restricted?: boolean },
) {
  const chance = computeChance(diff, rank, restricted);
  return { chance, opportunity: recomputeOpportunity(row, volume, chance) };
}

// keywords.status stays active while any app tracks the term, so it can't
// tell that one app's link is frozen (over its plan's keyword limit). Drops
// those (app_id, keyword_id) pairs; their rows are left as they are.
export async function dropFrozenLinks<T extends { app_id: string; keyword_id: string }>(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: SupabaseClient<any, any, any>, rows: T[],
): Promise<T[]> {
  if (!rows.length) return rows;
  const { data } = await client
    .from("app_keywords")
    .select("app_id, keyword_id")
    .eq("status", "frozen")
    .in("app_id", [...new Set(rows.map((r) => r.app_id))])
    .in("keyword_id", [...new Set(rows.map((r) => r.keyword_id))]);
  const frozen = new Set(((data ?? []) as { app_id: string; keyword_id: string }[]).map((l) => `${l.app_id}:${l.keyword_id}`));
  return rows.filter((r) => !frozen.has(`${r.app_id}:${r.keyword_id}`));
}
