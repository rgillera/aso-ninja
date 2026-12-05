// Store worker: runs on the DigitalOcean droplets (see worker/README.md), not
// on Vercel. Drains the store_jobs queue (supabase/migrations/
// 20261205000001_store_worker_jobs.sql) to refresh every tracked keyword's
// rank daily. Each droplet has its own IP and so its own Apple rate limit;
// libs/apple-rate-limiter.ts's in-process queue is the real global limit here
// because there is exactly one process per IP.
//
// Two lanes run side by side, one per store, so an Apple 403 pause never
// holds up Google Play and the other way round.

import os from "node:os";
import { createAdminClient } from "@/libs/supabase/admin";
import { refreshKeyword, notifyRankChanges, type SignificantChange } from "@/libs/jobs/refresh-keyword";
import { startProxyServer, proxyStats } from "./proxy";
import { buildCombos, comboLabel, crawlCombo, type Combo } from "@/libs/jobs/market-crawl";
import { fetchAndSaveContact, markContactAttempted } from "@/libs/jobs/market-contact";
import { refreshListingMetadata, type MetadataListing } from "@/libs/jobs/metadata-refresh";
import type http from "node:http";

type Store = "ios" | "android";
type Kind = "rank_refresh" | "market_chart" | "market_contact" | "metadata_refresh";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Job = { id: number; kind: Kind; term: string; store: Store; country: string; payload: any };
type Outcome = "ok" | "failed" | "rate_limited";

const WORKER_ID = process.env.WORKER_ID || os.hostname();
const VERSION = process.env.WORKER_VERSION || "dev";
// User-search proxy for Vercel (worker/proxy.ts); off unless a secret is set.
const PROXY_SECRET = process.env.STORE_WORKER_SECRET;
const PROXY_PORT = Number(process.env.STORE_WORKER_PORT || 8787);

const CLAIM_BATCH = 10;
const IDLE_SLEEP_MS = 60_000;
const HEARTBEAT_MS = 30_000;
const ENQUEUE_EVERY_MS = 15 * 60_000;
// Flush rank-change pushes at least this often while a lane is busy, and
// always when it runs out of work.
const NOTIFY_EVERY_MS = 30 * 60_000;
// Apple pacing lives in enqueueAppleRequest (3.5s); Play has no shared queue
// for search + the 5 detail lookups, so space terms out to avoid bursts.
const ANDROID_GAP_MS = 1_500;
// Market jobs (libs/jobs/market-*.ts) rank below keyword refresh, so they
// only use lane time the daily rank jobs leave free. One chart is an RSS fetch
// plus a ratings lookup; a short pause keeps them from bursting.
const MARKET_GAP_MS = 2_000;
// Metadata snapshots (Pro timeline): every stale listing, once a day. The
// cap only guards against a runaway query.
const METADATA_MAX_PER_DAY = 20_000;
// Same-day retry for failed keyword refreshes: requeued once this long has
// passed since the failure (same 2h as the first keyword_refresh_failures
// backoff step), until a job has been tried this many times today.
const RANK_RETRY_AFTER_MS = 2 * 60 * 60_000;
const RANK_MAX_ATTEMPTS = 3;
// Contact jobs queued per day (one Play app() call each, on the Android lane).
// Queued 1,000 per 15-min enqueue (the API row cap), so the full amount is
// in the queue about 2.5 hours into the day.
const CONTACTS_PER_DAY = 10_000;
// Play returning nothing for this many apps in a row means it's throttling us
// (same rule as the old cron): pause the lane instead of marking them.
const CONTACT_MISSES_BEFORE_PAUSE = 8;
const PAUSE_MIN_MS = 60_000;
const PAUSE_MAX_MS = 15 * 60_000;

// Created in main() after the env check, so a missing var gets a clear message.
let supabase: ReturnType<typeof createAdminClient>;
let stopping = false;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Sleeps in short steps so SIGTERM doesn't wait out a long pause.
async function sleepUnlessStopping(ms: number) {
  const until = Date.now() + ms;
  while (!stopping && Date.now() < until) await sleep(Math.min(1_000, until - Date.now()));
}

