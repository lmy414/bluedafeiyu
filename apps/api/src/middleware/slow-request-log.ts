import type { MiddlewareHandler } from 'hono';
import { routePath } from 'hono/route';

const defaultThresholdMs = 2000;

export interface CatalogTiming {
  cache: 'cold' | 'hit' | 'shared' | 'revalidated' | 'rebuild';
  fingerprint_ms?: number;
  load_ms?: number;
  build_ms?: number;
  serialize_ms?: number;
}

// Never attach diagnostics to public response headers or to a cached document.
const timings = new WeakMap<Request, CatalogTiming>();

export function catalogTiming(request: Request): CatalogTiming {
  const timing: CatalogTiming = { cache: 'cold' };
  timings.set(request, timing);
  return timing;
}

function requestPath(path: string, route: string) {
  if (!path.startsWith('/open-api/v1/')) return route;
  if (/^\/open-api\/v1\/(index|manifest|works|taxonomy|characters|categories|topics|tags|creators)\.json$/.test(path))
    return path;
  if (path.startsWith('/open-api/v1/works/page/')) return '/open-api/v1/works/page/:page.json';
  const kind = /^\/open-api\/v1\/(works|characters|categories|topics|tags|creators)\//.exec(path)?.[1];
  return kind ? `/open-api/v1/${kind}/:id.json` : '/open-api/v1/*';
}

export function createSlowRequestLog(): MiddlewareHandler {
  const configuredMs = Number(process.env.SLOW_REQUEST_LOG_MS);
  const thresholdMs = Number.isSafeInteger(configuredMs) && configuredMs > 0 ? configuredMs : defaultThresholdMs;

  return async (c, next) => {
    const start = performance.now();
    await next();
    const elapsed = performance.now() - start;
    if (elapsed <= thresholdMs) return;

    const path = requestPath(c.req.path, routePath(c, -1));
    console.log(
      'API slow request ' +
        JSON.stringify({
          method: c.req.method,
          path,
          status: c.res.status,
          duration_ms: Math.ceil(elapsed),
          ...(path === '/api/v1/works' && c.req.query('q') ? { search: true } : {}),
          ...timings.get(c.req.raw),
        }),
    );
  };
}
