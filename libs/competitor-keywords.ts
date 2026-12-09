import { ALL_STOP_WORDS } from "@/libs/stopWords";
import { fetchStoreData } from "@/libs/store/load-benchmark";
import type { SupabaseClient } from "@supabase/supabase-js";

// Keyword gap matrix buckets (see the "Competitor & keyword gap research"
// playbook lesson):
//   winning:   you and a competitor both rank, you're top 10 and not outranked
//   losing:    you and a competitor both rank, but you're outranked or outside the top 10
//   gap:       a competitor ranks, you don't
//   yours:     you rank, no competitor does
//   unchecked: a word from a competitor's listing with no rank recorded for
//              you or any competitor yet (tracking it records everyone's rank)
export type GapBucket = "winning" | "losing" | "gap" | "yours" | "unchecked";

export type CompetitorRank = { name: string; rank: number };

export type CompetitorKeyword = {
  term: string;
  bucket: GapBucket;
  ourRank: number | null;
  competitorRanks: CompetitorRank[]; // best rank first
  competitors: string[]; // app names whose listing uses this keyword
  volume: number | null;
};
export type CompetitorKeywordsResult = {
  appName: string;
  keywords: CompetitorKeyword[];
  competitorApps: { name: string; icon: string }[];
  /** Unchecked terms with a rank check queued or running right now. */
  checking: string[];
};

export const EMPTY_COMPETITOR_KEYWORDS: CompetitorKeywordsResult = { appName: "", keywords: [], competitorApps: [], checking: [] };

// Word-break segmentation via Intl.Segmenter (not whitespace-splitting) so
// scripts without space delimiters — Japanese, Chinese, Thai, etc — tokenize
// correctly, alongside plain whitespace-delimited scripts like English.
const segmenter = new Intl.Segmenter("und", { granularity: "word" });

// Words in order, with null wherever punctuation separates them, so a phrase
// never spans "Calorie Counter - MyNetDiary" into "counter mynetdiary". A
// hyphen inside a word ("low-carb") joins rather than separates.
const IN_WORD_HYPHEN = /(?<=[\p{L}\p{N}])[-\u2010\u2011](?=[\p{L}\p{N}])/gu;

function wordTokens(text: string): (string | null)[] {
  const tokens: (string | null)[] = [];
  for (const { segment, isWordLike } of segmenter.segment(text.toLowerCase().replace(IN_WORD_HYPHEN, " "))) {
    if (isWordLike) tokens.push(segment);
    else if (segment.trim()) tokens.push(null);
  }
  return tokens;
}

// Scripts written without spaces between words. A bigram there is the two
// segments run together ("写真" + "編集" → "写真編集"), which is how the
// keyword is typed and stored; a space would never match rank history.
const NO_SPACE_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

// Links and emails in descriptions would otherwise tokenize into "https",
// "www", "com" and domain names.
const LINK_OR_EMAIL = /\bhttps?:\/\/\S+|\bwww\.\S+|\S+@\S+\.\S+/gi;
const NUMBER_ONLY = /^\p{N}+$/u;

function isKeywordWord(w: string): boolean {
  return w.length >= 2 && !ALL_STOP_WORDS.has(w) && !NUMBER_ONLY.test(w);
}

// Single words and two-word phrases separately: a phrase in a no-space script
// has no space in it, so it can't be told apart from a word afterwards.
function extractTermParts(text: string): { singles: string[]; bigrams: string[] } {
  const words = wordTokens(text.replace(LINK_OR_EMAIL, " "));
  const singles = [...new Set(words.filter((w): w is string => w != null && isKeywordWord(w)))];

  const bigrams: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < words.length - 1; i++) {
    const a = words[i], b = words[i + 1];
    if (a != null && b != null && isKeywordWord(a) && isKeywordWord(b)) {
      const pair = NO_SPACE_SCRIPT.test(a) && NO_SPACE_SCRIPT.test(b) ? a + b : `${a} ${b}`;
      if (!seen.has(pair)) { seen.add(pair); bigrams.push(pair); }
    }
  }

  return { singles, bigrams };
}

function extractTerms(text: string): string[] {
  const { singles, bigrams } = extractTermParts(text);
  return [...singles, ...bigrams];
}

