#!/usr/bin/env bash
# Arrête uniquement les processus lancés par up.sh pour ce décalage, et attend leur fin
# (sinon le port est encore occupé au redémarrage).
RUN="/tmp/flowtym-harness-${1:-0}"
for p in "$RUN"/*.pid; do
  [ -f "$p" ] || continue
  pid="$(cat "$p")"; kill -- "-$pid" 2>/dev/null
  for _ in $(seq 50); do kill -0 "$pid" 2>/dev/null || break; sleep 0.1; done
  rm -f "$p"
done
exit 0
