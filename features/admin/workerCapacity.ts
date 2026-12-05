// Capacity check for the admin Workers page: can the online workers refresh
// every keyword that's due each day, and when to add another droplet.
//
// Demand (rank_refresh_demand RPC): daily terms (any Pro-or-above tracker)
// + weekly terms / 7, per store. Capacity: per-worker speed measured by the
// worker itself (lane.avgJobMs, a moving average of wall time per keyword,
// with 403 pause time taken off) x online workers. Each store is its own
// lane on every worker, so they're checked separately.

export type Store = "ios" | "android";

export type DemandRow = { store: Store; daily_terms: number; weekly_terms: number };

export type LaneSpeed = { avgJobMs: number | null; busyMs: number; pausedMs: number };

export type CapacityStatus = "ok" | "busy" | "almost_full" | "over" | "no_workers";

export type StoreCapacity = {
  store: Store;
  dailyTerms: number;
  weeklyTerms: number;
  neededPerDay: number;
  onlineWorkers: number;
  avgJobMs: number;
  measured: boolean;
  pauseShare: number;
  perWorkerPerDay: number;
  capacityPerDay: number;
  usage: number;
  status: CapacityStatus;
  workersNeeded: number;
  addWorkers: number;
  // Daily (Pro) keywords that still fit before usage reaches the target.
  roomForDaily: number;
  todayRemaining: number;
  todayFinishAt: string | null;
  todayFinishesInTime: boolean;
  yesterdayNotReached: number;
};

// Keep usage under this so there's slack for 403 pauses, busy days and
// the user-search traffic that will share these IPs later.
export const TARGET_USAGE = 0.8;
const BUSY_AT = 0.6;

// Used until a worker has measured itself: iOS is paced at 3.5s per search
// plus writes; Android does 1 search + 5 detail lookups + a 1.5s gap.
const DEFAULT_JOB_MS: Record<Store, number> = { ios: 4_000, android: 8_000 };
const DAY_MS = 86_400_000;

export const STATUS_RANK: Record<CapacityStatus, number> = { ok: 0, busy: 1, almost_full: 2, over: 3, no_workers: 4 };

export function computeStoreCapacity(input: {
  store: Store;
  demand: DemandRow | undefined;
  onlineLanes: LaneSpeed[];
  todayRemaining: number;
  yesterdayNotReached: number;
  now: number;
}): StoreCapacity {
  const { store, demand, onlineLanes, todayRemaining, yesterdayNotReached, now } = input;
  const dailyTerms = Number(demand?.daily_terms ?? 0);
  const weeklyTerms = Number(demand?.weekly_terms ?? 0);
  const neededPerDay = dailyTerms + Math.ceil(weeklyTerms / 7);

  const measuredLanes = onlineLanes.filter((l) => l.avgJobMs !== null && l.avgJobMs > 0);
  const measured = measuredLanes.length > 0;
  const avgJobMs = measured
    ? measuredLanes.reduce((sum, l) => sum + (l.avgJobMs as number), 0) / measuredLanes.length
    : DEFAULT_JOB_MS[store];

  const busy = onlineLanes.reduce((sum, l) => sum + l.busyMs, 0);
  const paused = onlineLanes.reduce((sum, l) => sum + l.pausedMs, 0);
  const pauseShare = busy + paused > 0 ? paused / (busy + paused) : 0;

  const onlineWorkers = onlineLanes.length;
  const perWorkerPerDay = Math.floor((DAY_MS / avgJobMs) * (1 - pauseShare));
  const capacityPerDay = onlineWorkers * perWorkerPerDay;
  const usage = capacityPerDay > 0 ? neededPerDay / capacityPerDay : neededPerDay > 0 ? Infinity : 0;

  let status: CapacityStatus =
    onlineWorkers === 0 ? (neededPerDay > 0 ? "no_workers" : "ok")
      : usage >= 1 ? "over"
      : usage >= TARGET_USAGE ? "almost_full"
      : usage >= BUSY_AT ? "busy"
      : "ok";
  // Measured shortfall beats the estimate: yesterday's queue didn't finish.
  if (yesterdayNotReached > 0 && STATUS_RANK[status] < STATUS_RANK.almost_full) status = "almost_full";

  const workersNeeded = perWorkerPerDay > 0 ? Math.max(1, Math.ceil(neededPerDay / (perWorkerPerDay * TARGET_USAGE))) : 1;
  const addWorkers = Math.max(0, workersNeeded - onlineWorkers);
  const roomForDaily = Math.max(0, Math.floor(capacityPerDay * TARGET_USAGE - neededPerDay));

  // Today's queue resets at UTC midnight (store_jobs.run_date = current_date).
  let todayFinishAt: string | null = null;
  let todayFinishesInTime = todayRemaining === 0;
  if (todayRemaining > 0 && capacityPerDay > 0) {
    const finish = now + (todayRemaining / capacityPerDay) * DAY_MS;
    const midnight = new Date(now);
    midnight.setUTCHours(24, 0, 0, 0);
    todayFinishAt = new Date(finish).toISOString();
    todayFinishesInTime = finish <= midnight.getTime();
  }

  // Today's queue can't finish before the reset at the current speed.
  if (onlineWorkers > 0 && todayRemaining > 0 && !todayFinishesInTime && STATUS_RANK[status] < STATUS_RANK.over) status = "over";

  return {
    store, dailyTerms, weeklyTerms, neededPerDay, onlineWorkers, avgJobMs: Math.round(avgJobMs), measured, pauseShare,
    perWorkerPerDay, capacityPerDay, usage, status, workersNeeded, addWorkers, roomForDaily,
    todayRemaining, todayFinishAt, todayFinishesInTime, yesterdayNotReached,
  };
}

