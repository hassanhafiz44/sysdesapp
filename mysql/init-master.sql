-- Executed by init-master.sh (which substitutes the __PLACEHOLDERS__ from env).
-- Runs with binary logging on, so everything here replicates to the slaves.
CREATE DATABASE IF NOT EXISTS appdb;

CREATE TABLE IF NOT EXISTS appdb.items (
  id         BIGINT AUTO_INCREMENT PRIMARY KEY,
  name       VARCHAR(255) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE USER IF NOT EXISTS 'app'@'%' IDENTIFIED BY '__DB_PASSWORD__';
GRANT SELECT, INSERT, UPDATE, DELETE ON appdb.* TO 'app'@'%';

CREATE USER IF NOT EXISTS 'repl'@'%' IDENTIFIED BY '__REPL_PASSWORD__';
GRANT REPLICATION SLAVE ON *.* TO 'repl'@'%';
