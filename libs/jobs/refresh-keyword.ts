import { createAdminClient } from "@/libs/supabase/admin";
import { appleSearchFetch } from "@/libs/store/apple-search";
import { findRankIdx, computeChance } from "@/libs/keyword-rank-match";
import { isRestrictedSearch } from "@/libs/keyword-restricted";
import { computeIosVolumeAndDiff, computeAndroidTitleVolume, difficultyFromRatings } from "@/libs/keyword-volume";
import { resolveIosVolume, resolveAndroidVolume } from "@/libs/keyword-autocomplete";
import { recomputeOpportunity } from "@/libs/keyword-volume";
import { getWebPushClient } from "@/libs/webpush";
import { searchIosLive } from "@/libs/store/ios-search";
import { persistIpadRank } from "@/libs/store/ipad-rank";
import { playLang } from "@/libs/store/play-language";
import { writeKeywordSignals, signalAppsFromIos, signalAppsFromAndroid } from "@/libs/keyword-signals";
import type { RawIosApp } from "@/libs/store/ios-search";

// One tracked keyword's daily refresh (rank + volume + diff for every app
// tracking it), shared by the Vercel cron (app/api/cron/refresh-keywords) and
// the store worker (worker/). No Next.js imports anywhere in this file's
// import graph: the worker bundles it with esbuild and runs it on plain Node.

type RawApp = RawIosApp;
type AdminClient = ReturnType<typeof createAdminClient>;

// One entry per keyword whose rank moved enough to be worth a push — fed to
// notifyRankChanges() once the whole run (cron or worker batch) is done, so a user tracking
// many keywords gets a single digest push, not one per keyword.
export type SignificantChange = { appId: string; appName: string; term: string; previousRank: number; rank: number };

// A change is only "significant" when we have two real ranks to compare —
// first-appearance (previousRank null) and dropping out of results entirely
// (rank null) are common noise, not the kind of move worth waking someone
// up for. Otherwise: a >=5 spot swing, or crossing the top-10 boundary
// either direction, mirrors the threshold discussed for the (shelved) email
// digest — big enough to matter, not so sensitive it fires daily.
export function isSignificantRankChange(previousRank: number | null, rank: number | null): boolean {
  if (previousRank === null || rank === null) return false;
  if (Math.abs(previousRank - rank) >= 5) return true;
  return (previousRank > 10 && rank <= 10) || (previousRank <= 10 && rank > 10);
}

// Network blips (a connection to Apple or Play timing out or being reset)
// are retried on the spot, twice, a few seconds apart, before the keyword
// counts as failed. HTTP errors are not retried here: those are answers, not
// blips, and a 403 has its own pause in the caller.
const QUICK_RETRY_DELAYS_MS = [2_000, 5_000];
const TRANSIENT_CODES = new Set([
  "ETIMEDOUT", "ECONNRESET", "ECONNREFUSED", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH", "EPIPE",
  "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "UND_ERR_SOCKET",
]);

// fetch() wraps the socket error ("fetch failed", cause.code), sometimes in
// an AggregateError (one per address tried); got-based scrapers set code on
// the error itself.
function transientCode(err: unknown, depth = 0): string | null {
  if (!err || typeof err !== "object" || depth > 3) return null;
  const e = err as { code?: unknown; cause?: unknown; errors?: unknown[] };
  if (typeof e.code === "string" && TRANSIENT_CODES.has(e.code)) return e.code;
  for (const inner of [e.cause, ...(Array.isArray(e.errors) ? e.errors : [])]) {
    const code = transientCode(inner, depth + 1);
    if (code) return code;
  }
  return null;
}

export async function withQuickRetry<T>(label: string, fn: () => Promise<T>, delays = QUICK_RETRY_DELAYS_MS): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const code = transientCode(err);
      if (!code || attempt >= delays.length) throw err;
      console.warn(`[refresh] ${label}: ${code}, retrying in ${delays[attempt] / 1000}s`);
      await new Promise((r) => setTimeout(r, delays[attempt]));
    }
  }
}

