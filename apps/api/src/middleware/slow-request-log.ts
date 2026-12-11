import type { MiddlewareHandler } from 'hono';

const defaultThresholdMs = 2000;
const queryKeys = ['q', 'page', 'tag', 'character', 'topic', 'sort'] as const;
const maxQueryValueLength = 120;

export function createSlowRequestLog(): MiddlewareHandler {
  const configuredMs = Number(process.env.SLOW_REQUEST_LOG_MS);
  const thresholdMs = Number.isSafeInteger(configuredMs) && configuredMs > 0 ? configuredMs : defaultThresholdMs;

  return async (c, next) => {
    const start = performance.now();
    await next();
    const elapsed = performance.now() - start;
    if (elapsed <= thresholdMs) return;

    const url = new URL(c.req.url);
    const query: Record<string, string> = {};
    for (const key of queryKeys) {
      const value = url.searchParams.get(key);
      if (value !== null) query[key] = value.slice(0, maxQueryValueLength);
    }
    console.log('API slow request ' + JSON.stringify({
      method: c.req.method,
      path: url.pathname,
      status: c.res.status,
      duration_ms: Math.ceil(elapsed),
      ...query,
    }));
  };
}
