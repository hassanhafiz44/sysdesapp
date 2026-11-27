import mysql, { Pool, RowDataPacket } from 'mysql2/promise';
import { log } from './log';

// Data tier from the chapter: ONE master takes all writes, N slaves serve reads.
// Pools are created lazily (nothing connects until the first query), so the
// image build and container start need no DB access.

const MASTER = process.env.DB_HOST_MASTER || 'mysql-master';
const SLAVES = (process.env.DB_HOSTS_SLAVES || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

function makePool(host: string): Pool {
  return mysql.createPool({
    host,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'app',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'appdb',
    connectTimeout: 2000, // fail fast so a dead node is skipped quickly
    connectionLimit: 5,
    waitForConnections: true,
    timezone: 'Z',
  });
}

interface State {
  writePool: Pool;
  readPools: { host: string; pool: Pool }[];
  rr: number; // round-robin counter
}

// Keep singletons on globalThis so Next dev / hot reload doesn't leak pools.
const g = globalThis as unknown as { __db?: State };
const state: State = (g.__db ??= {
  writePool: makePool(MASTER),
  readPools: SLAVES.map((host) => ({ host, pool: makePool(host) })),
  rr: 0,
});

export const writePool = state.writePool;
export const MASTER_NAME = MASTER;

// Writes ALWAYS go to the master.
export async function writeQuery(sql: string, params: unknown[] = []) {
  const [res] = await state.writePool.query(sql, params);
  return res as mysql.ResultSetHeader;
}

// Reads: round-robin over slaves; if a slave is down try the next one;
// if all slaves fail, fall back to the master (chapter: slave down -> reads
// are redirected to other slaves / the master).
export async function readQuery<T = RowDataPacket>(
  sql: string,
  params: unknown[] = [],
): Promise<{ rows: T[]; source: string }> {
  const n = state.readPools.length;
  const start = state.rr++ % Math.max(n, 1);
  for (let i = 0; i < n; i++) {
    const { host, pool } = state.readPools[(start + i) % n];
    try {
      const [rows] = await pool.query(sql, params);
      return { rows: rows as T[], source: host };
    } catch (err) {
      log('warn', 'slave_read_failed', { db_host: host, error: (err as Error).message });
    }
  }
  log('warn', 'read_fallback_to_master', { db_host: MASTER });
  const [rows] = await state.writePool.query(sql, params);
  return { rows: rows as T[], source: MASTER };
}