// Backs a chronically-failing term off (see the migration adding this RPC
// for why) instead of letting it hammer the same broken query every run.
// Best-effort — a failure to log the failure must not fail the refresh
// itself.
export async function recordCheckFailure(supabase: AdminClient, term: string, store: string, country: string) {
  await supabase.rpc("record_keyword_refresh_failure", { p_term: term, p_store: store, p_country: country }).then(() => {}, () => {});
}

// Clears any backoff state on an actual success, so a term that recovers
// goes straight back to the normal monthly/weekly cadence instead of
// serving out a backoff window it no longer needs.
export async function clearCheckFailure(supabase: AdminClient, term: string, store: string, country: string) {
  await supabase.from("keyword_refresh_failures").delete().eq("term", term).eq("store", store).eq("country", country).then(() => {}, () => {});
}

// Refreshes rank + chance + volume + diff for every app already tracking
// `term` in this store/country, using the result names, volume and diff this
// run just computed — no extra network calls. Opportunity is recomputed from
// the stored relevancy (same formula as the metrics route), never re-scored;
// relevancy is left alone (no AI cost) so this stays a pure DB read +
// in-memory match + DB write. Diff used to be left alone too, which froze it
// at its value from the day the keyword was added (and chance with it, which
// is computed from diff), while Keyword Inspector showed today's. Volume has to be written here:
// this upsert bumps updated_at, which keeps the metrics route's 7-day cache
// fresh forever for a tracked keyword, so without it keyword_metrics.volume
// would stay frozen at whatever it was when the keyword was first added.
// Same matching logic same matching logic (findRankIdx) the live /api/keywords/metrics
// route uses, closing the staleness gap between keyword_metrics.rank and
// keyword_rankings_history.position from up to 7 days down to ~1 day.
async function refreshKeywordMetrics(
  // diff: null when this run couldn't measure it (see the Android caller), so
  // the stored value is kept rather than overwritten with a bogus one.
  supabase: AdminClient, term: string, store: string, country: string, volume: number, diff: number | null, names: string[],
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ids: any[],
  changes: SignificantChange[]
) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: allRows } = await (supabase as any)
    .from("keyword_metrics")
    .select("app_id, keyword_id, diff, rank, relevancy, relevancy_scored, opportunity, apps!inner(name, store, country, store_id, icon_url, ipad_only), keywords!inner(term, status)")
    .eq("keywords.term", term)
    .eq("keywords.status", "active")
    .eq("apps.status", "active")
    .eq("apps.store", store)
    .eq("apps.country", country.toUpperCase());

  if (!allRows?.length) return;

  // keywords.status is active while any app tracks the term actively, so it
  // can't tell that this particular app's link is paused over the plan's
  // keyword limit (keywords count per app). Skip those pairs.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: frozenLinks } = await (supabase as any)
    .from("app_keywords")
    .select("app_id, keyword_id")
    .eq("status", "frozen")
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .in("app_id", [...new Set((allRows as any[]).map((r) => r.app_id))])
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .in("keyword_id", [...new Set((allRows as any[]).map((r) => r.keyword_id))]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const frozen = new Set(((frozenLinks ?? []) as any[]).map((l) => `${l.app_id}:${l.keyword_id}`));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows = (allRows as any[]).filter((r) => !frozen.has(`${r.app_id}:${r.keyword_id}`));
  if (!rows.length) return;

  // names is the whole result list, so its length is the results count. A
  // restricted term (store hides its results) scores Chance 0, and the daily
  // run is also what clears that once the store shows results again.
  const results = names.length;
  const restricted = isRestrictedSearch(results, volume);

  // iPad-only apps are never in the iPhone results above — rank them from one
  // extra iPad search, paid only when some iPad-only app tracks this term. A
  // failed or rate-limited iPad search leaves their rows untouched.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ipadRows = (rows as any[]).filter((row) => store === "ios" && row.apps.ipad_only === true);
  const ipadSearch = ipadRows.length ? await searchIosLive(term, country, "ipad") : null;
  const ipadApps = Array.isArray(ipadSearch) ? ipadSearch : null;
  const ipadRanks = new Map<string, number | null>();
  if (ipadApps) {
    for (const row of ipadRows) {
      ipadRanks.set(row.app_id, await persistIpadRank(supabase, {
        term, country, storeId: row.apps.store_id, appName: row.apps.name, appIcon: row.apps.icon_url,
      }, ipadApps));
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const updates = (rows as any[]).filter((row) => !ipadRows.includes(row) || ipadRanks.has(row.app_id)).map((row) => {
    const rankIdx = findRankIdx(names, row.apps.name, ids, row.apps.store_id);
    const rank    = ipadRanks.has(row.app_id) ? ipadRanks.get(row.app_id) ?? null : rankIdx >= 0 ? rankIdx + 1 : null;
    const rowDiff = diff ?? row.diff ?? 0;
    const chance  = computeChance(rowDiff, rank, restricted);

    if (isSignificantRankChange(row.rank, rank)) {
      changes.push({ appId: row.app_id, appName: row.apps.name, term, previousRank: row.rank, rank: rank! });
    }

    const opportunity = recomputeOpportunity(row, volume, chance);
    return { app_id: row.app_id, keyword_id: row.keyword_id, rank, chance, volume, diff: rowDiff, opportunity, results, updated_at: new Date().toISOString() };
  });

  if (updates.length) await supabase.from("keyword_metrics").upsert(updates, { onConflict: "app_id,keyword_id" });

  // A tracked app missing from today's results gets the same "checked, not
  // found" marker (null position) the live search writes. Without it the
  // history only has rows for days the app ranked, so Performance (which
  // reads the latest history date) kept showing an old rank and its date
  // (e.g. "#5 Nov 25") long after the app had dropped out. Insert-only, so
  // a real rank stored today by a live search is never overwritten. iPad-only
  // apps are left out: persistIpadRank already wrote theirs.
  const today = new Date().toISOString().split("T")[0];
  const markers = updates
    .filter((u) => u.rank === null && !ipadRanks.has(u.app_id))
    .map((u) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const row = (rows as any[]).find((r) => r.app_id === u.app_id && r.keyword_id === u.keyword_id);
      return {
        keyword: term, store, country: country.toLowerCase(), recorded_on: today, position: null,
        app_id: String(row.apps.store_id), app_name: row.apps.name ?? "", app_icon: row.apps.icon_url ?? "",
      };
    })
    .filter((m) => m.app_id && m.app_id !== "null");
  // Two workspaces can track the same app: one marker per app_id.
  const uniqueMarkers = [...new Map(markers.map((m) => [m.app_id, m])).values()];
  if (uniqueMarkers.length) {
    await supabase.from("keyword_rankings_history")
      .upsert(uniqueMarkers, { onConflict: "keyword,store,country,recorded_on,app_id", ignoreDuplicates: true });
  }
}

// Sends exactly one push per user for the whole cron run, covering every
// significant change across every app they've individually opted into via
// push_app_subscriptions — never one push per keyword (see
// isSignificantRankChange's comment for why that matters: this is the same
// "digest, not per-event" reasoning that ruled out per-event email for the
// same feature) and never for an app they haven't turned alerts on for
// (see features/mobile/NotificationSettingsList.tsx).
export async function notifyRankChanges(supabase: AdminClient, changes: SignificantChange[]) {
  if (!changes.length) return;

  const appIds = [...new Set(changes.map((c) => c.appId))];
  const { data: appSubs } = await supabase
    .from("push_app_subscriptions")
    .select("user_id, app_id")
    .in("app_id", appIds);
  if (!appSubs?.length) return;

  const { data: subs } = await supabase
    .from("push_subscriptions")
    .select("id, user_id, endpoint, p256dh, auth_key")
    .in("user_id", [...new Set(appSubs.map((s) => s.user_id))]);
  if (!subs?.length) return;

  const appIdsByUser = new Map<string, Set<string>>();
  for (const appSub of appSubs) {
    const set = appIdsByUser.get(appSub.user_id) ?? new Set<string>();
    set.add(appSub.app_id);
    appIdsByUser.set(appSub.user_id, set);
  }

  const changesByUser = new Map<string, SignificantChange[]>();
  for (const [userId, enabledAppIds] of appIdsByUser) {
    const userChanges = changes.filter((c) => enabledAppIds.has(c.appId));
    if (userChanges.length) changesByUser.set(userId, userChanges);
  }

  const webpush = getWebPushClient();

  for (const sub of subs) {
    const userChanges = changesByUser.get(sub.user_id);
    if (!userChanges?.length) continue;

    const [first] = userChanges;
    const body = userChanges.length === 1
      ? `"${first.term}" moved from #${first.previousRank} to #${first.rank} for ${first.appName}`
      : `${userChanges.length} keyword rank changes today, including "${first.term}" (#${first.previousRank} → #${first.rank})`;

    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth_key } },
        JSON.stringify({ title: "Ranking changes", body, url: "/mobile" })
      );
    } catch (err) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const statusCode = (err as any)?.statusCode;
      if (statusCode === 404 || statusCode === 410) {
        await supabase.from("push_subscriptions").delete().eq("id", sub.id);
      }
    }
  }
}

