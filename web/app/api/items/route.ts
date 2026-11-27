import { NextResponse } from 'next/server';
import { getOrLoad, invalidate } from '@/lib/cache';
import { MASTER_NAME, readQuery, writeQuery } from '@/lib/db';
import { fail, servedBy } from '@/lib/http';
import { withLog } from '@/lib/log';

export const dynamic = 'force-dynamic';

// POST: writes go to the MASTER only; then delete the cached list (delete-on-write).
export const POST = withLog('/api/items', async (req: Request) => {
  let body: { name?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'invalid JSON body' }, { status: 400 });
  }
  const name = body?.name;
  if (typeof name !== 'string' || name.trim() === '' || name.length > 255) {
    return NextResponse.json({ error: 'name must be a non-empty string <= 255 chars' }, { status: 400 });
  }
  try {
    const res = await writeQuery('INSERT INTO items (name) VALUES (?)', [name]);
    await invalidate('items:latest');
    return NextResponse.json(
      { id: res.insertId, name, servedBy: servedBy(), source: MASTER_NAME },
      { status: 201 },
    );
  } catch (err) {
    return fail(err);
  }
});

// GET: latest 20 items, read-through cache, DB read served by a slave.
export const GET = withLog('/api/items', async () => {
  try {
    const res = await getOrLoad('items:latest', async () => {
      const { rows, source } = await readQuery('SELECT id, name, created_at FROM items ORDER BY id DESC LIMIT 20');
      return { value: rows, source };
    });
    return NextResponse.json({ items: res!.value, servedBy: servedBy(), source: res!.source });
  } catch (err) {
    return fail(err);
  }
});