// ── Shared by the Workers page and the worker-alerts cron ──────────────────

export type SummaryRow = { run_date: string; store: string; status: string; jobs: number };

// Heartbeat every 30s; three missed beats counts as offline.
export const OFFLINE_AFTER_MS = 90_000;

export type HeartbeatLike = {
  last_seen_at: string;
  state?: { stopping?: boolean; lanes?: Partial<Record<Store, { avgJobMs?: number | null; busyMs?: number; pausedMs?: number }>> } | null;
};

export function isOnline(w: HeartbeatLike, now: number): boolean {
  return now - new Date(w.last_seen_at).getTime() < OFFLINE_AFTER_MS && !w.state?.stopping;
}

export function summaryCounts(summary: SummaryRow[], date: string, store: string) {
  const c = { queued: 0, running: 0, done: 0, failed: 0, skipped: 0, total: 0 };
  for (const r of summary) {
    if (r.run_date !== date || r.store !== store) continue;
    const n = Number(r.jobs);
    if (r.status in c) c[r.status as keyof typeof c] += n;
    c.total += n;
  }
  return c;
}

// Both stores' capacity from the raw page data (store_jobs_summary rows,
// rank_refresh_demand rows, worker_heartbeats rows).
export function computeCapacity(input: { workers: HeartbeatLike[]; summary: SummaryRow[]; demand: DemandRow[]; today: string; now: number }): StoreCapacity[] {
  const { workers, summary, demand, today, now } = input;
  const online = workers.filter((w) => isOnline(w, now));
  const yesterday = new Date(new Date(today + "T00:00:00Z").getTime() - 86_400_000).toISOString().split("T")[0];
  return (["ios", "android"] as const).map((store) => {
    const t = summaryCounts(summary, today, store);
    const y = summaryCounts(summary, yesterday, store);
    return computeStoreCapacity({
      store,
      demand: demand.find((d) => d.store === store),
      onlineLanes: online.map((w) => {
        const lane = w.state?.lanes?.[store];
        return { avgJobMs: lane?.avgJobMs ?? null, busyMs: lane?.busyMs ?? 0, pausedMs: lane?.pausedMs ?? 0 };
      }),
      todayRemaining: t.queued + t.running,
      yesterdayNotReached: y.queued + y.running + y.skipped,
      now,
    });
  });
}

// ── Per-worker health (Workers page) ───────────────────────────────────────
//
// 0-100 per worker, from its own lanes: 100 x (1 - load) x (1 - fail rate).
// Load = this worker's even share of the day's keywords / what it can do in a
// day at its own measured speed (403 pause time taken off). The worker's
// health is its weaker lane. Offline = 0. The bands match the capacity
// thresholds: under 20 is the same as usage past the 80% line.

export const HEALTH_ADD_BELOW = Math.round((1 - TARGET_USAGE) * 100); // 20
export const HEALTH_BUSY_BELOW = Math.round((1 - BUSY_AT) * 100); // 40

export type HealthBand = "healthy" | "busy" | "add" | "offline";

export type LaneHealth = {
  store: Store;
  health: number;
  load: number;
  failRate: number;
  pauseShare: number;
  reason: string;
};

export type WorkerHealth = { health: number; band: HealthBand; lanes: LaneHealth[]; weakest: LaneHealth | null };

type HealthLane = { avgJobMs?: number | null; busyMs?: number; pausedMs?: number; done?: number; failed?: number };

// Fail rate only counts once a lane has run enough jobs to mean something.
const MIN_JOBS_FOR_FAIL_RATE = 20;

export function healthBand(health: number): Exclude<HealthBand, "offline"> {
  return health < HEALTH_ADD_BELOW ? "add" : health < HEALTH_BUSY_BELOW ? "busy" : "healthy";
}

export function computeWorkerHealth(
  worker: { last_seen_at: string; state?: { stopping?: boolean; lanes?: Partial<Record<Store, HealthLane>> } | null },
  capacity: StoreCapacity[],
  now: number,
): WorkerHealth {
  if (!isOnline(worker, now)) return { health: 0, band: "offline", lanes: [], weakest: null };

  const lanes = capacity.map((c): LaneHealth => {
    const lane = worker.state?.lanes?.[c.store];
    const avgJobMs = lane?.avgJobMs && lane.avgJobMs > 0 ? lane.avgJobMs : c.avgJobMs;
    const busy = lane?.busyMs ?? 0;
    const paused = lane?.pausedMs ?? 0;
    const pauseShare = busy + paused > 0 ? paused / (busy + paused) : 0;
    const perDay = (DAY_MS / avgJobMs) * (1 - pauseShare);
    const share = c.onlineWorkers > 0 ? c.neededPerDay / c.onlineWorkers : c.neededPerDay;
    const load = perDay > 0 ? share / perDay : share > 0 ? Infinity : 0;

    const done = lane?.done ?? 0;
    const failed = lane?.failed ?? 0;
    const failRate = done + failed >= MIN_JOBS_FOR_FAIL_RATE ? failed / (done + failed) : 0;

    const health = Math.max(0, Math.min(100, Math.round(100 * (1 - Math.min(1, load)) * (1 - failRate))));
    const reason =
      failRate >= 0.05 ? `${Math.round(failRate * 100)}% of jobs failing`
        : pauseShare >= 0.05 ? `${Math.round(pauseShare * 100)}% of time paused by 403s`
        : `${Number.isFinite(load) ? Math.round(load * 100) : 100}% loaded`;
    return { store: c.store, health, load, failRate, pauseShare, reason };
  });

  const weakest = lanes.reduce<LaneHealth | null>((a, b) => (!a || b.health < a.health ? b : a), null);
  const health = weakest?.health ?? 100;
  return { health, band: healthBand(health), lanes, weakest };
}
