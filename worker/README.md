# Store worker

Refreshes tracked keywords' rank (plus volume and difficulty) off Vercel:
daily for keywords tracked by a Pro, Pro+ or Enterprise workspace (the signup
Pro trial counts), weekly for Free and Basic. Runs on DigitalOcean droplets, one process per droplet, so each
gets its own IP and its own Apple rate limit (~20 requests/min).

| Droplet | IP | Plan |
|---|---|---|
| aso-worker-1 | 164.90.132.162 | $6/mo, 1 GB, NYC3 |
| aso-worker-2 | 167.172.236.29 | $6/mo, 1 GB, NYC3 |

## How it works

- `supabase/migrations/20261205000001_store_worker_jobs.sql` adds the
  `store_jobs` queue and `worker_heartbeats`.
- Every worker calls `enqueue_daily_rank_jobs()` on start and every 15 min. It
  queues today's jobs (idempotent): every term a Pro-or-above workspace tracks,
  plus Free/Basic-only terms whose last rank check is 7+ days old. Daily terms
  run first. A term tracked by both Free and Pro is daily for everyone (one
  search serves all apps tracking it).
- Each worker runs an iOS lane and an Android lane. Jobs are claimed with
  `claim_store_jobs` (`SKIP LOCKED`), so workers never take the same job.
- The per-keyword work is `libs/jobs/refresh-keyword.ts`, the same code the
  Vercel `refresh-keywords` cron runs. That cron stays as a fallback: once a term
  has today's rank it isn't stale, so the cron skips it.
- On an Apple 403 the iOS lane hands its batch back and pauses (60s, doubling,
  max 15 min). Failures go to `keyword_refresh_failures` (same backoff as before).
- Rank-change pushes are sent when a lane runs out of work, or every 30 min.
- **User-search proxy** (`worker/proxy.ts`): each worker also serves
  `POST :8787/fetch` for Vercel. Every iTunes search (`itunes.apple.com/search`)
  goes through `libs/store/apple-search.ts`; with `STORE_WORKER_URLS` and
  `STORE_WORKER_SECRET` set on Vercel, user searches run on a worker at high
  priority (ahead of rank jobs, so at most one 3.5s gap of waiting). A worker
  with 2 user searches already waiting answers 429, and an Apple 403 or a
  down worker also moves on: other worker first, then the search runs
  directly from Vercel as before. Requests are HMAC-signed (timestamp + body),
  so the secret never crosses the network. The Vercel cron's searches never
  use the proxy (it's the fallback when workers are down).
- Status: `/admin/workers`.

## Commands

```bash
npm run worker:build      # bundle to worker/dist/worker.cjs (no Next.js allowed in it)
npm run worker:dev        # build + run locally against .env.local
worker/deploy.sh          # build + deploy to both droplets (needs worker/.env.worker)
ssh root@164.90.132.162 'pm2 logs aso-worker --lines 50'
```

## Vercel env for the proxy

```
STORE_WORKER_URLS=http://164.90.132.162:8787,http://167.172.236.29:8787
STORE_WORKER_SECRET=<same as worker/.env.worker>
```

Without them Vercel searches Apple directly, as before.

## Adding a droplet

Create it with the same `doctl compute droplet create` command (NYC3,
`s-1vcpu-1gb`, `--user-data-file worker/cloud-init/worker-init.yaml`, which installs Node 22, pm2, swap and a firewall), add it to
`HOSTS` in `deploy.sh`, to the table above and to `STORE_WORKER_URLS` on Vercel,
then run `worker/deploy.sh`.
