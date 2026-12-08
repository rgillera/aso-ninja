import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllRows } from "@/libs/supabase/fetch-all";
import { fetchMetadataSnapshots, type MetadataSnapshotRow } from "@/libs/store/metadata-snapshots";

// "What changed" for one tracked keyword, on the Performance tab of the
// keyword side pane: finds the biggest rank move in the last 30 days and
// lists what happened around it, straight from stored data (rank checks of
// everyone in the results, the app's and competitors' metadata snapshots,
// volume checks). No model and no live store calls: every line is a fact
// the user can check, ordered by how much it usually explains a move.

const DAY_MS = 86_400_000;
const WINDOW_DAYS = 30;
// A move this small (overall, and in the biggest single step) is noise.
const STEADY_OVERALL = 3;
const STEADY_STEP = 5;
// "Most of your keywords moved that day": needs enough keywords to mean
// anything, and this share of them moving the same way.
const STORE_WIDE_MIN_KEYWORDS = 10;
const STORE_WIDE_SHARE = 0.4;

export type RankChangeSignal = {
  label: string;
  tone: "up" | "down" | "neutral";
};

export type RankChangeResult =
  | { status: "no_history" }
  | { status: "steady"; rank: number | null; days: number }
  | {
      status: "changed";
      direction: "drop" | "rise";
      from: string;
      to: string;
      rankBefore: number | null;
      rankAfter: number | null;
      // "Dropped from #8 to #15 between Dec 3 and Dec 4"
      headline: string;
      // The likeliest explanation, in one sentence (or "no clear cause").
      summary: string;
      signals: RankChangeSignal[];
    };

type App = {
  id: string;
  workspaceId: string;
  store: "ios" | "android";
  storeId: string;
  bundleId: string;
  country: string;      // lowercase, as rank/volume history store it
  countryUpper: string; // as metadata_snapshots store it
  competitors: { storeId: string; name: string; bundleId: string | null }[];
};

const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);
const daysAgo = (n: number) => isoDay(Date.now() - n * DAY_MS);
const fmtDate = (d: string) =>
  new Date(d + "T00:00:00Z").toLocaleDateString("en", { month: "short", day: "numeric", timeZone: "UTC" });
const fmtRank = (p: number | null) => (p == null ? "not ranked" : `#${p}`);

// The RLS'd client is the access check: an app outside the caller's
// workspaces comes back null.
export async function loadRankChangeApp(supabase: SupabaseClient, appId: string): Promise<App | null> {
  const { data: app } = await supabase
    .from("apps")
    .select("id, workspace_id, store, store_id, bundle_id, country")
    .eq("id", appId)
    .maybeSingle();
  if (!app) return null;
  const { data: competitors } = await supabase
    .from("app_competitors")
    .select("store_id, name, bundle_id")
    .eq("app_id", appId);
  const country = (app.country ?? "us") as string;
  return {
    id: app.id,
    workspaceId: app.workspace_id,
    store: app.store,
    storeId: app.store_id,
    bundleId: app.bundle_id,
    country: country.toLowerCase(),
    countryUpper: country.toUpperCase(),
    competitors: (competitors ?? []).map((c) => ({ storeId: c.store_id, name: c.name, bundleId: c.bundle_id ?? null })),
  };
}

// ── Text matching ───────────────────────────────────────────────────────
// Intl.Segmenter, not an ASCII regex, so non-Latin keywords match too.
const segmenter = new Intl.Segmenter("und", { granularity: "word" });
const NO_SPACE_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

function wordTokens(text: string): string[] {
  const out: string[] = [];
  for (const { segment, isWordLike } of segmenter.segment(text.toLowerCase())) if (isWordLike) out.push(segment);
  return out;
}

// Every word of the keyword appears in the text (how the stores match
// title + subtitle words).
function textCoversTerm(text: string, term: string): boolean {
  const t = term.toLowerCase().trim();
  if (NO_SPACE_SCRIPT.test(t)) return text.toLowerCase().includes(t.replace(/\s+/g, ""));
  const have = new Set(wordTokens(text));
  const need = wordTokens(t);
  return need.length > 0 && need.every((w) => have.has(w));
}

