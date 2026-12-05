import { createHmac, timingSafeEqual } from "node:crypto";

// Signing for Vercel -> store worker proxy calls (worker/proxy.ts). The
// worker port is plain HTTP, so the shared secret (STORE_WORKER_SECRET) never
// goes over the wire: each request carries a timestamp and an HMAC of
// "timestamp.body", and the worker rejects anything older than MAX_SKEW_MS.
// Bodies and responses are public store data, so they aren't encrypted.

export const PROXY_PATH = "/fetch";
const MAX_SKEW_MS = 60_000;

export type ProxyRequest = { url: string; priority: "high" | "low" };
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

// Only Apple's search endpoint goes through the workers for now: it's the
// one with the ~20/min per-IP limit behind users' 403s.
export function isProxyableUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && u.hostname === "itunes.apple.com" && u.pathname === "/search";
  } catch {
    return false;
  }
}
