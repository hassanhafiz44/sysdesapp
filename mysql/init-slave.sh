#!/bin/bash
# First-boot init for a slave: wait for the master, point replication at it
# (GTID auto-position), start it, then lock the server down with super_read_only.
# Schema and the app/repl users are NOT created here; they arrive via replication.
set -e
export MYSQL_PWD="${MYSQL_ROOT_PASSWORD}"
SOURCE_HOST="${SOURCE_HOST:-mysql-master}"

echo "init-slave: waiting for ${SOURCE_HOST} and the repl user..."
until MYSQL_PWD="${REPL_PASSWORD}" mysql -h"${SOURCE_HOST}" -urepl -e 'SELECT 1' >/dev/null 2>&1; do
  sleep 2
done

mysql -uroot <<SQL
CHANGE REPLICATION SOURCE TO
  SOURCE_HOST='${SOURCE_HOST}',
  SOURCE_PORT=3306,
  SOURCE_USER='repl',
  SOURCE_PASSWORD='${REPL_PASSWORD}',
  SOURCE_AUTO_POSITION=1,
  GET_SOURCE_PUBLIC_KEY=1;
START REPLICA;
SET PERSIST super_read_only=ON;
SQL
echo "init-slave: replication configured."
