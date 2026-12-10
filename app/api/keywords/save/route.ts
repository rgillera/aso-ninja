import { NextRequest, NextResponse, after } from "next/server";
import { createClient } from "@/libs/supabase/server";
import { normalizeTerm } from "@/libs/keyword-term";
import { resolveAppId } from "@/libs/resolve-app";
import { trackCurrentUserEvent } from "@/libs/analytics/events";

type MetricsMap = Record<string, {
  volume: number; diff: number; chance: number;
  opportunity: number | null; relevancy: number | null; rank: number | null;
  results?: number | null;
}>;

// POST /api/keywords/save
// Body: { terms, workspaceId, metrics?, appId?, bundleId?, storeId?, appName?, iconUrl?, store?, country? }
export async function POST(request: NextRequest) {
  const body = await request.json();
  const { terms, workspaceId, metrics, appId: clientAppId, bundleId, storeId, appName, iconUrl, store, country } = body as {
    terms: string[];
    workspaceId: string;
    metrics?: MetricsMap;
    appId?: string;
    bundleId?: string;
    storeId?: string;
    appName?: string;
    iconUrl?: string;
    store?: string;
    country?: string;
  };

  if (!terms?.length || !workspaceId) {
    return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
  }

  const supabase = await createClient();

  // 1. Resolve appId (see libs/resolve-app.ts). A rejected upsert (the plan's
  // app limit) stops the request before any keyword quota is spent.
  const resolved = await resolveAppId(supabase, workspaceId, { appId: clientAppId, bundleId, storeId, appName, iconUrl, store, country });
  if (resolved.error) return NextResponse.json({ error: resolved.error }, { status: 403 });
  const appId = resolved.appId;

  // 2. Upsert keyword terms
  const normalised = [...new Set(terms.map(normalizeTerm).filter(Boolean))];
  if (!normalised.length) return NextResponse.json({ appId });
  // metrics is keyed by the client's terms, which may predate normalizeTerm.
  const metricsByTerm = new Map(Object.entries(metrics ?? {}).map(([t, m]) => [normalizeTerm(t), m]));

  // DO UPDATE (the default, vs ignoreDuplicates' DO NOTHING) makes every row
  // come back from a single atomic upsert — same TOCTOU race as the apps
  // resolution above otherwise applies when two concurrent saves touch the
  // same term (e.g. it appears in two suggestion sections clicked close
  // together).
  const { data: keywordRows, error: kwErr } = await supabase
    .from("keywords")
    .upsert(
      normalised.map((term) => ({ workspace_id: workspaceId, term })),
      { onConflict: "workspace_id,term" }
    )
    .select("id, term");

  // A rejected upsert here (e.g. the workspace's plan keyword limit trigger)
  // must be surfaced as an error — otherwise the client's optimistically
  // added row (already in UI state before this response comes back) never
  // gets rolled back, since a 200 with no `error` field looks like success.
  if (kwErr) return NextResponse.json({ error: kwErr.message }, { status: 403 });
  if (!keywordRows?.length) return NextResponse.json({ appId });

  // 3. Link all keywords to the app
  if (appId) {
    // With ignoreDuplicates only newly linked rows come back, so the
    // reserve-then-save pair of calls per add counts each keyword once.
    // The plan keyword limit is checked on this insert (keywords count per
    // app), so a rejection has to reach the client like the one above.
    const { data: linked, error: linkErr } = await supabase
      .from("app_keywords")
      .upsert(
        keywordRows.map((kw) => ({ app_id: appId!, keyword_id: kw.id })),
        { onConflict: "app_id,keyword_id", ignoreDuplicates: true }
      )
      .select("keyword_id");
    if (linkErr) return NextResponse.json({ error: linkErr.message }, { status: 403 });
    if (linked?.length) {
      const count = linked.length;
      after(() => trackCurrentUserEvent("Keywords Added", { count, store: store ?? null }));
    }

    // 4. Persist metrics so initial page load skips recomputing
    if (metrics) {
      const metricsRows = keywordRows
        .filter((kw) => metricsByTerm.get(kw.term))
        .map((kw) => {
          const m = metricsByTerm.get(kw.term)!;
          return {
            app_id:      appId!,
            keyword_id:  kw.id,
            volume:      m.volume,
            diff:        m.diff,
            chance:      m.chance,
            // Coalesced rather than passed through raw: keyword_metrics.relevancy/
            // opportunity are `not null default 0`, so a plan that leaves these
            // null (below Pro, or fast-mode — see app/api/keywords/metrics/route.ts)
            // would otherwise fail this whole batched upsert with a NOT NULL
            // violation — silently, since the error isn't checked — and take
            // every other keyword in the same save call down with it.
            opportunity: m.opportunity ?? 0,
            relevancy:   m.relevancy ?? 0,
            // Marks whether this row was actually scored (vs. left at the
            // NOT NULL default above). Every row in this array must carry the
            // same keys — PostgREST rejects a bulk upsert otherwise ("All
            // object keys must match") — so this stays unconditional rather
            // than a term-by-term conditional spread.
            relevancy_scored: m.relevancy !== null && m.relevancy !== undefined,
            rank:        m.rank ?? null,
            results:     m.results ?? null,
            updated_at:  new Date().toISOString(),
          };
        });

      if (metricsRows.length) {
        await supabase
          .from("keyword_metrics")
          .upsert(metricsRows, { onConflict: "app_id,keyword_id" });
      }
    }
  }

  return NextResponse.json({ appId });
}
