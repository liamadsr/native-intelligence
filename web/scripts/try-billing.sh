#!/usr/bin/env bash
#
# Start the app with a throwaway local database and Stripe's TEST mode, to pay once by
# hand with a test card. Touches nothing shared: the database is a local Supabase in
# Docker, and any Stripe key but a test key is refused.
#
#   scripts/try-billing.sh          start everything, then open the link it prints
#   scripts/try-billing.sh --stop   delete the database and archive the test prices
#
# Needs: Docker running, the Supabase and Stripe CLIs, psql, and STRIPE_SECRET_KEY
# (a sk_test_ key) in the environment, in .env.local here, or in the main checkout's.

set -euo pipefail
WEB=$(cd "$(dirname "$0")/.." && pwd)
DIR="${TMPDIR:-/tmp}/ni-try-billing"
PORT=${PORT:-3217}
URL="http://localhost:$PORT"
DB=postgresql://postgres:postgres@127.0.0.1:56322/postgres
API=http://127.0.0.1:56321

for tool in docker supabase stripe psql node; do
  command -v "$tool" >/dev/null || { echo "$tool not found" >&2; exit 1; }
done
docker info >/dev/null 2>&1 || { echo "Docker isn't running: open Docker first" >&2; exit 1; }

key=${STRIPE_SECRET_KEY:-}
main=$(cd "$WEB" && cd "$(git rev-parse --git-common-dir)/.." && pwd)
for f in "$WEB/.env.local" "$main/web/.env.local"; do
  [ -z "$key" ] && [ -f "$f" ] && key=$(sed -n 's/^STRIPE_SECRET_KEY=//p' "$f" | tr -d "\"'" | head -1)
done
case "$key" in sk_test_*) ;; *) echo "STRIPE_SECRET_KEY has to be a test key (sk_test_…)" >&2; exit 1 ;; esac

if [ "${1:-}" = --stop ]; then
  if [ -d "$DIR/supabase" ]; then
    psql "$DB" -XAtc "select stripe_price_id from public.plan_prices where stripe_price_id is not null" 2>/dev/null |
      while read -r price; do
        product=$(STRIPE_API_KEY=$key stripe prices retrieve "$price" </dev/null | sed -n 's/^ *"product": "\(.*\)",*$/\1/p')
        [ -n "$product" ] && STRIPE_API_KEY=$key stripe products update "$product" -d active=false </dev/null >/dev/null
      done
    (cd "$DIR" && supabase stop --no-backup)
  fi
  rm -rf "$DIR"
  exit 0
fi

# ── The database ──
umask 077
mkdir -p "$DIR"
if [ ! -f "$DIR/supabase/config.toml" ]; then
  (cd "$DIR" && supabase init >/dev/null </dev/null)
  sed -i.bak \
    -e 's/^project_id = .*/project_id = "ni-try-billing"/' \
    -e 's/= 5432\([0-9]\)/= 5632\1/' \
    -e '/^\[auth.email\]/,/^\[auth.sms\]/s/^enable_confirmations = false/enable_confirmations = true/' \
    -e "s#^site_url = .*#site_url = \"$URL\"#" \
    -e "s#^additional_redirect_urls = .*#additional_redirect_urls = [\"$URL/**\"]#" \
    "$DIR/supabase/config.toml"
  cat >>"$DIR/supabase/config.toml" <<'T'

[auth.email.template.confirmation]
subject = "Confirm your email"
content_path = "./supabase/templates/confirmation.html"

[functions.stripe-webhook]
verify_jwt = false
T
  cp -R "$WEB/supabase/templates" "$DIR/supabase/templates"
fi
mkdir -p "$DIR/supabase/functions/stripe-webhook"
cp "$WEB/supabase/functions/stripe-webhook/index.ts" "$DIR/supabase/functions/stripe-webhook/"
(cd "$DIR" && supabase start -x studio,imgproxy,logflare,vector,postgres-meta,supavisor >"$DIR/supabase.log" 2>&1) ||
  { tail -5 "$DIR/supabase.log" >&2; exit 1; }
eval "$(cd "$DIR" && supabase status -o env 2>/dev/null | grep -E '^(ANON_KEY|SERVICE_ROLE_KEY)=')"
if [ "$(psql "$DB" -XAtc "select to_regclass('public.plan_prices') is null")" = t ]; then
  echo "building the database (about 30 seconds)"
  DATABASE_URL=$DB "$WEB/scripts/db-bootstrap.sh" >"$DIR/bootstrap.log" 2>&1 || { tail -5 "$DIR/bootstrap.log" >&2; exit 1; }
fi
psql "$DB" -Xqc "update public.open_signup set enabled = true"

# ── Stripe test prices, one per plan price that has none yet ──
psql "$DB" -XAtF ' ' -c "select r.id, p.display_name, r.interval, r.amount_cents from public.plan_prices r
  join public.ai_plan_definitions p on p.id = r.plan_id where r.active and r.stripe_price_id is null" |
  while read -r id name interval cents; do
    price=$(STRIPE_API_KEY=$key stripe prices create --currency usd --unit-amount "$cents" \
      -d "recurring[interval]=$interval" -d "product_data[name]=$name (try-billing)" </dev/null |
      node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).id))')
    psql "$DB" -Xqc "update public.plan_prices set stripe_price_id = '$price' where id = '$id'"
  done

# ── The webhook, fed by the Stripe CLI ──
trap 'kill $(jobs -p) 2>/dev/null; rm -f "$DIR/functions.env"' EXIT
secret=$(STRIPE_API_KEY=$key stripe listen --print-secret)
printf 'STRIPE_SECRET_KEY=%s\nSTRIPE_WEBHOOK_SECRET=%s\n' "$key" "$secret" >"$DIR/functions.env"
(cd "$DIR" && exec supabase functions serve --env-file "$DIR/functions.env" >"$DIR/webhook.log" 2>&1 </dev/null) &
(STRIPE_API_KEY=$key exec stripe listen --forward-to "$API/functions/v1/stripe-webhook" \
  --events checkout.session.completed,customer.subscription.created,customer.subscription.updated,customer.subscription.deleted,invoice.payment_succeeded,invoice.payment_failed \
  >"$DIR/events.log" 2>&1 </dev/null) &

cat <<T

  App:     $URL/login   (sign up with any made-up address)
  Mail:    http://127.0.0.1:56324   (the confirmation email arrives here)
  Webhook: $DIR/events.log
  Stop:    Ctrl+C, then scripts/try-billing.sh --stop

T
cd "$WEB"
env STRIPE_SECRET_KEY="$key" NEXT_PUBLIC_SUPABASE_URL=$API NEXT_PUBLIC_SUPABASE_ANON_KEY="$ANON_KEY" \
  SUPABASE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY" NEXT_PUBLIC_APP_URL="$URL" ADMIN_EMAILS=admin@example.com \
  RUN_SKILL_INTERNAL_SECRET=local UNSUBSCRIBE_SECRET=local CRON_SECRET=local INNGEST_DEV=1 \
  NEXT_TELEMETRY_DISABLED=1 npx next dev -H localhost -p "$PORT"
