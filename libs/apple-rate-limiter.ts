// Serializes all Apple API calls server-wide so only one goes out at a time,
// with a minimum gap between them. Prevents 403 rate-limit errors when many
// users add uncached keywords simultaneously.
//
// Works within a single Node.js process (single server / VPS deployment).
// On multi-instance deployments each instance has its own queue, which still
// reduces burst load significantly.

// Apple's iTunes search endpoint trips an undocumented ~20/min-per-IP limit
// (same figure liveSearch.ts's own client-side queue is paced against —
// keep these two in sync). 1000ms let requests out 3x faster than that, so
// a run of any real length was guaranteed to 403 itself almost immediately.
const GAP_MS = 3500;

// App Store search autocomplete (search.itunes.apple.com hints) is a
// different host from the iTunes search API and doesn't share its ~20/min
// limit — a ~180-request run at 400ms gaps went through without a single
// error — so it gets its own, much shorter-gapped queue instead of waiting
// behind search requests. See libs/keyword-autocomplete.ts.
const HINTS_GAP_MS = 500;

export type Priority = "high" | "low";

export type Queue = {
  <T>(fn: () => Promise<T>, priority?: Priority): Promise<T>;
  // Calls waiting to start (not counting the one running), by priority.
  pending(priority: Priority): number;
};

// One call at a time with gapMs after each, as before; "high" calls start
// before any waiting "low" ones. On the store worker, user searches proxied
// from Vercel run "high" and the background rank jobs "low" (the default),
// so a user waits at most one gap behind a job. See worker/proxy.ts.
export function createQueue(gapMs: number): Queue {
  const waiting: Record<Priority, (() => Promise<void>)[]> = { high: [], low: [] };
  let running = false;

  async function pump() {
    if (running) return;
    running = true;
    while (waiting.high.length || waiting.low.length) {
      const next = (waiting.high.shift() ?? waiting.low.shift())!;
      await next();
      await new Promise<void>((r) => setTimeout(r, gapMs));
    }
    running = false;
  }

  const enqueue = (<T>(fn: () => Promise<T>, priority: Priority = "low"): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      waiting[priority].push(async () => {
        try { resolve(await fn()); } catch (err) { reject(err); }
      });
      void pump();
    })) as Queue;
  enqueue.pending = (priority) => waiting[priority].length;
  return enqueue;
}

export const enqueueAppleRequest = createQueue(GAP_MS);
export const enqueueAppleHintsRequest = createQueue(HINTS_GAP_MS);
