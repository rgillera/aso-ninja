import { computeCapacity, isOnline, type DemandRow, type SummaryRow, type HeartbeatLike } from "@/features/admin/workerCapacity";
import type { WorkerAlertItem } from "@/libs/email/worker-alert";

// Alert rules for the store workers (used by app/api/cron/worker-alerts).
// Pure functions: the route does the reading, emailing and saving.

// Longer than a pm2 restart or deploy, so those never alert.
export const OFFLINE_ALERT_MS = 5 * 60_000;
export const REMIND_AFTER_MS = 6 * 60 * 60_000;
const STORE_NAME = { ios: "App Store", android: "Google Play" } as const;

export type Problem = { key: string; detail: string };
export type AlertRow = { key: string; detail: string; first_seen_at: string; last_sent_at: string | null };
export type WorkerRow = HeartbeatLike & { worker_id: string; ip: string | null };

export function findProblems(workers: WorkerRow[], summary: SummaryRow[], demand: DemandRow[], today: string, now: number): Problem[] {
  const problems: Problem[] = [];

  for (const w of workers) {
    const silentMs = now - new Date(w.last_seen_at).getTime();
    if (silentMs > OFFLINE_ALERT_MS) {
      problems.push({
        key: `offline:${w.worker_id}`,
        detail: `${w.worker_id} (${w.ip ?? "IP unknown"}) is offline: no check-in for ${Math.round(silentMs / 60_000)} minutes`,
      });
    }
  }
  if (workers.length && !workers.some((w) => isOnline(w, now))) {
    problems.push({ key: "no-workers", detail: "No store worker is online: rankings and user searches are not running on the workers" });
  }

  for (const c of computeCapacity({ workers, summary, demand, today, now })) {
    const name = STORE_NAME[c.store];
    const pct = Number.isFinite(c.usage) ? `${Math.round(c.usage * 100)}%` : "no capacity";
    if (c.status === "over" || c.status === "almost_full") {
      const add = c.addWorkers > 0 ? `add ${c.addWorkers} more worker${c.addWorkers === 1 ? "" : "s"}` : "add another worker soon";
      problems.push({
        key: `capacity:${c.store}`,
        detail: `${name} ${c.status === "over" ? "over capacity" : "almost full"} (${pct} of daily capacity, ${c.neededPerDay.toLocaleString()} keywords a day): ${add}`,
      });
    }
    if (c.yesterdayNotReached > 0) {
      // Keyed by date, so it clears on its own the next day.
      problems.push({
        key: `unfinished:${c.store}:${today}`,
        detail: `${name}: ${c.yesterdayNotReached.toLocaleString()} keywords weren't refreshed yesterday (queue didn't finish before the reset)`,
      });
    }
  }
  return problems;
}

// Splits current problems against what's already been reported: new ones,
// ongoing ones due a reminder, and reported ones that are gone.
export function diffAlerts(problems: Problem[], reported: AlertRow[], now: number): { opened: WorkerAlertItem[]; ongoing: WorkerAlertItem[]; resolved: WorkerAlertItem[] } {
  const nowIso = new Date(now).toISOString();
  const known = new Map(reported.map((a) => [a.key, a]));
  const current = new Set(problems.map((p) => p.key));

  const opened: WorkerAlertItem[] = [];
  const ongoing: WorkerAlertItem[] = [];
  for (const p of problems) {
    const row = known.get(p.key);
    if (!row) opened.push({ key: p.key, detail: p.detail, since: nowIso });
    else if (!row.last_sent_at || now - new Date(row.last_sent_at).getTime() > REMIND_AFTER_MS) {
      ongoing.push({ key: p.key, detail: p.detail, since: row.first_seen_at });
    }
  }
  const resolved: WorkerAlertItem[] = [...known.values()]
    .filter((a) => !current.has(a.key))
    .map((a) => ({ key: a.key, detail: a.detail, since: a.first_seen_at }));

  return { opened, ongoing, resolved };
}
