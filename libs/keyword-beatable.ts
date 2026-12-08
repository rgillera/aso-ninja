// Beatable spots: the rules, constants and shapes, with no server imports,
// so client components (Keyword Research's table, the Inspector) can use them.
// Storing and reading them is in libs/keyword-signals.ts (server only).

// ── Beatable spots ───────────────────────────────────────────────────────
// A top-10 app this thin is one an ordinary app can realistically displace,
// even when Difficulty (top-5 average ratings) looks high. Shared with the
// Inspector's "Beatable spots" card (findWeakSpots), which adds relevancy on
// top, so the table and the Inspector agree on what counts.
export const BEATABLE_RANGE = 10;
export const WEAK_RATING_COUNT = 5_000;
export const WEAK_STARS = 3.5;
export const STALE_UPDATE_DAYS = 365;

const DAY_MS = 24 * 60 * 60 * 1000;

// null = unknown for this result (Google Play's plain search has no rating
// count or update date; only the top 5 get a detail lookup), so that rule is
// skipped rather than read as 0.
export type SignalApp = {
  position: number;
  id: string;
  name: string;
  icon: string;
  ratingCount: number | null;
  stars: number | null;
  updatedAt: number | null; // ms epoch of the current version's release
};

export type BeatableApp = { position: number; id: string; name: string; icon: string; reasons: string[] };

export function formatRatingCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1_000)}K`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(n);
}

export function beatableReasons(
  app: { ratingCount: number | null; stars: number | null; updatedAt: number | null },
  now = Date.now(),
): string[] {
  const reasons: string[] = [];
  if (app.ratingCount !== null && app.ratingCount < WEAK_RATING_COUNT) {
    reasons.push(app.ratingCount === 0 ? "no ratings yet" : `only ${formatRatingCount(app.ratingCount)} ratings`);
  }
  if (app.stars !== null && app.stars > 0 && app.stars < WEAK_STARS) reasons.push(`rated ${app.stars.toFixed(1)}★`);
  if (app.updatedAt !== null) {
    const days = Math.floor((now - app.updatedAt) / DAY_MS);
    if (days >= STALE_UPDATE_DAYS) {
      const months = Math.floor(days / 30.4);
      reasons.push(months >= 24 ? `no update in ${Math.floor(months / 12)} years` : `no update in ${months} months`);
    }
  }
  return reasons;
}

// Relevancy (how well an app fits the keyword, 0-100) from the Inspector's
// scoring of the top results. Under WEAK_RELEVANCY the keyword is at most a
// secondary use case for that app (41-60 in the scoring prompt's bands;
// 40 and below is "loosely related"), so it ranks on title words or
// authority more than intent, and an app built for the keyword can take its
// spot. 60+ counts as highly relevant.
export const WEAK_RELEVANCY = 60;
export const OFF_TARGET_RELEVANCY = 40;

// The reason shown for a top app that isn't highly relevant, or null.
export function relevancyReason(score: number | undefined): string | null {
  if (score === undefined || score >= WEAK_RELEVANCY) return null;
  return score <= OFF_TARGET_RELEVANCY ? "off-target" : "side feature";
}
// The batch prompt scores a brand 90-100 for its own app and 0-10 for every
// other (embeddings lift those to roughly 20-30).
export const BRAND_RELEVANCY = 90;
export type AppRelevancy = Record<string, number>;

// A brand search ("myfitnesspal"): one top-10 app scores as the brand's own
// and every other scored app is off-target. Those others aren't openings
// worth chasing, since searchers want the brand, so relevancy is left out
// then. Needs a few scored apps, so a sparse reply can't look like one.
// Returns the brand app's id, or null.
export function brandSearchId(topIds: string[], relevancy: AppRelevancy | null | undefined): string | null {
  if (!relevancy) return null;
  const scored = topIds.slice(0, BEATABLE_RANGE).flatMap((id) => (relevancy[id] === undefined ? [] : [{ id, score: relevancy[id] }]));
  const brand = scored.filter((s) => s.score >= BRAND_RELEVANCY);
  if (scored.length < 4 || brand.length !== 1) return null;
  return scored.every((s) => s === brand[0] || s.score < OFF_TARGET_RELEVANCY) ? brand[0].id : null;
}

export function findBeatable(top: SignalApp[], now = Date.now(), relevancy?: AppRelevancy | null): BeatableApp[] {
  const fit = relevancy && !brandSearchId(top.map((a) => a.id), relevancy) ? relevancy : null;
  return top.slice(0, BEATABLE_RANGE).flatMap((a) => {
    const reasons = beatableReasons(a, now);
    const fitReason = fit ? relevancyReason(fit[a.id]) : null;
    if (fitReason) reasons.push(fitReason);
    return reasons.length ? [{ position: a.position, id: a.id, name: a.name, icon: a.icon, reasons }] : [];
  });
}

// Your own app isn't an opening for you: drop it from the count (the
// Inspector's card does the same).
export function withoutApp(s: KeywordSignals, storeId: string | null | undefined): KeywordSignals {
  if (!storeId || !s.beatableApps.some((a) => a.id === storeId)) return s;
  const beatableApps = s.beatableApps.filter((a) => a.id !== storeId);
  return { ...s, beatableApps, beatableCount: beatableApps.length };
}

// The client-facing shape, read by /api/keywords/list, /api/keywords/signals
// and /api/keywords/inspect.
export type KeywordSignals = {
  beatableCount: number;
  beatableChecked: number;
  beatableApps: BeatableApp[];
  newEntrants: number | null;
};

// Only spots above the tracking app count: an app ranked below yours is one
// you already beat. With your app at #6, the judged spots are #1-#5. Unranked
// or outside the top 10, every top-10 spot counts. Applied where the app's
// rank is known (the table row), not when storing, since signals are shared.
export function beatableAbove(s: KeywordSignals, rank: number | null | undefined): KeywordSignals {
  if (!rank || rank > BEATABLE_RANGE) return s;
  const beatableApps = s.beatableApps.filter((a) => a.position < rank);
  return { ...s, beatableApps, beatableCount: beatableApps.length, beatableChecked: Math.min(rank - 1, s.beatableChecked) };
}
