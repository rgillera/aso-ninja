"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ServerStackIcon, ArrowPathIcon, ChevronRightIcon } from "@heroicons/react/24/outline";
import { computeCapacity, computeWorkerHealth, healthBand, HEALTH_ADD_BELOW, summaryCounts, isOnline, OFFLINE_AFTER_MS, STATUS_RANK, TARGET_USAGE, type CapacityStatus, type HealthBand, type WorkerHealth, type DemandRow, type StoreCapacity } from "@/features/admin/workerCapacity";

// Data from worker/index.ts (worker_heartbeats.state) and the store_jobs
// queue (supabase/migrations/20261205000001_store_worker_jobs.sql).

type Lane = {
  done: number;
  failed: number;
  rateLimited: number;
  current: string | null;
  pausedUntil: string | null;
  last403At: string | null;
  lastJobAt: string | null;
  idle: boolean;
  avgJobMs?: number | null;
  busyMs?: number;
  pausedMs?: number;
};

export type WorkerRow = {
  worker_id: string;
  ip: string | null;
  version: string | null;
  started_at: string;
  last_seen_at: string;
  state: {
    lanes?: { ios?: Lane; android?: Lane };
    pendingNotifications?: number;
    lastEnqueue?: { at: string; inserted: number | null; error: string | null } | null;
    stopping?: boolean;
    memoryMb?: number;
    // User-search proxy (worker/proxy.ts); null when it's off on that worker.
    proxy?: {
      served: number; busy: number; upstream403: number; errors: number; rejected: number; avgWaitMs: number | null; lastServedAt: string | null;
      byRoute?: Partial<Record<"search" | "lookup" | "page" | "hints", { served: number; busy: number; upstream403: number }>>;
    } | null;
  };
};

export type JobSummaryRow = { run_date: string; store: "ios" | "android"; status: string; jobs: number };

export type KindSummaryRow = { kind: string; store: "ios" | "android"; status: string; jobs: number };

export type FailedJobRow = {
  id: number;
  term: string;
  store: "ios" | "android";
  country: string;
  attempts: number;
  error: string | null;
  finished_at: string | null;
  locked_by: string | null;
};

type Props = {
  workers: WorkerRow[];
  summary: JobSummaryRow[];
  failed: FailedJobRow[];
  demand: DemandRow[];
  kinds: KindSummaryRow[] | null;
  today: string;
  renderedAt: string;
};

const AUTO_REFRESH_MS = 30_000;

const STORES = ["ios", "android"] as const;
const STORE_LABEL: Record<(typeof STORES)[number], string> = { ios: "App Store", android: "Google Play" };

