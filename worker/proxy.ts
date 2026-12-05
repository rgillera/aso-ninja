// HTTP endpoint on each worker that runs Apple requests for Vercel
// (libs/store/apple-search.ts). Searches go into this process's Apple queue at
// "high" priority, ahead of the background rank jobs, so the droplet's IP
// stays under Apple's ~20/min limit no matter where requests come from.
//
// POST /fetch  {url, priority}  signed with STORE_WORKER_SECRET (see
//              libs/store/store-proxy-auth.ts). Replies {status, contentType, body}
//              with Apple's status, or 429 when too many user searches are
//              already waiting here (Vercel then tries the other worker).
// GET /health  unauthenticated liveness check.

import http from "node:http";
import { enqueueAppleRequest, enqueueAppleHintsRequest, createQueue, type Queue } from "@/libs/apple-rate-limiter";
import { PROXY_PATH, verifyProxyRequest, proxyRouteFor, FORWARDED_HEADERS, type ProxyRoute, type ProxyRequest, type ProxyResponse } from "@/libs/store/store-proxy-auth";

// Each route has its own queue, so lookups and page scrapes never spend the
// search budget. Searches share the token queue with the rank jobs; lookups
// and pages weren't paced at all on Vercel, so a light gap is enough to stop
// bursts. maxWaiting: past that many waiting, the caller is faster on the
// other worker (or Vercel directly) than queueing here.
const ROUTES: Record<ProxyRoute, { queue: Queue; maxWaiting: number }> = {
  search: { queue: enqueueAppleRequest, maxWaiting: 1 },
  lookup: { queue: createQueue(1_000), maxWaiting: 4 },
  page: { queue: createQueue(500), maxWaiting: 4 },
  // Same queue as the worker's own hints calls (keyword volume), so the IP
  // has one hints pace. A keyword's popularity walk is ~8 hints in a row.
  hints: { queue: enqueueAppleHintsRequest, maxWaiting: 4 },
};
const MAX_BODY_BYTES = 8 * 1024;

type RouteStats = { served: number; busy: number; upstream403: number };

export type ProxyStats = {
  byRoute: Record<ProxyRoute, RouteStats>;
  served: number;
  busy: number;
  upstream403: number;
  errors: number;
  rejected: number;
  avgWaitMs: number | null;
  lastServedAt: string | null;
};

const newRouteStats = (): RouteStats => ({ served: 0, busy: 0, upstream403: 0 });
export const proxyStats: ProxyStats = { byRoute: { search: newRouteStats(), lookup: newRouteStats(), page: newRouteStats(), hints: newRouteStats() }, served: 0, busy: 0, upstream403: 0, errors: 0, rejected: 0, avgWaitMs: null, lastServedAt: null };

function send(res: http.ServerResponse, status: number, payload: unknown) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
  res.end(body);
}

async function readBody(req: http.IncomingMessage): Promise<string | null> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) return null;
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function startProxyServer(port: number, secret: string): http.Server {
  const server = http.createServer(async (req, res) => {
    try {
      if (req.method === "GET" && req.url === "/health") return send(res, 200, { ok: true });
      if (req.method !== "POST" || req.url !== PROXY_PATH) return send(res, 404, { error: "not found" });

      const body = await readBody(req);
      if (body === null) { proxyStats.rejected++; return send(res, 413, { error: "too large" }); }
      if (!verifyProxyRequest(secret, req.headers["x-timestamp"] as string | undefined, req.headers["x-signature"] as string | undefined, body)) {
        proxyStats.rejected++;
        return send(res, 401, { error: "bad signature" });
      }

      let parsed: ProxyRequest;
      try { parsed = JSON.parse(body); } catch { proxyStats.rejected++; return send(res, 400, { error: "bad json" }); }
      const route = proxyRouteFor(parsed.url);
      if (!route) { proxyStats.rejected++; return send(res, 400, { error: "url not allowed" }); }
      const { queue, maxWaiting } = ROUTES[route];
      const routeStats = proxyStats.byRoute[route];

      const priority = parsed.priority === "low" ? "low" : "high";
      if (priority === "high" && queue.pending("high") >= maxWaiting) {
        proxyStats.busy++;
        routeStats.busy++;
        console.log(`[proxy] ${route} busy, sent elsewhere`);
        return send(res, 429, { error: "busy" });
      }

      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed.headers ?? {})) {
        if (FORWARDED_HEADERS.includes(k.toLowerCase()) && typeof v === "string") headers[k] = v;
      }

      const queuedAt = Date.now();
      let waitedMs = 0;
      const upstream = await queue(async () => {
        waitedMs = Date.now() - queuedAt;
        return fetch(parsed.url, { headers, cache: "no-store" } as RequestInit);
      }, priority);
      const out: ProxyResponse = { status: upstream.status, contentType: upstream.headers.get("content-type"), body: await upstream.text() };

      proxyStats.served++;
      routeStats.served++;
      if (upstream.status === 403) { proxyStats.upstream403++; routeStats.upstream403++; }
      proxyStats.avgWaitMs = proxyStats.avgWaitMs === null ? waitedMs : Math.round(proxyStats.avgWaitMs + 0.1 * (waitedMs - proxyStats.avgWaitMs));
      proxyStats.lastServedAt = new Date().toISOString();
      const u = new URL(parsed.url);
      const what = route === "search" || route === "hints" ? `"${u.searchParams.get("term")}"` : route === "lookup" ? `id ${u.searchParams.get("id")?.slice(0, 40)}` : u.pathname;
      console.log(`[proxy] ${route} ${upstream.status} ${what} waited ${(waitedMs / 1000).toFixed(1)}s, total ${((Date.now() - queuedAt) / 1000).toFixed(1)}s`);
      send(res, 200, out);
    } catch (err) {
      proxyStats.errors++;
      console.error("[proxy] error", err);
      if (!res.headersSent) send(res, 502, { error: "upstream failed" });
    }
  });
  server.listen(port, "0.0.0.0", () => console.log(`[proxy] listening on :${port}`));
  return server;
}
