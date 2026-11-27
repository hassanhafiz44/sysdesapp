// One JSON object per line on stdout (read it with `docker logs`).
type Fields = Record<string, string | number | boolean | null | undefined>;

export function log(logLevel: 'info' | 'warn' | 'error', event: string, fields: Fields = {}) {
  console.log(JSON.stringify({ log_level: logLevel, event, ...fields }));
}

// Wrap a route handler: log one line per request with status and duration.
// `data_source` is where the answer came from (cache / mysql-slaveN / mysql-master),
// read from the JSON body's `source` field when present.
export function withLog<C>(route: string, handler: (req: Request, ctx: C) => Promise<Response>) {
  return async (req: Request, ctx: C): Promise<Response> => {
    const start = performance.now();
    const fields = { method: req.method, route, uri: new URL(req.url).pathname };
    let res: Response;
    try {
      res = await handler(req, ctx);
    } catch (err) {
      log('error', 'request', {
        ...fields,
        status: 500,
        duration_ms: Math.round(performance.now() - start),
        error: (err as Error)?.message,
      });
      throw err;
    }
    let dataSource: string | undefined;
    if (res.headers.get('content-type')?.includes('json')) {
      const body = (await res.clone().json().catch(() => null)) as { source?: unknown } | null;
      if (typeof body?.source === 'string') dataSource = body.source;
    }
    log(res.status >= 500 ? 'error' : res.status >= 400 ? 'warn' : 'info', 'request', {
      ...fields,
      status: res.status,
      duration_ms: Math.round(performance.now() - start),
      data_source: dataSource,
    });
    return res;
  };
}