const TOP_10 = 10;
// Ranked keywords pulled in from rank history, per app. History is shared
// across workspaces, so a category leader can have thousands of ranked
// keywords; only its strongest ones are worth surfacing as gaps, and an
// uncapped list bloats the snapshot query, the response, and translation.
const RANKED_MAX_POSITION = 50;
const RANKED_MAX_TERMS = 200;

// "Competitors target these" (the unchecked bucket): listing words nobody
// has a rank for yet. A word counts for more the more prominently each
// competitor places it, and only the strongest are returned: descriptions
// alone produce hundreds of words, most of them noise.
const FIELD_WEIGHT = { title: 3, subtitle: 2, description: 1 } as const;
const UNCHECKED_MAX_TERMS = 50;
// A rank check (a store search) records every app in the results, so a term
// checked within this many days where neither the app nor any competitor
// ranks has an answer: nobody in this set ranks. It's dropped rather than
// listed as unchecked, and not checked again until the window passes.
const CHECKED_WINDOW_DAYS = 7;
// "Check ranks" queues at most this many of the unchecked terms at once.
export const RANK_CHECK_MAX_TERMS = 20;
// Most unchecked candidates looked up in rank history (keeps the query small).
const UNCHECKED_LOOKUP_MAX = 150;

export function todayUtc(): string {
  return new Date().toISOString().split("T")[0];
}

function daysAgoUtc(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString().split("T")[0];
}

// Of those, at most this many phrases that appear only in descriptions.
// Description-only single words are left out: they're mostly filler
// ("better", "built", "ad") and press quotes ("forbes").
const UNCHECKED_MAX_DESCRIPTION_ONLY = 20;

type RankedSummary = { keywords?: { term: string; rank: number }[] } | null;
type SnapshotRow = { keyword: string; recorded_on: string; app_id: string; position: number | null };
type VolumeRow = { term: string; recorded_on: string; score: number };

export type CompetitorKeywordsParams = {
  storeId: string;
  country: string;
  store: "ios" | "android";
  competitorIds: string[];
};

// Parses the query (or body) parameters both endpoints take. Competitors
// are assumed to be on the same store platform as the primary app (the "add
// competitor" search UI already only searches that platform — see the same
// assumption documented in app/api/competitors/route.ts). storeId doubles
// as bundleId for Android, since googleplay.ts's searchPlayStore sets both
// to the Play Store package id.
export function parseCompetitorKeywordsParams(get: (name: string) => string | null): CompetitorKeywordsParams | null {
  const storeId = get("storeId") ?? "";
  const competitorIds = [...new Set(
    (get("competitorIds") ?? "")
      .split(",").map((s) => s.trim()).filter((id) => id && id !== storeId)
  )].slice(0, 25);
  if (!storeId || !competitorIds.length) return null;
  return {
    storeId,
    country: (get("country") ?? "us").toLowerCase(),
    store: get("store") === "android" ? "android" : "ios",
    competitorIds,
  };
}

