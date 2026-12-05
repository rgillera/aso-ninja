import { enqueueAppleRequest } from "@/libs/apple-rate-limiter";
import { PROXY_PATH, signProxyRequest, isProxyableUrl, type ProxyResponse } from "@/libs/store/store-proxy-auth";

// Every iTunes search (itunes.apple.com/search) goes through here.
//
// On Vercel, with STORE_WORKER_URLS + STORE_WORKER_SECRET set, the search runs
// on a store worker droplet instead (worker/proxy.ts): dedicated IPs, one
// shared Apple queue per IP, and user searches ahead of the background rank
// jobs. Workers are tried in random order; a busy worker, an Apple 403 or a
// worker that's down moves on to the next one, and if none can take it the
// search runs from Vercel as before. Without those env vars (local dev, and
// the worker itself) it's the plain local queue.
//
// No Next.js imports: the worker bundles this file too.

const WORKER_TIMEOUT_MS = 25_000;

function workerUrls(): string[] {
  return (process.env.STORE_WORKER_URLS ?? "").split(",").map((u) => u.trim().replace(/\/+$/, "")).filter(Boolean);
}

function shuffled<T>(items: T[]): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export async function searchViaWorkers(url: string): Promise<Response | null> {
  const secret = process.env.STORE_WORKER_SECRET;
  const urls = workerUrls();
  if (!secret || !urls.length || !isProxyableUrl(url)) return null;

  const body = JSON.stringify({ url, priority: "high" });
  for (const base of shuffled(urls)) {
    try {
      const timestamp = String(Date.now());
      const res = await fetch(base + PROXY_PATH, {
        method: "POST",
        headers: { "content-type": "application/json", "x-timestamp": timestamp, "x-signature": signProxyRequest(secret, timestamp, body) },
        body,
        cache: "no-store",
        signal: AbortSignal.timeout(WORKER_TIMEOUT_MS),
      });
      // 429 = this worker's user queue is full; 5xx = worker trouble. Next one.
      if (!res.ok) continue;
      const out = (await res.json()) as ProxyResponse;
      // Apple is throttling that worker's IP right now; another IP may be fine.
      if (out.status === 403) continue;
      return new Response(out.body, { status: out.status, headers: out.contentType ? { "content-type": out.contentType } : undefined });
    } catch {
      // Down, unreachable or timed out.
    }
  }
  return null;
}

export async function appleSearchFetch(url: string, { useWorkers = true }: { useWorkers?: boolean } = {}): Promise<Response> {
  if (useWorkers) {
    const proxied = await searchViaWorkers(url);
    if (proxied) return proxied;
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return enqueueAppleRequest(() => fetch(url, { cache: "no-store" } as any));
}
