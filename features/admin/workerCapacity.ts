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
