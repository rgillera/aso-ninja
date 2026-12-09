import { playLang } from "@/libs/store/play-language";

// Shared by every path that scores a live iOS search result set for a
// keyword: how many ratings do apps whose *title* actually contains this
// keyword have (log-scaled into a 0-100 "volume" score), and how
// competitive the top 5 results are ("diff"). Kept in one place so the
// store worker's refresh (libs/jobs/refresh-keyword.ts) and an on-demand check
// (app/api/keywords/performance-report) always score a keyword identically,
// whichever path happens to be the one that checks it.
export type RawStoreApp = { trackId: number; trackName: string; userRatingCount: number };

// Difficulty (0-100) from the average rating count of a keyword's top 5
// results, log-scaled so 10M+ ratings = 100. The one scale every writer uses
// (both stores) — a 1M ceiling used to live in some paths, which pinned most
// competitive keywords at 95-100 and made the same keyword's diff jump
// whenever a differently-scaled path re-saved it.
export function difficultyFromRatings(avgRatings: number) {
  return avgRatings < 10
    ? 0
    : Math.min(Math.round((Math.log10(avgRatings) / Math.log10(10_000_000)) * 100), 100);
}

export function computeIosVolumeAndDiff(apps: RawStoreApp[], term: string) {
  const kwTokens = term.split(/\s+/).filter(Boolean);
  const titleApps = apps.filter((a) =>
    kwTokens.every((w) => a.trackName.toLowerCase().includes(w))
  );
  const avgTitleRatings =
    titleApps.length === 0
      ? 0
      : titleApps.reduce((s, a) => s + a.userRatingCount, 0) / titleApps.length;
  const volume =
    avgTitleRatings < 1_000
      ? 5
      : Math.min(Math.round((Math.log10(avgTitleRatings) / Math.log10(10_000_000)) * 100), 100);

  const top5 = apps.slice(0, 5);
  const avgRatings =
    top5.length > 0 ? top5.reduce((s, r) => s + r.userRatingCount, 0) / top5.length : 0;
  const diff = difficultyFromRatings(avgRatings);

  return { volume, diff };
}

// Android's fallback volume (and tiebreaker among keywords Play never
// suggests — see resolveAndroidVolume in libs/keyword-autocomplete.ts): how
// many results the search returns, and how many of them carry every keyword
// word in their title.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function computeAndroidTitleVolume(apps: any[], term: string) {
  const kwTokens = term.toLowerCase().split(/\s+/).filter(Boolean);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const titleMatches = apps.filter((a: any) => kwTokens.every((w) => (a.title ?? "").toLowerCase().includes(w))).length;
  const resultCountScore = Math.min(Math.round((apps.length / 100) * 100), 100);
  const titleMatchScore  = Math.min(Math.round((titleMatches / 30) * 100), 100);
  return Math.round(resultCountScore * 0.3 + titleMatchScore * 0.7);
}

export type AndroidTopDetail = { ratings: number; updated: number | null };

// Android difficulty from the top 5 results. Plain search() results never
// carry ratings/reviews (only score/scoreText); those only come back from the
// full app-detail lookup, so it's fetched for just the top 5. A failed lookup
// (transient error, rate limit) is null and left out of the average rather
// than counted as 0 ratings, which would drag diff down for reasons unrelated
// to competition. The same lookup gives the update date, for Beatable spots.
// resolvedCount is 0 when every lookup failed: diff then says nothing.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function androidTop5Difficulty(api: any, apps: any[], country: string) {
  const details: (AndroidTopDetail | null)[] = await Promise.all(
    apps.slice(0, 5).map(async (r: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
      try {
        const full: any = await api.app({ appId: r.appId, country: country.toLowerCase(), lang: playLang(country) }); // eslint-disable-line @typescript-eslint/no-explicit-any
        return { ratings: (full?.ratings ?? full?.reviews ?? 0) as number, updated: typeof full?.updated === "number" ? full.updated as number : null };
      } catch {
        return null;
      }
    })
  );
  const resolved = details.filter((d): d is AndroidTopDetail => d !== null).map((d) => d.ratings);
  const avgRatings = resolved.length > 0 ? resolved.reduce((s, n) => s + n, 0) / resolved.length : 0;
  return { details, diff: difficultyFromRatings(avgRatings), resolvedCount: resolved.length };
}

// Opportunity for a keyword_metrics row whose volume/chance just changed,
// without re-scoring relevancy — same formula as scoreMetrics in
// app/api/keywords/metrics/route.ts. A row that was never relevancy-scored
// keeps whatever opportunity it had (null/0) rather than getting a guessed one.
export function recomputeOpportunity(
  row: { relevancy: number | null; relevancy_scored: boolean | null; opportunity: number | null },
  volume: number, chance: number
): number | null {
  if (!row.relevancy_scored || row.relevancy === null) return row.opportunity;
  return Math.round(Math.sqrt(volume * chance) * Math.pow(row.relevancy / 100, 2));
}