type LaneState = {
  done: number;
  failed: number;
  rateLimited: number;
  current: string | null;
  pausedUntil: string | null;
  last403At: string | null;
  lastJobAt: string | null;
  idle: boolean;
  // Measured speed, for the admin page's capacity check: average wall time
  // per keyword (search, writes, Android gap), as a moving average, and time
  // lost to 403 pauses vs time spent working since start.
  avgJobMs: number | null;
  busyMs: number;
  pausedMs: number;
  // Metadata, market chart and contact jobs (done/failed above are keyword
  // refresh only).
  marketDone: number;
  marketFailed: number;
};

const newLane = (): LaneState => ({
  done: 0, failed: 0, rateLimited: 0, current: null, pausedUntil: null, last403At: null, lastJobAt: null, idle: false,
  avgJobMs: null, busyMs: 0, pausedMs: 0, marketDone: 0, marketFailed: 0,
});
const lanes: Record<Store, LaneState> = { ios: newLane(), android: newLane() };

// Weight of the newest job in avgJobMs: about the last 50 jobs count.
const AVG_WEIGHT = 0.04;

const changes: SignificantChange[] = [];
let lastNotifyAt = Date.now();
let lastEnqueue: { at: string; inserted: number | null; error: string | null } | null = null;
const startedAt = new Date().toISOString();
let publicIp: string | null = null;

async function flushNotifications() {
  if (!changes.length) { lastNotifyAt = Date.now(); return; }
  const batch = changes.splice(0, changes.length);
  try {
    await notifyRankChanges(supabase, batch);
  } catch (err) {
    console.error("[notify] failed", err);
  }
  lastNotifyAt = Date.now();
}

const today = () => new Date().toISOString().split("T")[0];

async function insertJobs(rows: object[]) {
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await supabase
      .from("store_jobs")
      .upsert(rows.slice(i, i + 500), { onConflict: "kind,term,store,country,run_date", ignoreDuplicates: true });
    if (error) throw new Error(error.message);
  }
}

// Every Pro-and-above listing (apps and competitors) without today's metadata
// snapshot. Re-run every 15 min, so apps added during the day are picked up;
// a listing already queued today is ignored, even if its job failed.
async function enqueueMetadata() {
  const { data, error } = await supabase.rpc("stale_metadata_apps", { p_today: today(), p_limit: METADATA_MAX_PER_DAY });
  if (error) throw new Error(error.message);
  const listings = (data ?? []) as MetadataListing[];
  if (!listings.length) return;
  await insertJobs(listings.map((l) => ({
    kind: "metadata_refresh", term: `${l.store_id}|${l.bundle_id}`, store: l.store, country: (l.country ?? "US").toLowerCase(),
    priority: -1, payload: l,
  })));
}

// Every chart combo once a day, and up to CONTACTS_PER_DAY pending Android
// contacts. Idempotent like the rank enqueue: duplicates for today are ignored.
async function enqueueMarket() {
  const { count: charts } = await supabase.from("store_jobs").select("id", { count: "exact", head: true })
    .eq("kind", "market_chart").eq("run_date", today());
  if (!charts) {
    const combos = buildCombos();
    await insertJobs(combos.map((c) => ({
      kind: "market_chart", term: comboLabel(c), store: c.store, country: c.country.toLowerCase(),
      priority: -2, payload: { chart: c.chart, category: c.category },
    })));
    console.log(`[enqueue] queued ${combos.length} market chart job(s)`);
  }

  const { count: contacts } = await supabase.from("store_jobs").select("id", { count: "exact", head: true })
    .eq("kind", "market_contact").eq("run_date", today());
  const room = CONTACTS_PER_DAY - (contacts ?? 0);
  if (room > 0) {
    const { data: pending, error } = await supabase
      .from("market_apps")
      .select("id, store_id, last_country")
      .eq("store", "android")
      .is("contact_fetched_at", null)
      .order("last_seen_at", { ascending: false })
      .limit(room);
    if (error) throw new Error(error.message);
    if (pending?.length) {
      await insertJobs(pending.map((a) => ({
        kind: "market_contact", term: a.id, store: "android", country: (a.last_country ?? "US").toLowerCase(),
        priority: -3, payload: { store_id: a.store_id, last_country: a.last_country },
      })));
    }
  }
}