// ── Metadata changes ────────────────────────────────────────────────────

type MetadataEvent = { date: string; fields: string[]; titleBefore: string; titleAfter: string };

function metadataEvents(rows: MetadataSnapshotRow[]): MetadataEvent[] {
  const events: MetadataEvent[] = [];
  for (let i = 1; i < rows.length; i++) {
    const prev = rows[i - 1], curr = rows[i];
    const changed = (a: string | null, b: string | null) => a != null && b != null && a !== b;
    const fields: string[] = [];
    const versionChanged = !!prev.version && !!curr.version && prev.version !== curr.version;
    if (changed(prev.title, curr.title)) fields.push("title");
    if (changed(prev.subtitle, curr.subtitle)) fields.push("subtitle");
    if (changed(prev.description, curr.description)) fields.push("description");
    if (versionChanged && !fields.length) fields.push("version");
    if (!fields.length) continue;
    // Same rule as the Timeline: a new version goes on its release date
    // when that's known and not after this snapshot.
    const released = curr.version_released_on;
    const date = versionChanged && released && released <= curr.recorded_on
      && (!prev.version_released_on || released > prev.version_released_on)
      ? released
      : curr.recorded_on;
    events.push({
      date,
      fields,
      titleBefore: `${prev.title ?? ""} ${prev.subtitle ?? ""}`,
      titleAfter: `${curr.title ?? ""} ${curr.subtitle ?? ""}`,
    });
  }
  return events;
}

async function listingEvents(client: SupabaseClient, app: App, storeId: string, bundleId: string, from: string) {
  const rows = await fetchMetadataSnapshots(
    client as never,
    { store: app.store, storeId, bundleId, country: app.countryUpper },
    from,
    isoDay(Date.now()),
  ).catch(() => []);
  return metadataEvents(rows);
}

// ── The analysis ────────────────────────────────────────────────────────

type RankRow = { recorded_on: string; app_id: string; app_name: string | null; position: number | null };

