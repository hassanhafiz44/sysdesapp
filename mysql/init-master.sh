#!/bin/bash
# First-boot init for the master: render init-master.sql with passwords from env.
set -e
sed -e "s/__DB_PASSWORD__/${DB_PASSWORD}/" \
    -e "s/__REPL_PASSWORD__/${REPL_PASSWORD}/" \
    /sql/init-master.sql \
  | mysql -uroot -p"${MYSQL_ROOT_PASSWORD}"