export type RefreshOutcome = "ok" | "failed" | "rate_limited";

// "rate_limited" is Apple's per-IP 403, not this term's fault, so it isn't
// recorded as a failure: the caller pauses its iOS requests and retries later.
// Any other failure is recorded (backoff) and returns "failed".
export async function refreshKeyword(
  supabase: AdminClient,
  { term, store, country }: { term: string; store: string; country: string },
  changes: SignificantChange[],
): Promise<RefreshOutcome> {
  const today = new Date().toISOString().split("T")[0];

  try {
    if (store === "ios") {
      const url = `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&entity=software&limit=200&country=${country}`;
      // Direct, never via the workers: on the worker this is its own (low
      // priority) queue, and the Vercel cron is the fallback for when the
      // workers are down, so it mustn't depend on them.
      const res = await withQuickRetry(`ios "${term}" (${country})`, () => appleSearchFetch(url, { useWorkers: false }));

      if (!res.ok) {
        if (res.status === 403) return "rate_limited";
        console.warn(`[refresh] ios "${term}" (${country}) failed: Apple HTTP ${res.status}`);
        await recordCheckFailure(supabase, term, store, country);
        return "failed";
      }

      const json = await res.json();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const apps: RawApp[] = (json.results ?? []).map((a: any) => ({
        trackId: a.trackId ?? 0,
        trackName: a.trackName ?? "",
        userRatingCount: a.userRatingCount ?? 0,
        artworkUrl: a.artworkUrl512 ?? a.artworkUrl100 ?? "",
        averageUserRating: typeof a.averageUserRating === "number" ? a.averageUserRating : null,
        currentVersionReleaseDate: a.currentVersionReleaseDate ?? null,
      }));

      const { volume: ratingVolume, diff } = computeIosVolumeAndDiff(apps, term);
      // Autocomplete popularity when available; rating-count estimate otherwise
      // (unsupported country, Apple hints error) — see libs/keyword-autocomplete.ts.
      const volume = await resolveIosVolume(supabase, term, country, ratingVolume, { apps });

      await supabase.from("keyword_volume_history").upsert(
        { term, store: "ios", country, score: volume, diff, raw_apps: apps, recorded_on: today },
        { onConflict: "term,store,country,recorded_on" }
      );

      if (apps.length) {
        await supabase.from("keyword_rankings_history").upsert(
          apps.map((a, i) => ({
            keyword: term, store: "ios", country, recorded_on: today,
            position: i + 1, app_id: String(a.trackId || a.trackName),
            app_name: a.trackName, app_icon: a.artworkUrl,
          })),
          { onConflict: "keyword,store,country,recorded_on,app_id" }
        );
      }

      // Beatable spots, from this search (and the rank history just written).
      await writeKeywordSignals(supabase, { term, store: "ios", country, top: signalAppsFromIos(apps) });

      // No results means no top-5 ratings to score diff from.
      await refreshKeywordMetrics(supabase, term, "ios", country, volume, apps.length ? diff : null, apps.map((a) => a.trackName), apps.map((a) => a.trackId), changes);
      await clearCheckFailure(supabase, term, store, country);
      return "ok";
    } else if (store === "android") {
      const gplay = await import("google-play-scraper");
      const api   = (gplay.default ?? gplay) as any; // eslint-disable-line @typescript-eslint/no-explicit-any

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const apps: any[] = await withQuickRetry(`android "${term}" (${country})`, () =>
        api.search({ term, country: country.toLowerCase(), lang: playLang(country), num: 250 })
      );

      // Play suggest popularity (letter-by-letter, same walk as iOS), with the
      // title-match/result-count estimate as fallback — see libs/keyword-autocomplete.ts.
      const volume = await resolveAndroidVolume(supabase, term, country, computeAndroidTitleVolume(apps, term));

      const top5 = apps.slice(0, 5);
      // Plain search() results never carry ratings/reviews (only score/scoreText) —
      // those fields only come back from the full app-detail lookup, so fetch it
      // for just the top 5 rather than paying that cost for every result.
      // See app/api/keywords/metrics/route.ts for the matching fix.
      // A failed detail lookup (transient error, rate limit) isn't the same
      // signal as "0 ratings" — null so it's excluded from the average instead
      // of dragging diff down for reasons unrelated to actual competition.
      // The same lookup also gives the update date, for Beatable spots.
      const top5Details = await Promise.all(
        top5.map(async (r: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
          try {
            const full: any = await api.app({ appId: r.appId, country: country.toLowerCase(), lang: playLang(country) }); // eslint-disable-line @typescript-eslint/no-explicit-any
            return { ratings: (full?.ratings ?? full?.reviews ?? 0) as number, updated: typeof full?.updated === "number" ? full.updated as number : null };
          } catch {
            return null;
          }
        })
      );
      const resolvedRatingCounts = top5Details.filter((d) => d !== null).map((d) => d!.ratings);
      const avgRatings = resolvedRatingCounts.length > 0
        ? resolvedRatingCounts.reduce((s: number, n: number) => s + n, 0) / resolvedRatingCounts.length
        : 0;
      const diff = difficultyFromRatings(avgRatings);

      await supabase.from("keyword_volume_history").upsert(
        { term, store: "android", country, score: volume, diff, recorded_on: today },
        { onConflict: "term,store,country,recorded_on" }
      );

      if (apps.length) {
        await supabase.from("keyword_rankings_history").upsert(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          apps.map((a: any, i: number) => ({
            keyword: term, store: "android", country, recorded_on: today,
            position: i + 1, app_id: a.appId ?? a.title, app_name: a.title, app_icon: a.icon,
          })),
          { onConflict: "keyword,store,country,recorded_on,app_id" }
        );
      }

      await writeKeywordSignals(supabase, { term, store: "android", country: country.toLowerCase(), top: signalAppsFromAndroid(apps, top5Details) });

      // Every top-5 detail lookup failing leaves diff scored from 0 ratings,
      // which says nothing about competition: keep the stored diff then.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await refreshKeywordMetrics(supabase, term, "android", country, volume, resolvedRatingCounts.length ? diff : null, apps.map((a: any) => a.title ?? ""), apps.map((a: any) => a.appId), changes);
      await clearCheckFailure(supabase, term, store, country);
      return "ok";
    }
    console.warn(`[refresh] "${term}" (${country}) failed: unknown store "${store}"`);
    return "failed";
  } catch (err) {
    // Shows up in the worker's pm2 logs (and Vercel's for the cron), since
    // keyword_refresh_failures only keeps a count.
    const e = err as Error & { cause?: { code?: string; message?: string } };
    const detail = [e?.name, e?.message, e?.cause?.code ?? e?.cause?.message].filter(Boolean).join(": ");
    console.warn(`[refresh] ${store} "${term}" (${country}) failed: ${detail || String(err)}`);
    await recordCheckFailure(supabase, term, store, country);
    return "failed";
  }
}
