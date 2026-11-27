import { NextResponse } from 'next/server';
import { pingCache } from '@/lib/cache';
import { readQuery } from '@/lib/db';
import { servedBy } from '@/lib/http';

export const dynamic = 'force-dynamic';

// Plain /api/health is independent of db/redis (container liveness for the LB).
// /api/health?deep=1 also checks them (informational).
export async function GET(req: Request) {
  if (new URL(req.url).searchParams.get('deep') !== '1') {
    return NextResponse.json({ ok: true });
  }
  const redis = await pingCache();
  let db: string | null = null;
  try {
    db = (await readQuery('SELECT 1')).source;
  } catch {}
  return NextResponse.json(
    { ok: redis && db !== null, redis, db, servedBy: servedBy() },
    { status: redis && db !== null ? 200 : 503 },
  );
}
