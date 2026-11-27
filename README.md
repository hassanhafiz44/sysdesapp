# Scaled system on one box (Docker Compose)

```
client -> nginx :8080 (public + private nets)
            -> web1, web2, web3  (Next.js, stateless, private net only)
                  -> redis         (read-through cache, 60s TTL, 64mb allkeys-lru)
                  -> mysql-master  (writes)
                  -> mysql-slave1, mysql-slave2 (reads, GTID replication, super_read_only)
```
Only nginx publishes a port. The `private` network is `internal: true` (no outside route).
Credentials are dev-only values in `.env`.

## Run
```bash
docker compose up -d --build     # first build of web/ is slow on a Pi
docker compose ps                # everything should become (healthy)
curl -s localhost:8080/api/whoami   # repeat: cycles web1 -> web2 -> web3
# from another machine on the LAN: curl -s http://192.168.1.27:8080/api/whoami
docker compose down -v           # stop and delete all data
```
MySQL init scripts only run on an empty data dir; use `down -v` to re-initialise.

## Checks
```bash
# replication threads (both must say Yes), per slave
docker exec -e MYSQL_PWD=rootpass mysql-slave1 mysql -uroot -e 'SHOW REPLICA STATUS\G' | grep Running:
# a slave rejects writes
docker exec -e MYSQL_PWD=rootpass mysql-slave1 mysql -uroot appdb -e "INSERT INTO items(name) VALUES('x')"
# memory footprint
docker stats --no-stream
```

## Failure drills
- **Web server dies:** `docker stop web2`; requests keep succeeding via web1/web3 (a request or two
  may take ~2s while nginx times out on the dead one; after 2 failures it is skipped for 5s).
  `docker start web2` brings it back into rotation automatically (same IP, so nginx's passive health check picks it up).
- **Slave dies:** `docker stop mysql-slave1`; reads fall back to slave2 / master.
  `docker start mysql-slave1` and it catches up via GTID.
- **Cache dies:** `docker stop redis`; reads go straight to a slave, site stays up (cache is volatile; it is a SPOF by design here).
- **Master dies:** `docker stop mysql-master`; writes fail, reads continue. Slaves report unhealthy
  (replication thread down) but keep serving. Manual promotion of slave1:
  ```bash
  docker exec -e MYSQL_PWD=rootpass mysql-slave1 mysql -uroot -e \
    "STOP REPLICA; RESET REPLICA ALL; SET PERSIST super_read_only=OFF; SET PERSIST read_only=OFF;"
  # point the other slave at the new master
  docker exec -e MYSQL_PWD=rootpass mysql-slave2 mysql -uroot -e \
    "STOP REPLICA; CHANGE REPLICATION SOURCE TO SOURCE_HOST='mysql-slave1', SOURCE_USER='repl', SOURCE_PASSWORD='replpass', SOURCE_AUTO_POSITION=1, GET_SOURCE_PUBLIC_KEY=1; START REPLICA;"
  ```
  The app still targets `DB_HOST_MASTER=mysql-master`, so you would also repoint that
  (e.g. change it to `mysql-slave1` and `docker compose up -d web1 web2 web3`). Production failover is harder:
  the promoted slave may be missing writes the old master had acknowledged.

## Notes
- nginx resolves web1-3 once at startup (no `resolve`: it caused one 502 per web failure). If a web container is recreated with a new IP, run `docker compose restart nginx`.
- Logs: every container logs JSON to stdout; read with `docker logs <name>`.
- Replication is async: a read right after a write may briefly miss on a slave.
- `super_read_only` is enabled by `init-slave.sh` via `SET PERSIST` (setting it in the .cnf breaks the image's first-boot init).
