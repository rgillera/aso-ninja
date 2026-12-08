#!/usr/bin/env bash
# Forwards Stripe webhooks to the local app.
#
# Uses the app's own STRIPE_SECRET_KEY from .env.local instead of a Stripe CLI
# login profile, so the listener always watches the same Stripe account the
# app creates checkouts in (a CLI profile pointing at another account means
# checkouts succeed but no webhook ever arrives), and there is no CLI login
# to expire. It also keeps STRIPE_WEBHOOK_SECRET in step with the secret the
# listener signs with, or every webhook would fail its signature check.
set -euo pipefail

cd "$(dirname "$0")/.."
ENV_FILE=.env.local
PORT="${PORT:-3010}"

read_env() {
  local line
  line=$(grep -E "^$1=" "$ENV_FILE" | tail -1 || true)
  line="${line#*=}"
  local sq="'" dq='"'
  line="${line%$dq}"; line="${line#$dq}"
  line="${line%$sq}"; line="${line#$sq}"
  printf '%s' "$line"
}

[ -f "$ENV_FILE" ] || { echo "No $ENV_FILE found." >&2; exit 1; }
command -v stripe >/dev/null || { echo "Stripe CLI not installed (brew install stripe/stripe-cli/stripe)." >&2; exit 1; }

KEY=$(read_env STRIPE_SECRET_KEY)
case "$KEY" in
  sk_test_*|rk_test_*) ;;
  sk_live_*|rk_live_*) echo "STRIPE_SECRET_KEY is a live key; refusing to forward live webhooks locally." >&2; exit 1 ;;
  *) echo "STRIPE_SECRET_KEY missing or not a Stripe key in $ENV_FILE." >&2; exit 1 ;;
esac

SECRET=$(stripe listen --api-key "$KEY" --print-secret)
CURRENT=$(read_env STRIPE_WEBHOOK_SECRET)
if [ "$SECRET" != "$CURRENT" ]; then
  if grep -qE '^STRIPE_WEBHOOK_SECRET=' "$ENV_FILE"; then
    sed -i.bak -E "s|^STRIPE_WEBHOOK_SECRET=.*|STRIPE_WEBHOOK_SECRET=$SECRET|" "$ENV_FILE" && rm -f "$ENV_FILE.bak"
  else
    printf '\nSTRIPE_WEBHOOK_SECRET=%s\n' "$SECRET" >> "$ENV_FILE"
  fi
  echo ">>> STRIPE_WEBHOOK_SECRET in $ENV_FILE updated."
  [ "${1:-}" = "--with-dev" ] || echo ">>> Restart 'npm run dev' so it picks it up."
fi

ACCOUNT=$(curl -s https://api.stripe.com/v1/account -u "$KEY:" | grep -m1 -E '"id": "acct_' | sed -E 's/.*"(acct_[^"]+)".*/\1/' || true)
echo ">>> Forwarding webhooks for ${ACCOUNT:-the account of STRIPE_SECRET_KEY} to localhost:$PORT/api/stripe/webhook"

# --with-dev: the secret is already synced above, so next dev starts with the
# right one. The listener runs in the background and stops with the dev server.
if [ "${1:-}" = "--with-dev" ]; then
  stripe listen --api-key "$KEY" --forward-to "localhost:$PORT/api/stripe/webhook" &
  LISTENER=$!
  trap 'kill $LISTENER 2>/dev/null' EXIT INT TERM
  npm run dev
else
  exec stripe listen --api-key "$KEY" --forward-to "localhost:$PORT/api/stripe/webhook"
fi
