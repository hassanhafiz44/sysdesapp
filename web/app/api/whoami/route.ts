import { NextResponse } from 'next/server';
import { servedBy } from '@/lib/http';
import { withLog } from '@/lib/log';

export const dynamic = 'force-dynamic';

export const GET = withLog('/api/whoami', async () => {
  return NextResponse.json({ servedBy: servedBy() });
});