// `admin` reads competitors' metadata snapshots: their RLS only covers
// listings the workspace follows (same as the Timeline).
export async function analyzeRankChange(
  supabase: SupabaseClient, admin: SupabaseClient, app: App, rawTerm: string,
): Promise<RankChangeResult> {
  const term = rawTerm.toLowerCase().trim();
  const since = daysAgo(WINDOW_DAYS);
  // Rank moves are measured with "not in the results" as just past the end
  // of them: iOS search returns 200 apps, Google Play only its first page.
  const unranked = app.store === "ios" ? 201 : 51;
  const num = (p: number | null | undefined) => (p == null ? unranked : p);

  // Every check of this keyword: our app and competitors at any position,
  // plus whoever was in the top 10, for "who passed me".
  const ids = [app.storeId, ...app.competitors.map((c) => c.storeId)]
    .filter(Boolean).map((id) => `"${id.replace(/"/g, "")}"`).join(",");
  const { data: rows } = await fetchAllRows<RankRow>((from, to) =>
    supabase
      .from("keyword_rankings_history")
      .select("recorded_on, app_id, app_name, position")
      .eq("keyword", term)
      .eq("store", app.store)
      .eq("country", app.country)
      .gte("recorded_on", since)
      .or(`app_id.in.(${ids}),position.lte.10`)
      .order("recorded_on", { ascending: true })
      .range(from, to)
  );

  const dates = [...new Set(rows.map((r) => r.recorded_on))].sort();
  if (dates.length < 2) return { status: "no_history" };
  const ourAt = (d: string) => rows.find((r) => r.recorded_on === d && r.app_id === app.storeId)?.position ?? null;

  // The biggest move between two consecutive checks is where to look.
  let step = { from: dates[0], to: dates[1], change: 0 };
  for (let i = 1; i < dates.length; i++) {
    const change = num(ourAt(dates[i])) - num(ourAt(dates[i - 1]));
    if (Math.abs(change) > Math.abs(step.change)) step = { from: dates[i - 1], to: dates[i], change };
  }
  const first = dates[0], last = dates[dates.length - 1];
  const overall = num(ourAt(last)) - num(ourAt(first));
  if (Math.abs(overall) < STEADY_OVERALL && Math.abs(step.change) < STEADY_STEP) {
    return { status: "steady", rank: ourAt(last), days: Math.max(1, Math.round((Date.parse(last) - Date.parse(first)) / DAY_MS)) };
  }

  const direction: "drop" | "rise" = step.change > 0 ? "drop" : "rise";
  const ourBefore = ourAt(step.from), ourAfter = ourAt(step.to);
  // Changes up to two weeks before the move can explain it (ranks take
  // days to react to a metadata update).
  const lookFrom = isoDay(Date.parse(step.from) - 14 * DAY_MS);

  const [ownEvents, competitorEvents, volumes, otherKeywords] = await Promise.all([
    listingEvents(supabase, app, app.storeId, app.bundleId, lookFrom),
    Promise.all(app.competitors.map(async (c) => {
      const bundleId = app.store === "android" ? c.storeId : c.bundleId;
      return bundleId ? { name: c.name, events: await listingEvents(admin, app, c.storeId, bundleId, lookFrom) } : { name: c.name, events: [] };
    })),
    supabase
      .from("keyword_volume_history")
      .select("recorded_on, score")
      .eq("term", term)
      .eq("store", app.store)
      .eq("country", app.country)
      .gte("recorded_on", daysAgo(WINDOW_DAYS + 14))
      .order("recorded_on", { ascending: true })
      .then(({ data }) => (data ?? []).filter((v) => v.score != null) as { recorded_on: string; score: number }[]),
    // Our rank on every keyword on the two days around the move. Filtered by
    // app and date, not keyword, so a long tracked list can't overflow the URL.
    fetchAllRows<{ keyword: string; recorded_on: string; position: number | null }>((a, b) =>
      supabase
        .from("keyword_rankings_history")
        .select("keyword, recorded_on, position")
        .eq("app_id", app.storeId)
        .eq("store", app.store)
        .eq("country", app.country)
        .in("recorded_on", [step.from, step.to])
        .range(a, b)
    ).then((r) => r.data),
  ]);

  // Each signal gets a strength; the list shows strongest first.
  const signals: (RankChangeSignal & { strength: number })[] = [];
  const add = (label: string, tone: RankChangeSignal["tone"], strength: number) => signals.push({ label, tone, strength });
  let summary: string | null = null;

  // 1. The keyword left (or entered) the title/subtitle.
  for (const e of ownEvents.filter((e) => e.date <= step.to)) {
    const wasIn = textCoversTerm(e.titleBefore, term), isIn = textCoversTerm(e.titleAfter, term);
    if (wasIn && !isIn) {
      add(`"${term}" left your title or subtitle on ${fmtDate(e.date)}`, "down", 5);
      if (direction === "drop") summary ??= `"${term}" was taken out of your title or subtitle shortly before the drop.`;
    } else if (!wasIn && isIn) {
      add(`"${term}" was added to your title or subtitle on ${fmtDate(e.date)}`, "up", 5);
      if (direction === "rise") summary ??= `"${term}" was added to your title or subtitle shortly before the rise.`;
    } else {
      add(`You changed your ${e.fields.join(", ")} on ${fmtDate(e.date)}`, "neutral", 3);
    }
  }

  // 2. Most keywords moved the same way that day: a store-wide update.
  const byKeyword = new Map<string, Map<string, number | null>>();
  for (const r of otherKeywords) {
    const m = byKeyword.get(r.keyword) ?? new Map<string, number | null>();
    m.set(r.recorded_on, r.position);
    byKeyword.set(r.keyword, m);
  }
  let compared = 0, sameWay = 0;
  for (const m of byKeyword.values()) {
    if (!m.has(step.from) || !m.has(step.to)) continue;
    compared++;
    const c = num(m.get(step.to)) - num(m.get(step.from));
    if (direction === "drop" ? c >= 3 : c <= -3) sameWay++;
  }
  if (compared >= STORE_WIDE_MIN_KEYWORDS && sameWay / compared >= STORE_WIDE_SHARE) {
    add(`${sameWay === compared ? `All ${compared}` : `${sameWay} of ${compared}`} of your keywords ${direction === "drop" ? "dropped" : "rose"} the same day`, direction === "drop" ? "down" : "up", 4);
    summary ??= `Most of your keywords ${direction === "drop" ? "dropped" : "rose"} the same day, which usually means a store ranking update, not something about this keyword.`;
  }

  // 3. Who moved around us.
  const at = (d: string) => new Map(rows
    .filter((r) => r.recorded_on === d && r.app_id !== app.storeId && r.position != null)
    .map((r) => [r.app_id, { name: r.app_name ?? r.app_id, position: r.position as number }]));
  const before = at(step.from), after = at(step.to);
  if (direction === "drop") {
    const passed = [...after.entries()]
      .filter(([id, a]) => a.position < num(ourAfter) && (!before.has(id) || before.get(id)!.position > num(ourBefore)))
      .sort(([, a], [, b]) => a.position - b.position)
      .map(([, a]) => `${a.name} (#${a.position})`);
    if (passed.length) {
      add(`Passed you: ${passed.slice(0, 3).join(", ")}${passed.length > 3 ? ` and ${passed.length - 3} more` : ""}`, "down", 3);
      summary ??= "Other apps moved ahead of you on this keyword.";
    }
  } else {
    const passed = [...before.entries()]
      .filter(([id, b]) => b.position < num(ourBefore) && (!after.has(id) || after.get(id)!.position > num(ourAfter)))
      .map(([, b]) => b.name);
    if (passed.length) add(`You passed ${passed.slice(0, 3).join(", ")}${passed.length > 3 ? ` and ${passed.length - 3} more` : ""}`, "up", 3);
  }

  // 4. Competitors who changed their listing in the same window.
  for (const c of competitorEvents) {
    for (const e of c.events.filter((e) => e.date <= step.to).slice(-1)) {
      add(`${c.name} changed its ${e.fields.join(", ")} on ${fmtDate(e.date)}`, "neutral", 2);
    }
  }

  // 5. Search demand moved.
  const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((s, x) => s + x, 0) / xs.length) : null);
  const volBefore = avg(volumes.filter((v) => v.recorded_on <= step.from).slice(-3).map((v) => v.score));
  const volAfter = avg(volumes.filter((v) => v.recorded_on >= step.to).slice(0, 3).map((v) => v.score));
  if (volBefore && volAfter != null && Math.abs(volAfter - volBefore) / volBefore >= 0.15) {
    add(`Search volume went from ${volBefore} to ${volAfter}`, volAfter < volBefore ? "down" : "up", 1);
  }

  // 6. This rank is normally jumpy.
  const recent = dates.slice(-10).map(ourAt).filter((p): p is number => p != null);
  if (recent.length >= 4) {
    const mean = recent.reduce((s, x) => s + x, 0) / recent.length;
    const spread = Math.round(Math.sqrt(recent.reduce((s, x) => s + (x - mean) ** 2, 0) / recent.length));
    if (spread >= 5) {
      add(`This rank often moves about ${spread} places between checks`, "neutral", 1);
      summary ??= "This rank moves around a lot between checks, so this may be normal noise.";
    }
  }

  return {
    status: "changed",
    direction,
    from: step.from,
    to: step.to,
    rankBefore: ourBefore,
    rankAfter: ourAfter,
    headline: `${direction === "drop" ? "Dropped" : "Rose"} from ${fmtRank(ourBefore)} to ${fmtRank(ourAfter)} between ${fmtDate(step.from)} and ${fmtDate(step.to)}`,
    summary: summary ?? "Nothing in your data clearly explains this move. Ranks sometimes shift without a visible cause.",
    signals: signals.sort((a, b) => b.strength - a.strength).slice(0, 6).map(({ label, tone }) => ({ label, tone })),
  };
}
