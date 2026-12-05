#!/usr/bin/env bash
# Builds the store worker and (re)starts it on every droplet with pm2.
# Usage: worker/deploy.sh            (all hosts below)
#        WORKER_HOSTS="aso-worker-1=164.90.132.162" worker/deploy.sh
set -euo pipefail
cd "$(dirname "$0")/.."

HOSTS="${WORKER_HOSTS:-aso-worker-1=164.90.132.162 aso-worker-2=167.172.236.29}"
ENV_FILE="worker/.env.worker"
REMOTE_DIR="/opt/aso-worker"

if [ ! -f "$ENV_FILE" ]; then
  echo "Missing $ENV_FILE (copy worker/.env.worker.example and fill it in)" >&2
  exit 1
fi

npm run worker:build

for pair in $HOSTS; do
  name="${pair%%=*}"
  ip="${pair#*=}"
  echo "==> $name ($ip)"

  # Port for the user-search proxy (worker/proxy.ts); requests are HMAC-signed.
  ssh "root@$ip" "mkdir -p $REMOTE_DIR && ufw allow 8787/tcp >/dev/null"
  scp -q worker/dist/worker.cjs worker/dist/worker.cjs.map "root@$ip:$REMOTE_DIR/"
  # Shared env plus this host's WORKER_ID (shown on /admin/workers).
  { cat "$ENV_FILE"; echo; echo "WORKER_ID=$name"; } | ssh "root@$ip" "cat > $REMOTE_DIR/.env && chmod 600 $REMOTE_DIR/.env"

  # kill-timeout gives the worker time to finish its current job on restart
  # (it handles SIGINT/SIGTERM); claim_store_jobs requeues anything stranded.
  ssh "root@$ip" "cd $REMOTE_DIR && pm2 delete aso-worker >/dev/null 2>&1 || true; \
    pm2 start worker.cjs --name aso-worker --kill-timeout 60000 --max-memory-restart 700M \
      --node-args='--env-file=$REMOTE_DIR/.env --enable-source-maps --max-old-space-size=512' && \
    pm2 save >/dev/null && pm2 startup systemd -u root --hp /root >/dev/null"
done

echo "Done. Check /admin/workers, or: ssh root@<ip> 'pm2 logs aso-worker --lines 50'"
