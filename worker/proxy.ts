// HTTP endpoint on each worker that runs iTunes searches for Vercel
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
import { enqueueAppleRequest } from "@/libs/apple-rate-limiter";
import { PROXY_PATH, verifyProxyRequest, isProxyableUrl, type ProxyRequest, type ProxyResponse } from "@/libs/store/store-proxy-auth";

// A search takes ~2-3s plus the 3.5s gap. With one user search already
// waiting, the caller is faster on the other worker (or Vercel directly)
// than queueing a second one here.
const MAX_WAITING_HIGH = 1;
const MAX_BODY_BYTES = 8 * 1024;

export type ProxyStats = {
  served: number;
  busy: number;
  upstream403: number;
  errors: number;
  rejected: number;
  avgWaitMs: number | null;
  lastServedAt: string | null;
};

export const proxyStats: ProxyStats = { served: 0, busy: 0, upstream403: 0, errors: 0, rejected: 0, avgWaitMs: null, lastServedAt: null };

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
      if (!isProxyableUrl(parsed.url)) { proxyStats.rejected++; return send(res, 400, { error: "url not allowed" }); }

      const priority = parsed.priority === "low" ? "low" : "high";
      if (priority === "high" && enqueueAppleRequest.pending("high") >= MAX_WAITING_HIGH) {
        proxyStats.busy++;
        console.log("[proxy] busy, sent elsewhere");
        return send(res, 429, { error: "busy" });
      }

      const queuedAt = Date.now();
      let waitedMs = 0;
      const upstream = await enqueueAppleRequest(async () => {
        waitedMs = Date.now() - queuedAt;
        return fetch(parsed.url, { cache: "no-store" } as RequestInit);
      }, priority);
      const out: ProxyResponse = { status: upstream.status, contentType: upstream.headers.get("content-type"), body: await upstream.text() };

      proxyStats.served++;
      if (upstream.status === 403) proxyStats.upstream403++;
      proxyStats.avgWaitMs = proxyStats.avgWaitMs === null ? waitedMs : Math.round(proxyStats.avgWaitMs + 0.1 * (waitedMs - proxyStats.avgWaitMs));
      proxyStats.lastServedAt = new Date().toISOString();
      const term = new URL(parsed.url).searchParams.get("term");
      console.log(`[proxy] ${upstream.status} "${term}" waited ${(waitedMs / 1000).toFixed(1)}s, total ${((Date.now() - queuedAt) / 1000).toFixed(1)}s`);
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
