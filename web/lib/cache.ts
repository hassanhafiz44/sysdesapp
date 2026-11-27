import Redis from 'ioredis';

// Cache tier from the chapter: read-through cache with a TTL. The cache is
// volatile and optional: ANY Redis error is swallowed and we fall through to
// the database, so a dead Redis never takes the site down.

const g = globalThis as unknown as { __redis?: Redis };

function client(): Redis {
  if (!g.__redis) {
    const r = new Redis(process.env.REDIS_URL || 'redis://redis:6379', {
      lazyConnect: true, // connect on first command, not at import/build time
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false, // when down, commands fail immediately
      connectTimeout: 1000,
      retryStrategy: (times) => Math.min(times * 200, 2000), // keep reconnecting in background
    });
    r.on('error', () => {}); // avoid unhandled 'error' events; errors surface per command
    g.__redis = r;
  }
  return g.__redis;
}

// Ensure a connection attempt has been made (lazyConnect). Fails fast if down.
async function ready(): Promise<Redis> {
  const r = client();
  if (r.status === 'wait') await r.connect();
  return r;
}

export const DEFAULT_TTL = Number(process.env.CACHE_TTL_SECONDS || 60);

// Read-through: check cache; on miss load from DB, then populate with a TTL.
export async function getOrLoad<T>(
  key: string,
  loader: () => Promise<{ value: T; source: string } | null>,
  ttlSeconds = DEFAULT_TTL,
): Promise<{ value: T; source: string } | null> {
  try {
    const r = await ready();
    const hit = await r.get(key);
    if (hit !== null) return { value: JSON.parse(hit) as T, source: 'cache' };
  } catch {
    // cache down -> fall through to the loader
  }

  const loaded = await loader();
  if (loaded === null) return null; // never cache misses

  try {
    const r = await ready();
    await r.set(key, JSON.stringify(loaded.value), 'EX', ttlSeconds);
  } catch {
    // best-effort populate
  }
  return loaded;
}

// Delete-on-write keeps the cache from serving stale data after a write.
export async function invalidate(...keys: string[]): Promise<void> {
  try {
    const r = await ready();
    await r.del(...keys);
  } catch {
    // best-effort; TTL bounds staleness anyway
  }
}

export async function pingCache(): Promise<boolean> {
  try {
    return (await (await ready()).ping()) === 'PONG';
  } catch {
    return false;
  }
}
