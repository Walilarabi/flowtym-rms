#!/usr/bin/env bash
# Environnement complet LOCAL et jetable (PostgreSQL + PostgREST + Edge Function + interface).
# Usage : scripts/dev/harness/up.sh [décalage]   puis   scripts/dev/harness/down.sh [décalage]
# Voir scripts/dev/harness/README.md. Ne se connecte jamais à un projet Supabase.
set -euo pipefail
cd "$(dirname "$0")/../../.."
OFF="${1:-0}"
export PGHOST="${PGHOST:-localhost}" PGUSER="${PGUSER:-rmsdev}" PGPASSWORD="${PGPASSWORD:-rmsdev}"
case "$PGHOST" in localhost|127.0.0.1|/var/run/postgresql) ;; *) echo "Refus : base non locale"; exit 1;; esac
export FLOWTYM_DEV_DB="flowtym_dev_${OFF}" JWT_SECRET="local-only-secret-of-at-least-32-characters"
export REST_PORT=$((3100+OFF)) GATEWAY_PORT=$((5400+OFF)) FUNCTIONS_PORT=$((8100+OFF)) WEB_PORT=$((3200+OFF))
POSTGREST="${POSTGREST:-/opt/rmstools/postgrest}" ; DENO="${DENO:-/tmp/deno/node_modules/.bin/deno}"
RUN="/tmp/flowtym-harness-${OFF}"; mkdir -p "$RUN"
"$(dirname "$0")/down.sh" "$OFF" >/dev/null 2>&1 || scripts/dev/harness/down.sh "$OFF" >/dev/null 2>&1 || true
if [ "${KEEP_DB:-0}" != "1" ]; then
  psql -q -d postgres -c "drop database if exists ${FLOWTYM_DEV_DB} with (force)" -c "create database ${FLOWTYM_DEV_DB}" 2>/dev/null
  for f in supabase/tests/local/supabase_auth_shim.sql supabase/bootstrap/foundation.sql supabase/migrations/*.sql; do
    psql -v ON_ERROR_STOP=1 -q -d "$FLOWTYM_DEV_DB" -f "$f" 2>&1 | { grep -v NOTICE || true; }
  done
  npx tsx scripts/dev/harness/seed.ts
fi
start() { local n="$1"; shift; setsid nohup "$@" >"$RUN/$n.log" 2>&1 & echo $! >"$RUN/$n.pid"; }
PGRST_DB_URI="postgres://${PGUSER}:${PGPASSWORD}@${PGHOST}:5432/${FLOWTYM_DEV_DB}" PGRST_DB_SCHEMAS=public PGRST_DB_ANON_ROLE=anon \
  PGRST_JWT_SECRET="$JWT_SECRET" PGRST_DB_MAX_ROWS=1000 PGRST_SERVER_PORT="$REST_PORT" PGRST_DB_POOL=6 start rest "$POSTGREST"
start gateway node scripts/dev/harness/gateway.mjs
DENO_SERVE_ADDRESS="tcp:127.0.0.1:${FUNCTIONS_PORT}" SUPABASE_URL="http://127.0.0.1:${GATEWAY_PORT}" start functions "$DENO" run --allow-net --allow-env \
  --watch --config scripts/dev/harness/deno.json supabase/functions/revenue-api/index.ts
if [ "${NO_WEB:-0}" != "1" ]; then
  VITE_SUPABASE_URL="http://127.0.0.1:${GATEWAY_PORT}" VITE_SUPABASE_PUBLISHABLE_KEY=local start web npx vite --port "$WEB_PORT" --strictPort
fi
for _ in $(seq 40); do
  T=$(curl -s -X POST "http://127.0.0.1:${GATEWAY_PORT}/auth/v1/token?grant_type=password" -d '{"email":"rm@synthetique.test","password":"x"}' | sed 's/.*"access_token":"\([^"]*\)".*/\1/' || true)
  if curl -sf "http://127.0.0.1:${GATEWAY_PORT}/functions/v1/revenue-api/health" -H "authorization: Bearer $T" >/dev/null 2>&1; then echo "Prêt : interface http://127.0.0.1:${WEB_PORT}  API http://127.0.0.1:${GATEWAY_PORT}  journaux $RUN"; exit 0; fi
  sleep 1
done
echo "Démarrage incomplet, voir $RUN/*.log"; for l in "$RUN"/*.log; do echo "== $l"; tail -n 5 "$l"; done; exit 1
