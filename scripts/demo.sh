#!/usr/bin/env bash
# End-to-end checks + failure drills for the scaled stack. Run after `docker compose up -d --wait`.
# Usage: scripts/demo.sh        (restores everything it stops)
set -u
U=${URL:-http://127.0.0.1:8080}
cd "$(dirname "$0")/.."
pass=0; fail=0
ok(){ echo "  PASS  $1"; pass=$((pass+1)); }
bad(){ echo "  FAIL  $1"; fail=$((fail+1)); }
check(){ if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (got '$2', want '$3')"; fi; }
post(){ curl -s -X POST "$U/api/items" -H 'content-type: application/json' -d "{\"name\":\"$1\"}"; }
src(){ grep -o '"source":"[^"]*"' | cut -d'"' -f4; }
ids(){ grep -o '"id":[0-9]*' | head -1 | cut -d: -f2; }
repl(){ docker exec "$1" sh -c 'MYSQL_PWD=$MYSQL_ROOT_PASSWORD mysql -uroot -e "SHOW REPLICA STATUS\G"' 2>/dev/null | grep -cE 'Replica_(IO|SQL)_Running: Yes'; }

echo "== 1. replication"; for s in mysql-slave1 mysql-slave2; do check "$s IO+SQL threads running" "$(repl $s)" 2; done
echo "== 2. load balancing"; n=$(for i in $(seq 9); do curl -s $U/api/whoami; echo; done | sort -u | wc -l); check "9 requests hit 3 distinct web servers" "$n" 3
echo "== 3. web servers publish no host ports"; check "web1 ports" "$(docker port web1 | wc -l)" 0
echo "== 4. write -> master, read -> slave -> cache"
id=$(post "demo-$RANDOM" | ids); sleep 1
check "first read served by a slave" "$(curl -s $U/api/items/$id | src | sed 's/[0-9]$//')" "mysql-slave"
check "second read served by cache" "$(curl -s $U/api/items/$id | src)" "cache"
check "write source is master" "$(post w | src)" "mysql-master"
echo "== 5. slave rejects writes"; docker exec mysql-slave1 sh -c 'MYSQL_PWD=$MYSQL_ROOT_PASSWORD mysql -uroot -e "INSERT INTO appdb.items(name) VALUES(\"x\")"' 2>&1 | grep -q 1290 && ok "slave write refused (1290)" || bad "slave accepted a write"
codes(){ for i in $(seq "$1"); do curl -s -o /dev/null -w '%{http_code}\n' --max-time 15 "$2"; done | sort | uniq -c | tr -s ' ' | tr '\n' ';'; }

echo "== 6. drill: web2 down"; docker stop web2 >/dev/null
check "15 requests all 200" "$(codes 15 $U/api/whoami)" " 15 200;"; docker start web2 >/dev/null
echo "== 7. drill: slave1 down"; docker stop mysql-slave1 >/dev/null
for i in 1 2 3 4; do post "d$i" >/dev/null; done; sleep 1
last=$(post probe | ids); sleep 1
check "uncached read still works" "$(curl -s -o /dev/null -w '%{http_code}' $U/api/items/$last)" 200; docker start mysql-slave1 >/dev/null
echo "== 8. drill: redis down"; docker stop redis >/dev/null
check "reads still 200 (straight to DB)" "$(codes 3 $U/api/items/$id)" " 3 200;"
check "writes still 201" "$(curl -s -o /dev/null -w '%{http_code}' -X POST $U/api/items -H 'content-type: application/json' -d '{"name":"r"}')" 201; docker start redis >/dev/null
echo "== 9. drill: master down"; docker stop mysql-master >/dev/null
check "write fails cleanly with 503" "$(curl -s -o /dev/null -w '%{http_code}' -X POST $U/api/items -H 'content-type: application/json' -d '{"name":"n"}')" 503
check "reads of existing data still 200" "$(curl -s -o /dev/null -w '%{http_code}' $U/api/items/$id)" 200
docker start mysql-master >/dev/null

echo "== restoring: waiting for all services healthy"; docker compose up -d --wait --wait-timeout 240 >/dev/null 2>&1
check "all services healthy again" "$(docker compose ps --format '{{.Status}}' | grep -vc healthy)" 0
echo; echo "passed=$pass failed=$fail"; [ "$fail" -eq 0 ]