// Puts today's failed keyword jobs back in the queue (priority unchanged, so
// daily terms still go first). Without this a Pro keyword that failed once
// would wait for tomorrow's queue; the Vercel cron only picks up terms 7+
// days stale. Every worker runs it; the update is the same either way.
async function requeueFailedRank() {
  const { data, error } = await supabase
    .from("store_jobs")
    .update({ status: "queued", error: null, finished_at: null })
    .eq("kind", "rank_refresh")
    .eq("run_date", today())
    .eq("status", "failed")
    .lt("attempts", RANK_MAX_ATTEMPTS)
    .lt("finished_at", new Date(Date.now() - RANK_RETRY_AFTER_MS).toISOString())
    .select("id");
  if (error) throw new Error(error.message);
  if (data?.length) console.log(`[enqueue] retrying ${data.length} failed keyword job(s)`);
}

async function enqueueDaily() {
  const { data, error } = await supabase.rpc("enqueue_daily_rank_jobs");
  lastEnqueue = { at: new Date().toISOString(), inserted: (data as number | null) ?? null, error: error?.message ?? null };
  if (error) console.error("[enqueue] failed", error.message);
  else if (data) console.log(`[enqueue] queued ${data} job(s)`);
  try {
    await requeueFailedRank();
  } catch (err) {
    console.error("[enqueue] keyword retry failed", (err as Error).message);
  }
  try {
    await enqueueMetadata();
  } catch (err) {
    console.error("[enqueue] metadata jobs failed", (err as Error).message);
  }
  try {
    await enqueueMarket();
  } catch (err) {
    console.error("[enqueue] market jobs failed", (err as Error).message);
  }
}

async function heartbeat() {
  const { error } = await supabase.from("worker_heartbeats").upsert({
    worker_id: WORKER_ID,
    ip: publicIp,
    version: VERSION,
    started_at: startedAt,
    last_seen_at: new Date().toISOString(),
    state: {
      lanes,
      pendingNotifications: changes.length,
      lastEnqueue,
      stopping,
      proxy: PROXY_SECRET ? proxyStats : null,
      memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
    },
  });
  if (error) console.error("[heartbeat] failed", error.message);
}

async function finishJob(job: Job, status: "done" | "failed", error: string | null = null) {
  await supabase
    .from("store_jobs")
    .update({ status, error, finished_at: new Date().toISOString(), locked_by: null, locked_at: null })
    .eq("id", job.id);
}

// Puts jobs this worker claimed but didn't run back in the queue (403 pause,
// shutdown) without counting it as an attempt.
async function releaseJobs(jobs: Job[]) {
  if (!jobs.length) return;
  const { error } = await supabase.rpc("release_store_jobs", { p_ids: jobs.map((j) => j.id) });
  // Not fatal: claim_store_jobs requeues anything left running after 15 min.
  if (error) console.error("[release] failed", error.message);
}

let contactMisses = 0;

async function runJob(job: Job): Promise<{ outcome: Outcome; error?: string }> {
  if (job.kind === "rank_refresh") return { outcome: await refreshKeyword(supabase, job, changes) };

  if (job.kind === "metadata_refresh") {
    const result = await refreshListingMetadata(supabase, job.payload as MetadataListing);
    return result === "ok" ? { outcome: "ok" } : { outcome: "failed", error: "metadata fetch failed" };
  }

  if (job.kind === "market_chart") {
    const combo: Combo = { store: job.store, country: job.country.toUpperCase(), chart: job.payload?.chart, category: job.payload?.category ?? null };
    const result = await crawlCombo(supabase, combo);
    await sleepUnlessStopping(MARKET_GAP_MS);
    return "error" in result ? { outcome: "failed", error: result.error } : { outcome: "ok" };
  }

  // market_contact
  const result = await fetchAndSaveContact(supabase, { id: job.term, store_id: job.payload?.store_id, last_country: job.payload?.last_country ?? null });
  if (result.status === "missing") {
    contactMisses++;
    if (contactMisses >= CONTACT_MISSES_BEFORE_PAUSE) { contactMisses = 0; return { outcome: "rate_limited" }; }
    await markContactAttempted(supabase, job.term);
    return { outcome: "ok" };
  }
  contactMisses = 0;
  return result.status === "failed" ? { outcome: "failed", error: result.error } : { outcome: "ok" };
}

