import { NextResponse } from 'next/server';
import { getOrLoad, invalidate } from '@/lib/cache';
import { readQuery, writeQuery } from '@/lib/db';
import { fail, servedBy } from '@/lib/http';
import { withLog } from '@/lib/log';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> }; // Next 15: params is a Promise

const parseId = (s: string) => (/^\d{1,18}$/.test(s) ? s : null);

// GET: read-through cache (key item:<id>); on miss read from a slave and cache with TTL.
// Misses (404) are not cached.
export const GET = withLog('/api/items/[id]', async (_req: Request, { params }: Ctx) => {
  const id = parseId((await params).id);
  if (!id) return NextResponse.json({ error: 'invalid id' }, { status: 400 });
  try {
    const res = await getOrLoad(`item:${id}`, async () => {
      const { rows, source } = await readQuery('SELECT id, name, created_at FROM items WHERE id = ?', [id]);
      return rows.length ? { value: rows[0], source } : null;
    });
    if (!res) return NextResponse.json({ error: 'not found', servedBy: servedBy() }, { status: 404 });
    return NextResponse.json({ item: res.value, servedBy: servedBy(), source: res.source });
  } catch (err) {
    return fail(err);
  }
});

// DELETE: write to master, then invalidate cached item and list.
export const DELETE = withLog('/api/items/[id]', async (_req: Request, { params }: Ctx) => {
  const id = parseId((await params).id);
  if (!id) return NextResponse.json({ error: 'invalid id' }, { status: 400 });
  try {
    const res = await writeQuery('DELETE FROM items WHERE id = ?', [id]);
    await invalidate(`item:${id}`, 'items:latest');
    if (res.affectedRows === 0) return NextResponse.json({ error: 'not found' }, { status: 404 });
    return NextResponse.json({ deleted: id, servedBy: servedBy() });
  } catch (err) {
    return fail(err);
  }
});