// The keyword gap for one app against its competitors. `supabase` reads
// rank and volume history (public tables); `admin` (service role) is only
// used to see which unchecked terms have a rank check in the queue.
export async function computeCompetitorKeywords(
  supabase: SupabaseClient,
  admin: SupabaseClient,
  { storeId, country, store, competitorIds }: CompetitorKeywordsParams,
): Promise<CompetitorKeywordsResult> {
  const rankedTerms = (appId: string) =>
    supabase
      .rpc("keyword_ranked_summary", { p_app_id: appId, p_store: store, p_country: country })
      .then(({ data }) =>
        ((data as RankedSummary)?.keywords ?? [])
          .filter((k) => k.rank <= RANKED_MAX_POSITION)
          .sort((a, b) => a.rank - b.rank)
          .slice(0, RANKED_MAX_TERMS)
          .map((k) => k.term)
      );

  // 1. Listings (own + competitors) and every keyword each app already has a
  // recorded rank for, all in parallel. Ranked keywords catch gaps a
  // competitor ranks for without using the word in its own listing.
  const [ownData, competitorResults, ownRanked, ...competitorRanked] = await Promise.all([
    fetchStoreData(store, storeId, storeId, country),
    Promise.all(competitorIds.map(async (id) => ({ id, data: await fetchStoreData(store, id, id, country) }))),
    rankedTerms(storeId),
    ...competitorIds.map(rankedTerms),
  ]);
  if (!ownData) return EMPTY_COMPETITOR_KEYWORDS;

  const appName  = ownData.name ?? "";
  const ownTerms = new Set(extractTerms(`${appName} ${ownData.subtitle} ${ownData.description}`));

  const competitors = competitorResults.filter((c): c is { id: string; data: NonNullable<typeof c.data> } => !!c.data);
  if (!competitors.length) return { ...EMPTY_COMPETITOR_KEYWORDS, appName };
  const nameById = new Map(competitors.map(({ id, data }) => [id, data.name ?? id]));

  // 2. Extract keywords from each competitor's metadata, field by field, so
  // each term carries how prominently competitors use it: per competitor,
  // the weight of the most prominent field it appears in, summed.
  const usedBy = new Map<string, Set<string>>(); // term → competitor app names
  const prominence = new Map<string, number>(); // term → summed field weight
  const inHeadline = new Set<string>(); // terms some competitor has in its title or subtitle
  const phrases = new Set<string>(); // two-word terms
  for (const { data } of competitors) {
    const name = data.name ?? "";
    const weightHere = new Map<string, number>();
    const fields: [keyof typeof FIELD_WEIGHT, string][] = [
      ["title", name], ["subtitle", data.subtitle ?? ""], ["description", data.description ?? ""],
    ];
    for (const [field, text] of fields) {
      const { singles, bigrams } = extractTermParts(text);
      bigrams.forEach((t) => phrases.add(t));
      for (const term of [...singles, ...bigrams]) {
        weightHere.set(term, Math.max(weightHere.get(term) ?? 0, FIELD_WEIGHT[field]));
        if (field !== "description") inHeadline.add(term);
      }
    }
    for (const [term, weight] of weightHere) {
      if (!usedBy.has(term)) usedBy.set(term, new Set());
      usedBy.get(term)!.add(name);
      prominence.set(term, (prominence.get(term) ?? 0) + weight);
    }
  }

  const terms = [...new Set([
    ...usedBy.keys(),
    ...ownRanked.map((t) => t.toLowerCase()),
    ...competitorRanked.flat().map((t) => t.toLowerCase()),
  ])];

  // 3. Latest rank for every relevant app + latest volume, reduced in
  // Postgres (see 20261007000002_keyword_snapshots_visibility_rpc.sql). A
  // ranking pass records every app in the results on the same date, so the
  // latest date's rows give one consistent snapshot per keyword.
  const { data: reduced } = await supabase.rpc("keyword_performance_snapshots", {
    p_terms: terms, p_store: store, p_country: country, p_app_ids: [storeId, ...competitorIds],
  });
  const rankRows = (reduced?.rank ?? []) as SnapshotRow[];
  const volumeRows = (reduced?.volume ?? []) as VolumeRow[];

  const latestRankDate = new Map<string, string>();
  for (const r of rankRows) {
    const d = latestRankDate.get(r.keyword);
    if (!d || r.recorded_on > d) latestRankDate.set(r.keyword, r.recorded_on);
  }
  const ranksByTerm = new Map<string, SnapshotRow[]>();
  for (const r of rankRows) {
    if (r.recorded_on !== latestRankDate.get(r.keyword) || r.position == null) continue;
    if (!ranksByTerm.has(r.keyword)) ranksByTerm.set(r.keyword, []);
    ranksByTerm.get(r.keyword)!.push(r);
  }
  const latestVolume = new Map<string, { date: string; score: number }>();
  for (const v of volumeRows) {
    const cur = latestVolume.get(v.term);
    if (!cur || v.recorded_on > cur.date) latestVolume.set(v.term, { date: v.recorded_on, score: v.score });
  }

  // 4. Bucket each term
  const keywords: CompetitorKeyword[] = [];
  for (const term of terms) {
    const rows = ranksByTerm.get(term) ?? [];
    const ourRank = rows.find((r) => r.app_id === storeId)?.position ?? null;
    const competitorRanks = rows
      .filter((r) => r.app_id !== storeId && nameById.has(r.app_id))
      .map((r) => ({ name: nameById.get(r.app_id)!, rank: r.position! }))
      .sort((a, b) => a.rank - b.rank);

    let bucket: GapBucket;
    if (ourRank != null && competitorRanks.length) {
      bucket = ourRank <= TOP_10 && ourRank <= competitorRanks[0].rank ? "winning" : "losing";
    } else if (competitorRanks.length) {
      bucket = "gap";
    } else if (ourRank != null) {
      bucket = "yours";
    } else {
      // No ranks for anyone: only worth suggesting if it's a competitor
      // listing word we don't already use ourselves. With two or more
      // competitors, a word only one of them mentions, and only in its
      // description, is dropped as noise (press quotes, feature prose).
      if (!usedBy.has(term) || ownTerms.has(term)) continue;
      if (competitors.length > 1 && !inHeadline.has(term) && usedBy.get(term)!.size < 2) continue;
      bucket = "unchecked";
    }

    keywords.push({
      term,
      bucket,
      ourRank,
      competitorRanks,
      competitors: [...(usedBy.get(term) ?? [])],
      volume: latestVolume.get(term)?.score ?? null,
    });
  }

  // 5. Highest volume first, then most competitors using it, then alphabetically
  keywords.sort((a, b) =>
    (b.volume ?? -1) - (a.volume ?? -1)
    || (b.competitorRanks.length + b.competitors.length) - (a.competitorRanks.length + a.competitors.length)
    || a.term.localeCompare(b.term)
  );

  // 6. Keep only the strongest unchecked words. Title and subtitle words
  // first: they're what competitors chose to lead with. Then a few phrases
  // they share in descriptions. Within each, most prominent, then most
  // competitors, then volume (the sort above).
  const byStrength = (a: CompetitorKeyword, b: CompetitorKeyword) =>
    (prominence.get(b.term) ?? 0) - (prominence.get(a.term) ?? 0)
    || b.competitors.length - a.competitors.length;
  const uncheckedAll = keywords.filter((k) => k.bucket === "unchecked");
  const headline = uncheckedAll.filter((k) => inHeadline.has(k.term)).sort(byStrength);
  const descriptionOnly = uncheckedAll
    .filter((k) => !inHeadline.has(k.term) && phrases.has(k.term))
    .sort(byStrength);

  // Searched recently (any app has a rank row for it) and still nobody here
  // ranks: not a gap, and nothing left to check. Only the strongest
  // candidates are looked up, which is all that could make the list.
  const candidates = [...headline, ...descriptionOnly].slice(0, UNCHECKED_LOOKUP_MAX);
  const recentlySearched = new Set<string>();
  if (candidates.length) {
    const { data: searched } = await supabase
      .from("keyword_rankings_history")
      .select("keyword")
      .eq("store", store)
      .eq("country", country)
      .gte("recorded_on", daysAgoUtc(CHECKED_WINDOW_DAYS))
      // Every search with results records exactly one #1: one row per
      // search instead of one per app in its results.
      .eq("position", 1)
      .in("keyword", candidates.map((k) => k.term));
    for (const r of searched ?? []) recentlySearched.add(r.keyword as string);
  }
  const fresh = (k: CompetitorKeyword) => !recentlySearched.has(k.term);
  const unchecked = [
    ...headline.filter(fresh),
    ...descriptionOnly.filter(fresh).slice(0, UNCHECKED_MAX_DESCRIPTION_ONLY),
  ].slice(0, UNCHECKED_MAX_TERMS);
  const result = [...keywords.filter((k) => k.bucket !== "unchecked"), ...unchecked];

  const competitorApps = competitors.map(({ data }) => ({ name: data.name ?? "", icon: "" }));

  // 7. Unchecked terms whose rank check is still in the queue, so the tab
  // can show progress (and pick it up again after a reload).
  const checking = unchecked.length
    ? await admin
        .from("store_jobs")
        .select("term")
        .eq("kind", "rank_refresh")
        .eq("store", store)
        .eq("country", country)
        .eq("run_date", todayUtc())
        .in("status", ["queued", "running"])
        .in("term", unchecked.map((k) => k.term))
        .then(({ data }) => (data ?? []).map((r) => r.term as string))
    : [];

  return { appName, keywords: result, competitorApps, checking };
}
