import os from 'os';
import { NextResponse } from 'next/server';
import { log } from './log';

// Which container answered. Web tier is stateless, so any instance can serve
// any request; this makes the load balancer's round-robin visible.
// (os.hostname(), not process.env.HOSTNAME which is set to 0.0.0.0 for binding.)
export const servedBy = () => os.hostname();

// Clean JSON error instead of a crash/hang when a backend is unavailable.
export function fail(err: unknown, status = 503) {
  log('error', 'backend_error', { error: (err as Error)?.message });
  return NextResponse.json(
    { error: 'backend unavailable', detail: (err as Error)?.message, servedBy: servedBy() },
    { status },
  );
}
