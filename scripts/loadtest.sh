#!/usr/bin/env bash
# Load test the stack with k6 (run in a throwaway container) and report per-container CPU/memory.
# Usage: scripts/loadtest.sh [smoke|default|stress]
#   smoke   ~25s, up to 10 users      default ~85s, up to 30 users      stress ~140s, up to 150 users
# This Pi is shared with other services and the load generator runs on it too, so numbers are
# conservative and `stress` can slow down your other containers (k6 is capped to 1 CPU / 512MB).
set -uo pipefail
cd "$(dirname "$0")/.."
PROFILE=${1:-default}; URL=${URL:-http://127.0.0.1:8080}
case $PROFILE in smoke|default|stress) ;; *) echo "usage: $0 [smoke|default|stress]"; exit 2;; esac
curl -sf --max-time 5 "$URL/api/whoami" >/dev/null || { echo "stack not reachable at $URL (docker compose up -d --wait)"; exit 1; }
if [ "$PROFILE" = stress ]; then echo "STRESS profile: up to 150 users on a shared Pi. Ctrl-C within 5s to abort."; sleep 5; fi

temp(){ awk '{printf "%.1fC", $1/1000}' /sys/class/thermal/thermal_zone0/temp 2>/dev/null || echo n/a; }
echo "before: load $(cut -d' ' -f1-3 /proc/loadavg), cpu temp $(temp)"
SAMPLES=$(mktemp); CONTAINERS="nginx web1 web2 web3 mysql-master mysql-slave1 mysql-slave2 redis"
( while :; do docker stats --no-stream --format '{{.Name}} {{.CPUPerc}} {{.MemUsage}}' $CONTAINERS >>"$SAMPLES" 2>/dev/null; done ) &
SAMPLER=$!
cleanup(){ kill $SAMPLER 2>/dev/null; wait $SAMPLER 2>/dev/null; rm -f "$SAMPLES"; }
trap cleanup EXIT

docker run --rm --network host --cpus 1 --memory 512m -v "$PWD/scripts/loadtest:/scripts:ro" \
  -e BASE_URL="$URL" -e PROFILE="$PROFILE" grafana/k6:1.4.0 run --quiet /scripts/loadtest.js
rc=$?

kill $SAMPLER 2>/dev/null; wait $SAMPLER 2>/dev/null
echo "== peak per container during the test (CPU: 100% = 1 core of 4)"
awk '{c=$2; sub("%","",c); if (c+0>cpu[$1]) cpu[$1]=c+0; mem[$1]=$3} END{for(n in cpu) printf "  %-20s cpu %6.1f%%   mem %s\n", n, cpu[n], mem[n]}' "$SAMPLES" | sort -k3 -nr
echo "after: load $(cut -d' ' -f1-3 /proc/loadavg), cpu temp $(temp)"

# remove the rows the test created (the delete replicates to the slaves)
docker exec mysql-master sh -c 'MYSQL_PWD=$MYSQL_ROOT_PASSWORD mysql -uroot -N -e "DELETE FROM appdb.items WHERE name LIKE \"loadtest-%\"; SELECT ROW_COUNT()"' 2>/dev/null | sed 's/^/cleaned up test rows: /'
exit $rc