async function runLane(store: Store) {
  const lane = lanes[store];
  let pauseMs = PAUSE_MIN_MS;

  while (!stopping) {
    const { data, error } = await supabase.rpc("claim_store_jobs", { p_worker: WORKER_ID, p_store: store, p_limit: CLAIM_BATCH });
    if (error) {
      console.error(`[${store}] claim failed`, error.message);
      await sleepUnlessStopping(IDLE_SLEEP_MS);
      continue;
    }

    const jobs = (data ?? []) as Job[];
    if (!jobs.length) {
      lane.idle = true;
      await flushNotifications();
      await sleepUnlessStopping(IDLE_SLEEP_MS);
      continue;
    }
    lane.idle = false;

    for (let i = 0; i < jobs.length; i++) {
      const job = jobs[i];
      if (stopping) { await releaseJobs(jobs.slice(i)); break; }

      lane.current = job.kind === "rank_refresh" ? `${job.term} (${job.country})`
        : job.kind === "market_chart" ? `chart ${job.term}`
        : job.kind === "metadata_refresh" ? `metadata ${job.payload?.store_id || job.payload?.bundle_id} (${job.country})`
        : `contact ${job.payload?.store_id ?? job.term}`;
      const jobStartedAt = Date.now();
      const { outcome, error: jobError } = await runJob(job);
      lane.current = null;
      lane.lastJobAt = new Date().toISOString();

      const isRank = job.kind === "rank_refresh";
      if (outcome === "ok") {
        if (isRank) lane.done++; else lane.marketDone++;
        pauseMs = PAUSE_MIN_MS;
        await finishJob(job, "done");
      } else if (outcome === "failed") {
        if (isRank) lane.failed++; else lane.marketFailed++;
        await finishJob(job, "failed", jobError ?? "refresh failed (recorded in keyword_refresh_failures)");
      } else {
        // Apple's per-IP limit: hand this job and the rest of the batch back,
        // then back off (doubling, capped) before asking for more.
        lane.rateLimited++;
        lane.last403At = new Date().toISOString();
        lane.pausedUntil = new Date(Date.now() + pauseMs).toISOString();
        console.warn(`[${store}] rate limited (${job.kind}), pausing ${Math.round(pauseMs / 1000)}s`);
        await releaseJobs(jobs.slice(i));
        const pauseStartedAt = Date.now();
        await sleepUnlessStopping(pauseMs);
        lane.pausedMs += Date.now() - pauseStartedAt;
        lane.pausedUntil = null;
        pauseMs = Math.min(pauseMs * 2, PAUSE_MAX_MS);
        break;
      }

      if (store === "android") await sleepUnlessStopping(ANDROID_GAP_MS);
      // Speed for the capacity check is keyword refresh only; market jobs run
      // in whatever time is left over.
      if (job.kind === "rank_refresh") {
        const jobMs = Date.now() - jobStartedAt;
        lane.busyMs += jobMs;
        lane.avgJobMs = lane.avgJobMs === null ? jobMs : Math.round(lane.avgJobMs + AVG_WEIGHT * (jobMs - lane.avgJobMs));
      }
      if (Date.now() - lastNotifyAt > NOTIFY_EVERY_MS) await flushNotifications();
    }
  }
}

async function every(ms: number, fn: () => Promise<void>) {
  while (!stopping) {
    try { await fn(); } catch (err) { console.error(err); }
    await sleepUnlessStopping(ms);
  }
}

async function lookupPublicIp() {
  try {
    const res = await fetch("https://api.ipify.org");
    if (res.ok) publicIp = (await res.text()).trim();
  } catch {
    // Only shown on the admin page; the worker runs fine without it.
  }
}

async function main() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
    process.exit(1);
  }
  supabase = createAdminClient();

  for (const sig of ["SIGTERM", "SIGINT"] as const) {
    process.on(sig, () => {
      if (stopping) return;
      console.log(`[worker] ${sig}: finishing current job(s)`);
      stopping = true;
    });
  }

  await lookupPublicIp();
  let proxyServer: http.Server | null = null;
  if (PROXY_SECRET) proxyServer = startProxyServer(PROXY_PORT, PROXY_SECRET);
  else console.log("[proxy] STORE_WORKER_SECRET not set, user-search proxy off");
  console.log(`[worker] ${WORKER_ID} ${VERSION} starting (ip ${publicIp ?? "unknown"})`);

  await Promise.all([
    every(HEARTBEAT_MS, heartbeat),
    every(ENQUEUE_EVERY_MS, enqueueDaily),
    runLane("ios"),
    runLane("android"),
  ]);

  proxyServer?.close();
  await flushNotifications();
  await heartbeat();
  console.log("[worker] stopped");
  process.exit(0);
}

main();
