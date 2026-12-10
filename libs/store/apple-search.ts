import { enqueueAppleRequest } from "@/libs/apple-rate-limiter";
import { PROXY_PATH, signProxyRequest, isProxyableUrl, type ProxyResponse } from "@/libs/store/store-proxy-auth";

// Apple requests from Vercel go through here: every iTunes search
// (appleSearchFetch), plus lookups, apps.apple.com page scrapes and search
// autocomplete hints (appleFetch). See proxyRouteFor in store-proxy-auth.ts for what's allowed.
//
// On Vercel, with STORE_WORKER_URLS + STORE_WORKER_SECRET set, the request runs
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

// Round-robin start per process, so searches fired together (the app
// search box sends iPhone + iPad at once) land on different workers and run
// in parallel instead of queueing behind each other on one IP.
let nextStart = Math.floor(Math.random() * 1000);
function rotated<T>(items: T[]): T[] {
  const start = nextStart++ % items.length;
  return [...items.slice(start), ...items.slice(0, start)];
}

// Visible in Vercel logs: why a search didn't go through a worker.
function logFallback(reasons: string[]) {
  console.warn(`[apple-search] no worker took the search, searching directly (${reasons.join("; ")})`);
}

export async function searchViaWorkers(url: string, headers?: Record<string, string>): Promise<Response | null> {
  const secret = process.env.STORE_WORKER_SECRET;
  const urls = workerUrls();
  if (!secret || !urls.length || !isProxyableUrl(url)) return null;

  const body = JSON.stringify({ url, priority: "high", headers });
  const reasons: string[] = [];
  for (const base of rotated(urls)) {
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
      if (!res.ok) { reasons.push(`${base} ${res.status === 429 ? "busy" : `HTTP ${res.status}`}`); continue; }
      const out = (await res.json()) as ProxyResponse;
      // Apple is throttling that worker's IP right now (403 on iTunes, 429 on
      // apps.apple.com pages); another IP, or Vercel's own, may be fine.
      if (out.status === 403 || out.status === 429) { reasons.push(`${base} Apple ${out.status}`); continue; }
      return new Response(out.body, { status: out.status, headers: out.contentType ? { "content-type": out.contentType } : undefined });
    } catch (err) {
      // Down, unreachable or timed out.
      reasons.push(`${base} ${(err as Error)?.name === "TimeoutError" ? "timeout" : "unreachable"}`);
    }
  }
  logFallback(reasons);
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

// Lookups and store pages: through a worker when configured, otherwise a plain
// uncached fetch exactly like the call sites did before (they were never
// paced on Vercel). Only `headers` is passed on; callers used no other options.
export async function appleFetch(url: string, { headers }: { headers?: Record<string, string> } = {}): Promise<Response> {
  const proxied = await searchViaWorkers(url, headers);
  if (proxied) return proxied;
  return fetch(url, { headers, cache: "no-store" });
}

// A desktop browser UA: apps.apple.com serves a stripped page to unknown clients.
const APP_PAGE_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

// The public App Store web page of a listing. It holds what the iTunes API
// doesn't: subtitle, screenshot set, preview video, privacy policy link.
export function fetchAppStorePage(storeId: string | number, country: string): Promise<Response> {
  return appleFetch(`https://apps.apple.com/${country.toLowerCase()}/app/id${storeId}`, { headers: { "User-Agent": APP_PAGE_UA } });
}

// The same page as HTML, or null when it couldn't be loaded.
export async function fetchAppStoreHtml(storeId: string | number, country: string): Promise<string | null> {
  try {
    const res = await fetchAppStorePage(storeId, country);
    return res.ok ? await res.text() : null;
  } catch {
    return null;
  }
}
