#!/bin/bash
# Healthy only when: both replication threads run, super_read_only is on, and the
# schema + app user have arrived via replication.
export MYSQL_PWD="${MYSQL_ROOT_PASSWORD}"
Q() { mysql -h127.0.0.1 -uroot -N -e "$1" 2>/dev/null; }
[ "$(mysql -h127.0.0.1 -uroot -e 'SHOW REPLICA STATUS\G' 2>/dev/null | grep -cE '^\s*Replica_(IO|SQL)_Running: Yes')" = "2" ] || exit 1
[ "$(Q 'SELECT @@global.super_read_only')" = "1" ] || exit 1
[ "$(Q "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='appdb' AND table_name='items'")" = "1" ] || exit 1
[ "$(Q "SELECT COUNT(*) FROM mysql.user WHERE user='app'")" = "1" ] || exit 1
