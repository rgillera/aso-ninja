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
  max 15 min). Failures go to `keyword_refresh_failures` (same backoff as before),
  and today's failed keyword jobs are requeued after 2h, up to 3 tries a day.
  The reason for each failure is in the pm2 log (`[refresh] ... failed: ...`).
- Rank-change pushes are sent when a lane runs out of work, or every 30 min.
- **User-search proxy** (`worker/proxy.ts`): each worker also serves
  `POST :8787/fetch` for Vercel. Every iTunes search (`itunes.apple.com/search`)
  goes through `libs/store/apple-search.ts`; with `STORE_WORKER_URLS` and
  `STORE_WORKER_SECRET` set on Vercel, user searches run on a worker at high
  priority (ahead of rank jobs, so at most one 3.5s gap of waiting). A worker
  with a user search already waiting answers 429, and an Apple 403 or a
  down worker also moves on: other worker first, then the search runs
  directly from Vercel as before. Requests are HMAC-signed (timestamp + body),
  so the secret never crosses the network. The Vercel cron's searches never
  use the proxy (it's the fallback when workers are down).
- The proxy also takes `itunes.apple.com/lookup` (app details),
  `apps.apple.com/{cc}/app/...id123` page scrapes and App Store search
  autocomplete hints (`search.itunes.apple.com`, keyword popularity), each on
  its own queue (`appleFetch` in `libs/store/apple-search.ts`). Any other URL
  is refused.
- **Metadata snapshots** (`supabase/migrations/20261205000003_worker_metadata_jobs.sql`):
  every listing `stale_metadata_apps` returns (Pro-and-above apps and their
  competitors without today's snapshot) is queued as `metadata_refresh`
  (`libs/jobs/metadata-refresh.ts`) at priority -1, after keyword refresh.
  This replaces the hourly Vercel `refresh-metadata` cron (the route stays for
  manual runs).
- **Market Intelligence** (`supabase/migrations/20261205000002_worker_market_jobs.sql`):
  once a day the workers queue every chart combo (`market_chart`,
  `libs/jobs/market-crawl.ts`) and up to 10,000 Android developer contacts
  (`market_contact`, `libs/jobs/market-contact.ts`). They run last
  (priority -2 and -3), after keyword and metadata jobs. This replaces the Vercel `crawl-market-apps`
  and `backfill-market-contacts` crons (the routes stay for manual runs).
- Code shared with Next.js may import `next/cache`: the build maps it to
  `worker/shims/next-cache.ts` (`unstable_cache` just calls through). Any other
  `next/*` import fails the build.
- **Alerts**: the Vercel cron `/api/cron/worker-alerts` (every 10 min) emails
  `SUPER_ADMIN_EMAILS` when a worker stops checking in for 5 min, capacity is
  almost full or over, or yesterday's keyword queue didn't finish. Ongoing
  problems repeat every 6 hours, and you get one email when they clear. State
  is kept in `worker_alerts`. When you remove a droplet, delete its
  `worker_heartbeats` row, or it keeps alerting as offline.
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
