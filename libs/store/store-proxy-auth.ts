import { createHmac, timingSafeEqual } from "node:crypto";

// Signing for Vercel -> store worker proxy calls (worker/proxy.ts). The
// worker port is plain HTTP, so the shared secret (STORE_WORKER_SECRET) never
// goes over the wire: each request carries a timestamp and an HMAC of
// "timestamp.body", and the worker rejects anything older than MAX_SKEW_MS.
// Bodies and responses are public store data, so they aren't encrypted.

export const PROXY_PATH = "/fetch";
const MAX_SKEW_MS = 60_000;

export type ProxyRequest = { url: string; priority: "high" | "low"; headers?: Record<string, string> };
export type ProxyResponse = { status: number; contentType: string | null; body: string };

export function signProxyRequest(secret: string, timestamp: string, body: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

export function verifyProxyRequest(secret: string, timestamp: string | undefined, signature: string | undefined, body: string, now = Date.now()): boolean {
  if (!timestamp || !signature) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(now - ts) > MAX_SKEW_MS) return false;
  const expected = Buffer.from(signProxyRequest(secret, timestamp, body), "hex");
  const given = Buffer.from(signature, "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// What the workers will fetch, and which of their queues it goes on:
//   search  itunes.apple.com/search  the ~20/min per-IP limit (token queue)
//   lookup  itunes.apple.com/lookup  app details by id
//   page    apps.apple.com/{cc}/app/...id123  store page scrapes
//   hints   search.itunes.apple.com hints     search autocomplete (popularity)
// Anything else is refused, so the endpoint can't be used as an open proxy.
export type ProxyRoute = "search" | "lookup" | "page" | "hints";

export function proxyRouteFor(raw: string): ProxyRoute | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:") return null;
    if (u.hostname === "itunes.apple.com") return u.pathname === "/search" ? "search" : u.pathname === "/lookup" ? "lookup" : null;
    if (u.hostname === "apps.apple.com" && /^\/[A-Za-z]{2}\/app\/(?:[^/]+\/)?id\d+\/?$/.test(u.pathname)) return "page";
    if (u.hostname === "search.itunes.apple.com" && u.pathname === "/WebObjects/MZSearchHints.woa/wa/hints") return "hints";
    return null;
  } catch {
    return null;
  }
}

export function isProxyableUrl(raw: string): boolean {
  return proxyRouteFor(raw) !== null;
}

// Request headers the worker passes on to Apple (page scrapes send a browser
// User-Agent, hints the storefront); everything else is dropped.
export const FORWARDED_HEADERS = ["user-agent", "accept", "accept-language", "x-apple-store-front"];
