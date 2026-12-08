import { appleSearchFetch } from "@/libs/store/apple-search";

// No Next.js imports here on purpose: the store worker (worker/) bundles this
// file outside Next. Re-exported from libs/keyword-relevancy.ts for existing callers.

// averageUserRating / currentVersionReleaseDate feed Beatable spots (see
// libs/keyword-signals.ts); optional because older cached raw_apps rows
// don't have them.
export type RawIosApp = {
  trackId: number; trackName: string; userRatingCount: number; artworkUrl: string;
  averageUserRating?: number | null; currentVersionReleaseDate?: string | null;
};

// Live iTunes search, no persistence — callers that need to write results
// into keyword_volume_history/keyword_rankings_history do so themselves
// (see persistIosSearch in app/api/keywords/metrics/route.ts).
// device "ipad" searches the iPad store instead (entity=iPadSoftware): only
// for ranking iPad-only apps, never for the shared volume/rankings snapshot.
export async function searchIosLive(term: string, country: string, device: "iphone" | "ipad" = "iphone"): Promise<RawIosApp[] | "rate_limited" | null> {
  const entity = device === "ipad" ? "iPadSoftware" : "software";
  const searchUrl = `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&entity=${entity}&limit=200&country=${country}`;
  // Through a store worker when configured (see libs/store/apple-search.ts).
  const searchRes = await appleSearchFetch(searchUrl);
  if (!searchRes.ok) return searchRes.status === 403 ? "rate_limited" : null;
  const searchData = await searchRes.json();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((searchData.results ?? []) as any[]).map((a) => ({
    trackId: a.trackId ?? 0,
    trackName: a.trackName ?? "",
    userRatingCount: a.userRatingCount ?? 0,
    artworkUrl: a.artworkUrl512 ?? a.artworkUrl100 ?? "",
    averageUserRating: typeof a.averageUserRating === "number" ? a.averageUserRating : null,
    currentVersionReleaseDate: a.currentVersionReleaseDate ?? null,
  }));
}