function ago(iso: string | null | undefined, now: number): string {
  if (!iso) return "never";
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ${m % 60}m ago`;
  return `${Math.floor(h / 24)}d ago`;
}

function until(iso: string | null | undefined, now: number): string | null {
  if (!iso) return null;
  const s = Math.round((new Date(iso).getTime() - now) / 1000);
  if (s <= 0) return null;
  return s < 60 ? `${s}s` : `${Math.round(s / 60)}m`;
}

const counts = summaryCounts;

export default function AdminWorkersPage({ workers, summary, failed, demand, kinds, today, renderedAt }: Props) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  // Server render time, so "ago" labels match the data they describe.
  const now = new Date(renderedAt).getTime();

  useEffect(() => {
    const id = setInterval(() => startRefresh(() => router.refresh()), AUTO_REFRESH_MS);
    return () => clearInterval(id);
  }, [router]);

  const dates = [...new Set(summary.map((r) => r.run_date))].sort().reverse();
  const onlineCount = workers.filter((w) => isOnline(w, now)).length;
  const capacity = computeCapacity({ workers, summary, demand, today, now });

  return (
    <div className="p-6">
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="flex items-center gap-3">
          <div className="flex size-9 items-center justify-center rounded-xl bg-white/[0.06] light:bg-black/[0.05]">
            <ServerStackIcon className="size-4.5 text-gray-300 light:text-gray-700" />
          </div>
          <div className="flex-1">
            <h1 className="text-lg font-semibold text-white light:text-gray-900">Super Admin · Workers</h1>
            <p className="text-xs text-gray-500">
              {onlineCount} of {workers.length} worker{workers.length === 1 ? "" : "s"} online · rank refresh: daily for Pro and above, weekly for Free · updates every 30s
            </p>
          </div>
          <button
            type="button"
            onClick={() => startRefresh(() => router.refresh())}
            disabled={refreshing}
            className="flex items-center gap-1.5 rounded-lg bg-white/[0.06] light:bg-black/[0.05] px-3 py-1.5 text-xs font-medium text-gray-300 light:text-gray-700 hover:bg-white/[0.10] light:hover:bg-black/[0.08] disabled:opacity-50"
          >
            <ArrowPathIcon className={`size-3.5 ${refreshing ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>

        <WorkerHealthPanel workers={workers} capacity={capacity} now={now} />

        <CapacityPanel capacity={capacity} onlineCount={onlineCount} now={now} />

        {/* Today's progress */}
        <div className="grid gap-4 sm:grid-cols-2">
          {STORES.map((store) => {
            const c = counts(summary, today, store);
            const finished = c.done + c.failed;
            const pct = c.total ? Math.round((finished / c.total) * 100) : 0;
            return (
              <div key={store} className="rounded-2xl bg-[#141417] light:bg-white p-5 shadow-lg shadow-black/20">
                <div className="flex items-center gap-2 mb-3">
                  <img src={store === "ios" ? "/app-store.svg" : "/google-play.svg"} alt="" className="size-4" />
                  <span className="text-sm font-medium text-white light:text-gray-900">{STORE_LABEL[store]} today</span>
                  <span className="ml-auto text-sm font-semibold tabular-nums text-white light:text-gray-900">{pct}%</span>
                </div>
                <div className="h-2 rounded-full bg-white/[0.06] light:bg-black/[0.06] overflow-hidden flex">
                  <div className="bg-emerald-500" style={{ width: `${c.total ? (c.done / c.total) * 100 : 0}%` }} />
                  <div className="bg-red-500" style={{ width: `${c.total ? (c.failed / c.total) * 100 : 0}%` }} />
                  <div className="bg-indigo-500" style={{ width: `${c.total ? (c.running / c.total) * 100 : 0}%` }} />
                </div>
                <div className="mt-3 grid grid-cols-4 gap-2 text-xs">
                  <Stat label="Done" value={c.done} className="text-emerald-400 light:text-emerald-600" />
                  <Stat label="Failed" value={c.failed} className="text-red-400 light:text-red-600" />
                  <Stat label="Running" value={c.running} className="text-indigo-400 light:text-indigo-600" />
                  <Stat label="Queued" value={c.queued} className="text-gray-300 light:text-gray-700" />
                </div>
                {c.total === 0 && <p className="mt-3 text-xs text-gray-500">Nothing queued today yet.</p>}
              </div>
            );
          })}
        </div>

        {kinds && <MarketJobsPanel kinds={kinds} />}

        {/* Workers */}
        <div className="rounded-2xl bg-[#141417] light:bg-white overflow-hidden shadow-lg shadow-black/20">
          <div className="px-5 py-3 border-b border-white/[0.07] light:border-black/[0.08] text-sm font-medium text-white light:text-gray-900">
            Servers
          </div>
          {workers.length === 0 ? (
            <div className="px-5 py-10 text-center text-sm text-gray-500">No worker has checked in yet.</div>
          ) : (
            <div className="divide-y divide-white/[0.07] light:divide-black/[0.08]">
              {workers.map((w) => {
                const online = now - new Date(w.last_seen_at).getTime() < OFFLINE_AFTER_MS;
                const st = w.state ?? {};
                return (
                  <div key={w.worker_id} className="px-5 py-4">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className={`size-2 rounded-full ${online ? (st.stopping ? "bg-amber-400" : "bg-emerald-400") : "bg-red-500"}`} />
                      <span className="text-sm font-semibold text-white light:text-gray-900">{w.worker_id}</span>
                      <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium ${online ? "bg-emerald-500/10 text-emerald-400 light:text-emerald-700" : "bg-red-500/10 text-red-400 light:text-red-700"}`}>
                        {online ? (st.stopping ? "Stopping" : "Online") : "Offline"}
                      </span>
                      <span className="text-xs text-gray-500 font-mono">{w.ip ?? "IP unknown"}</span>
                      <span className="ml-auto text-xs text-gray-500">
                        seen {ago(w.last_seen_at, now)} · up since {ago(w.started_at, now)} · {st.memoryMb ?? "?"} MB · build {w.version ?? "?"}
                      </span>
                    </div>

                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                      {STORES.map((store) => {
                        const lane = st.lanes?.[store];
                        const paused = until(lane?.pausedUntil, now);
                        return (
                          <div key={store} className="rounded-xl bg-white/[0.03] light:bg-black/[0.03] px-3.5 py-3">
                            <div className="flex items-center gap-2 text-xs">
                              <img src={store === "ios" ? "/app-store.svg" : "/google-play.svg"} alt="" className="size-3.5" />
                              <span className="font-medium text-gray-300 light:text-gray-700">{STORE_LABEL[store]}</span>
                              <span className={`ml-auto rounded px-1.5 py-0.5 text-[11px] ${
                                !online ? "text-gray-500"
                                  : paused ? "bg-amber-500/10 text-amber-400 light:text-amber-700"
                                  : lane?.idle ? "text-gray-500"
                                  : "bg-indigo-500/10 text-indigo-400 light:text-indigo-700"
                              }`}>
                                {!online ? "n/a" : paused ? `Paused (403) ${paused}` : lane?.idle ? "Idle" : "Working"}
                              </span>
                            </div>
                            {lane ? (
                              <>
                                <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
                                  <Stat label="Done" value={lane.done} className="text-emerald-400 light:text-emerald-600" />
                                  <Stat label="Failed" value={lane.failed} className="text-red-400 light:text-red-600" />
                                  <Stat label="403s" value={lane.rateLimited} className="text-amber-400 light:text-amber-600" />
                                </div>
                                <p className="mt-2 text-[11px] text-gray-500 truncate">
                                  {lane.current ? `Now: ${lane.current}` : `Last job ${ago(lane.lastJobAt, now)}`}
                                  {lane.last403At ? ` · last 403 ${ago(lane.last403At, now)}` : ""}
                                </p>
                              </>
                            ) : (
                              <p className="mt-2 text-[11px] text-gray-500">No lane data.</p>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <p className="mt-2 text-[11px] text-gray-500">
                      {st.proxy
                        ? `Apple requests for Vercel: ${st.proxy.served.toLocaleString()} served${st.proxy.byRoute ? ` (${st.proxy.byRoute.search?.served ?? 0} searches, ${st.proxy.byRoute.lookup?.served ?? 0} lookups, ${st.proxy.byRoute.page?.served ?? 0} pages, ${st.proxy.byRoute.hints?.served ?? 0} hints)` : ""}, ${st.proxy.busy.toLocaleString()} sent elsewhere (busy), ${st.proxy.upstream403} Apple 403s${st.proxy.avgWaitMs !== null ? `, avg wait ${(st.proxy.avgWaitMs / 1000).toFixed(1)}s` : ""}${st.proxy.lastServedAt ? `, last ${ago(st.proxy.lastServedAt, now)}` : ""}${st.proxy.rejected ? `, ${st.proxy.rejected} rejected` : ""}`
                        : "User-search proxy off"}
                    </p>
                    <p className="mt-1 text-[11px] text-gray-500">
                      Counts since start · pending push digests: {st.pendingNotifications ?? 0}
                      {st.lastEnqueue
                        ? ` · last enqueue ${ago(st.lastEnqueue.at, now)}${st.lastEnqueue.error ? ` (error: ${st.lastEnqueue.error})` : ` (+${st.lastEnqueue.inserted ?? 0})`}`
                        : ""}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Last 7 days */}
        <div className="rounded-2xl bg-[#141417] light:bg-white overflow-hidden shadow-lg shadow-black/20">
          <div className="px-5 py-3 border-b border-white/[0.07] light:border-black/[0.08] text-sm font-medium text-white light:text-gray-900">
            Last 7 days
          </div>
          {dates.length === 0 ? (
            <div className="px-5 py-10 text-center text-sm text-gray-500">No jobs yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-gray-500">
                    <th className="px-5 py-2 font-medium">Date</th>
                    <th className="px-3 py-2 font-medium">Store</th>
                    <th className="px-3 py-2 font-medium text-right">Jobs</th>
                    <th className="px-3 py-2 font-medium text-right">Done</th>
                    <th className="px-3 py-2 font-medium text-right">Failed</th>
                    <th className="px-3 py-2 font-medium text-right">Not reached</th>
                    <th className="px-5 py-2 font-medium text-right">Completed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05] light:divide-black/[0.06]">
                  {dates.flatMap((date) =>
                    STORES.map((store) => {
                      const c = counts(summary, date, store);
                      if (!c.total) return null;
                      const notReached = c.queued + c.running + c.skipped;
                      return (
                        <tr key={`${date}-${store}`} className="text-gray-300 light:text-gray-700">
                          <td className="px-5 py-2 tabular-nums">{date === today ? "Today" : date}</td>
                          <td className="px-3 py-2">{STORE_LABEL[store]}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{c.total}</td>
                          <td className="px-3 py-2 text-right tabular-nums text-emerald-400 light:text-emerald-600">{c.done}</td>
                          <td className="px-3 py-2 text-right tabular-nums text-red-400 light:text-red-600">{c.failed}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{notReached}</td>
                          <td className="px-5 py-2 text-right tabular-nums">{Math.round((c.done / c.total) * 100)}%</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Today's failures */}
        <div className="rounded-2xl bg-[#141417] light:bg-white overflow-hidden shadow-lg shadow-black/20">
          <div className="px-5 py-3 border-b border-white/[0.07] light:border-black/[0.08] text-sm font-medium text-white light:text-gray-900">
            Failed today {failed.length ? `(latest ${failed.length})` : ""}
          </div>
          {failed.length === 0 ? (
            <div className="px-5 py-8 text-center text-sm text-gray-500">No failures today.</div>
          ) : (
            <div className="divide-y divide-white/[0.05] light:divide-black/[0.06]">
              {failed.map((j) => (
                <div key={j.id} className="flex items-center gap-3 px-5 py-2.5 text-xs">
                  <img src={j.store === "ios" ? "/app-store.svg" : "/google-play.svg"} alt="" className="size-3.5 shrink-0" />
                  <span className="font-medium text-gray-200 light:text-gray-800 truncate">{j.term}</span>
                  <span className="uppercase text-gray-500">{j.country}</span>
                  <span className="text-gray-500 truncate">{j.error ?? ""}</span>
                  <span className="ml-auto shrink-0 text-gray-500">{ago(j.finished_at, now)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value, className }: { label: string; value: number; className: string }) {
  return (
    <div>
      <div className={`text-sm font-semibold tabular-nums ${className}`}>{value.toLocaleString()}</div>
      <div className="text-gray-500">{label}</div>
    </div>
  );
}

const STATUS_STYLE: Record<CapacityStatus, { label: string; badge: string; bar: string; box: string }> = {
  ok: { label: "OK", badge: "bg-emerald-500/10 text-emerald-400 light:text-emerald-700", bar: "bg-emerald-500", box: "border-emerald-500/20" },
  busy: { label: "Getting busy", badge: "bg-sky-500/10 text-sky-400 light:text-sky-700", bar: "bg-sky-500", box: "border-sky-500/20" },
  almost_full: { label: "Almost full", badge: "bg-amber-500/10 text-amber-400 light:text-amber-700", bar: "bg-amber-500", box: "border-amber-500/30" },
  over: { label: "Over capacity", badge: "bg-red-500/10 text-red-400 light:text-red-700", bar: "bg-red-500", box: "border-red-500/40" },
  no_workers: { label: "No workers online", badge: "bg-red-500/10 text-red-400 light:text-red-700", bar: "bg-red-500", box: "border-red-500/40" },
};

function headline(worst: StoreCapacity, add: number, onlineCount: number): string {
  const pct = Math.round(worst.usage * 100);
  const addText = `Add ${add} more worker${add === 1 ? "" : "s"}`;
  switch (worst.status) {
    case "no_workers":
      return "No worker is online, so no keyword is being refreshed. Check the droplets.";
    case "over":
      return `Over capacity: workers can't refresh every due keyword each day (${pct}% of capacity). ${addText} now.`;
    case "almost_full":
      return worst.yesterdayNotReached > 0 && worst.usage < TARGET_USAGE
        ? `Yesterday's queue didn't finish (${worst.yesterdayNotReached.toLocaleString()} keywords not reached). ${add > 0 ? addText : "Add another worker"} if it happens again.`
        : `Almost full (${pct}% of capacity). ${add > 0 ? addText : "Add another worker"} soon.`;
    case "busy":
      return `Getting busy (${pct}% of capacity). Plan another worker before it passes ${Math.round(TARGET_USAGE * 100)}%.`;
    default:
      return `Plenty of room: ${onlineCount} worker${onlineCount === 1 ? "" : "s"} using ${pct}% of daily capacity.`;
  }
}

function CapacityPanel({ capacity, onlineCount, now }: { capacity: StoreCapacity[]; onlineCount: number; now: number }) {
  const worst = capacity.reduce((a, b) => (STATUS_RANK[b.status] > STATUS_RANK[a.status] || (b.status === a.status && b.usage > a.usage) ? b : a));
  const add = Math.max(...capacity.map((c) => c.addWorkers));
  const style = STATUS_STYLE[worst.status];
  const [open, setOpen] = useState(false);

  return (
    <div className={`rounded-2xl border ${style.box} bg-[#141417] light:bg-white p-5 shadow-lg shadow-black/20`}>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full flex-wrap items-center gap-2 text-left">
        <ChevronRightIcon className={`size-3.5 text-gray-500 transition-transform ${open ? "rotate-90" : ""}`} />
        <span className="text-sm font-medium text-white light:text-gray-900">Capacity details</span>
        <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium ${style.badge}`}>{style.label}</span>
        {add > 0 && (
          <span className="rounded-md bg-red-500/10 px-1.5 py-0.5 text-[11px] font-medium text-red-400 light:text-red-700">
            +{add} worker{add === 1 ? "" : "s"} needed
          </span>
        )}
        <span className="ml-auto text-xs text-gray-500">{open ? "Hide" : "Show"}</span>
      </button>
      {open && (<>
      <p className="mt-1.5 text-sm text-gray-300 light:text-gray-700">{headline(worst, add, onlineCount)}</p>

      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        {capacity.map((c) => {
          const s = STATUS_STYLE[c.status];
          const pct = Number.isFinite(c.usage) ? Math.round(c.usage * 100) : null;
          return (
            <div key={c.store} className="rounded-xl bg-white/[0.03] light:bg-black/[0.03] px-4 py-3.5">
              <div className="flex items-center gap-2 text-xs">
                <img src={c.store === "ios" ? "/app-store.svg" : "/google-play.svg"} alt="" className="size-3.5" />
                <span className="font-medium text-gray-300 light:text-gray-700">{STORE_LABEL[c.store]}</span>
                <span className={`ml-auto rounded px-1.5 py-0.5 text-[11px] ${s.badge}`}>{s.label}</span>
              </div>

              <div className="mt-3 flex items-baseline gap-1.5">
                <span className="text-xl font-semibold tabular-nums text-white light:text-gray-900">{pct === null ? "n/a" : `${pct}%`}</span>
                <span className="text-xs text-gray-500">of daily capacity used</span>
              </div>
              <div className="relative mt-2 h-2 rounded-full bg-white/[0.06] light:bg-black/[0.06] overflow-hidden">
                <div className={`h-full ${s.bar}`} style={{ width: `${Math.min(100, pct ?? 100)}%` }} />
                {/* Target line: add a worker before usage crosses it. */}
                <div className="absolute inset-y-0 w-px bg-white/60 light:bg-black/40" style={{ left: `${TARGET_USAGE * 100}%` }} />
              </div>

              <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
                <dt className="text-gray-500">Needed per day</dt>
                <dd className="text-right tabular-nums text-gray-300 light:text-gray-700">{c.neededPerDay.toLocaleString()}</dd>
                <dt className="text-gray-500 pl-2">Daily keywords (Pro+)</dt>
                <dd className="text-right tabular-nums text-gray-400 light:text-gray-600">{c.dailyTerms.toLocaleString()}</dd>
                <dt className="text-gray-500 pl-2">Weekly keywords (Free)</dt>
                <dd className="text-right tabular-nums text-gray-400 light:text-gray-600">{c.weeklyTerms.toLocaleString()} (÷7)</dd>
                <dt className="text-gray-500">Capacity per day</dt>
                <dd className="text-right tabular-nums text-gray-300 light:text-gray-700">
                  {c.capacityPerDay.toLocaleString()} <span className="text-gray-500">({c.onlineWorkers} × {c.perWorkerPerDay.toLocaleString()})</span>
                </dd>
                <dt className="text-gray-500">Speed</dt>
                <dd className="text-right tabular-nums text-gray-300 light:text-gray-700">
                  {(c.avgJobMs / 1000).toFixed(1)}s per keyword{c.measured ? "" : " (estimate)"}
                  {c.pauseShare > 0.01 ? `, ${Math.round(c.pauseShare * 100)}% lost to 403s` : ""}
                </dd>
                <dt className="text-gray-500">Room left</dt>
                <dd className="text-right tabular-nums text-gray-300 light:text-gray-700">
                  {c.roomForDaily > 0 ? `~${c.roomForDaily.toLocaleString()} more daily keywords` : "none"}
                </dd>
                <dt className="text-gray-500">Workers needed</dt>
                <dd className={`text-right tabular-nums ${c.addWorkers > 0 ? "text-red-400 light:text-red-600 font-medium" : "text-gray-300 light:text-gray-700"}`}>
                  {c.workersNeeded} (online {c.onlineWorkers})
                </dd>
                <dt className="text-gray-500">Today</dt>
                <dd className={`text-right tabular-nums ${c.todayFinishesInTime ? "text-gray-300 light:text-gray-700" : "text-amber-400 light:text-amber-600"}`}>
                  {c.todayRemaining === 0
                    ? "all done"
                    : c.todayFinishAt
                      ? `${c.todayRemaining.toLocaleString()} left, done ${finishLabel(c.todayFinishAt, now)}${c.todayFinishesInTime ? "" : " (after reset)"}`
                      : `${c.todayRemaining.toLocaleString()} left, not moving`}
                </dd>
                {c.yesterdayNotReached > 0 && (
                  <>
                    <dt className="text-amber-400 light:text-amber-600">Yesterday</dt>
                    <dd className="text-right tabular-nums text-amber-400 light:text-amber-600">{c.yesterdayNotReached.toLocaleString()} not reached</dd>
                  </>
                )}
              </dl>
            </div>
          );
        })}
      </div>
      <p className="mt-3 text-[11px] text-gray-500">
        Add a worker before usage passes the line at {Math.round(TARGET_USAGE * 100)}%. Speed is measured by each worker (estimate until it has run jobs). The daily queue resets at 00:00 UTC.
      </p>
      </>)}
    </div>
  );
}

const HEALTH_STYLE: Record<HealthBand, { label: string; text: string; bar: string; badge: string }> = {
  healthy: { label: "Healthy", text: "text-emerald-400 light:text-emerald-600", bar: "bg-emerald-500", badge: "bg-emerald-500/10 text-emerald-400 light:text-emerald-700" },
  busy: { label: "Getting busy", text: "text-amber-400 light:text-amber-600", bar: "bg-amber-500", badge: "bg-amber-500/10 text-amber-400 light:text-amber-700" },
  add: { label: "Add a worker", text: "text-red-400 light:text-red-600", bar: "bg-red-500", badge: "bg-red-500/10 text-red-400 light:text-red-700" },
  offline: { label: "Offline", text: "text-gray-500", bar: "bg-gray-500", badge: "bg-red-500/10 text-red-400 light:text-red-700" },
};

function healthVerdict(healths: WorkerHealth[], add: number): { band: HealthBand; text: string } {
  const online = healths.filter((h) => h.band !== "offline");
  const offline = healths.length - online.length;
  if (online.length === 0) return { band: "offline", text: "No worker is online. Check the droplets." };
  const lowest = Math.min(...online.map((h) => h.health));
  const band = add > 0 ? "add" : healthBand(lowest);
  const offText = offline ? ` ${offline} offline.` : "";
  if (band === "add") return { band, text: `Add ${Math.max(1, add)} worker${add > 1 ? "s" : ""}: lowest health is ${lowest}%.${offText}` };
  if (band === "busy") return { band, text: `No new worker yet, but plan one: lowest health is ${lowest}% (add below ${HEALTH_ADD_BELOW}%).${offText}` };
  return { band, text: `No new worker needed. Lowest health is ${lowest}%; add one below ${HEALTH_ADD_BELOW}%.${offText}` };
}

function WorkerHealthPanel({ workers, capacity, now }: { workers: WorkerRow[]; capacity: StoreCapacity[]; now: number }) {
  const healths = workers.map((w) => computeWorkerHealth(w, capacity, now));
  const add = Math.max(0, ...capacity.map((c) => c.addWorkers));
  const verdict = healthVerdict(healths, add);

  return (
    <div className="rounded-2xl bg-[#141417] light:bg-white p-5 shadow-lg shadow-black/20">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-white light:text-gray-900">Worker health</span>
        <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium ${HEALTH_STYLE[verdict.band].badge}`}>{HEALTH_STYLE[verdict.band].label}</span>
      </div>
      <p className="mt-1.5 text-sm text-gray-300 light:text-gray-700">{verdict.text}</p>

      {workers.length > 0 && (
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          {workers.map((w, i) => {
            const h = healths[i];
            const s = HEALTH_STYLE[h.band];
            return (
              <div key={w.worker_id} className="rounded-xl bg-white/[0.03] light:bg-black/[0.03] px-4 py-3.5">
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-medium text-gray-300 light:text-gray-700">{w.worker_id}</span>
                  <span className="font-mono text-gray-500">{w.ip ?? ""}</span>
                  <span className={`ml-auto rounded px-1.5 py-0.5 text-[11px] ${s.badge}`}>{s.label}</span>
                </div>
                <div className="mt-3 flex items-baseline gap-1.5">
                  <span className={`text-2xl font-semibold tabular-nums ${s.text}`}>{h.band === "offline" ? "0%" : `${h.health}%`}</span>
                  <span className="text-xs text-gray-500">health</span>
                </div>
                <div className="relative mt-2 h-2 rounded-full bg-white/[0.06] light:bg-black/[0.06] overflow-hidden">
                  <div className={`h-full ${s.bar}`} style={{ width: `${h.health}%` }} />
                  {/* Add a worker once health drops below this line. */}
                  <div className="absolute inset-y-0 w-px bg-white/60 light:bg-black/40" style={{ left: `${HEALTH_ADD_BELOW}%` }} />
                </div>
                {h.band === "offline" ? (
                  <p className="mt-2 text-[11px] text-gray-500">Not checking in (last seen {ago(w.last_seen_at, now)}).</p>
                ) : (
                  <div className="mt-2 space-y-1 text-[11px]">
                    {h.lanes.map((l) => (
                      <div key={l.store} className="flex items-center gap-2">
                        <img src={l.store === "ios" ? "/app-store.svg" : "/google-play.svg"} alt="" className="size-3" />
                        <span className="text-gray-500">{STORE_LABEL[l.store]}</span>
                        <span className="text-gray-500">· {l.reason}</span>
                        <span className={`ml-auto tabular-nums ${HEALTH_STYLE[healthBand(l.health)].text}`}>{l.health}%</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      <p className="mt-3 text-[11px] text-gray-500">
        Health = 100% minus how loaded the worker is, lower if jobs fail. A worker&apos;s health is its weaker store. Add a worker when any drops below {HEALTH_ADD_BELOW}%.
      </p>
    </div>
  );
}

function finishLabel(iso: string, now: number): string {
  const mins = Math.max(1, Math.round((new Date(iso).getTime() - now) / 60_000));
  return mins < 60 ? `in ~${mins}m` : `in ~${Math.floor(mins / 60)}h ${mins % 60}m`;
}

const MARKET_KINDS = [
  { kind: "metadata_refresh", label: "App metadata", stores: ["ios", "android"] as const, note: "Pro timeline snapshot, every app and competitor" },
  { kind: "market_chart", label: "Market charts", stores: ["ios", "android"] as const, note: "Every chart, category and country, once a day" },
  { kind: "market_contact", label: "Developer contacts", stores: ["android"] as const, note: "Up to 10,000 Android apps a day" },
];

// Metadata snapshots and Market Intelligence jobs the workers run in time
// left over from rank refresh (lower priority), from store_jobs_kind_summary.
function MarketJobsPanel({ kinds }: { kinds: KindSummaryRow[] }) {
  const count = (kind: string, store: string, status?: string) =>
    kinds.filter((k) => k.kind === kind && k.store === store && (!status || k.status === status)).reduce((n, k) => n + Number(k.jobs), 0);

  return (
    <div className="rounded-2xl bg-[#141417] light:bg-white overflow-hidden shadow-lg shadow-black/20">
      <div className="px-5 py-3 border-b border-white/[0.07] light:border-black/[0.08] text-sm font-medium text-white light:text-gray-900">
        Background jobs today <span className="text-xs font-normal text-gray-500">· run after keyword refresh</span>
      </div>
      <div className="grid gap-px bg-white/[0.05] light:bg-black/[0.06] sm:grid-cols-2 lg:grid-cols-5">
        {MARKET_KINDS.flatMap(({ kind, label, stores, note }) =>
          stores.map((store) => {
            const total = count(kind, store);
            const done = count(kind, store, "done");
            const failedN = count(kind, store, "failed");
            // Listings gone from the store (metadata jobs): nothing to fetch, not a failure.
            const removedN = count(kind, store, "skipped");
            const pct = total ? Math.round(((done + failedN + removedN) / total) * 100) : 0;
            return (
              <div key={`${kind}-${store}`} className="bg-[#141417] light:bg-white px-5 py-3.5">
                <div className="flex items-center gap-2 text-xs">
                  <img src={store === "ios" ? "/app-store.svg" : "/google-play.svg"} alt="" className="size-3.5" />
                  <span className="font-medium text-gray-300 light:text-gray-700">{label}</span>
                  <span className="ml-auto tabular-nums text-gray-400">{total ? `${pct}%` : "n/a"}</span>
                </div>
                <div className="mt-2 h-1.5 rounded-full bg-white/[0.06] light:bg-black/[0.06] overflow-hidden flex">
                  <div className="bg-emerald-500" style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
                  <div className="bg-gray-500" style={{ width: `${total ? (removedN / total) * 100 : 0}%` }} />
                  <div className="bg-red-500" style={{ width: `${total ? (failedN / total) * 100 : 0}%` }} />
                </div>
                <p className="mt-2 text-[11px] text-gray-500 tabular-nums">
                  {total
                    ? `${done.toLocaleString()} done${removedN ? ` · ${removedN.toLocaleString()} no longer on store` : ""} · ${failedN.toLocaleString()} failed · ${(count(kind, store, "queued") + count(kind, store, "running")).toLocaleString()} left`
                    : "Nothing queued today"}
                </p>
                <p className="text-[11px] text-gray-600 light:text-gray-400">{note}</p>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
