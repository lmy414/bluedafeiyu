import type { Context, MiddlewareHandler } from 'hono';
import { routePath } from 'hono/route';

const toolActions = new Set(['list', 'rules', 'sync', 'claim', 'get', 'image', 'draft', 'locale', 'validate', 'complete', 'release', 'status', 'ack', 'reply-failed']);
const toolTargets = new Set(['submission', 'admin', 'requests', 'videos', 'topics']);

interface ToolInputSummary {
  action?: string;
  target?: string;
  id?: string;
  jobId?: string;
}

export type ToolRequestEnv = { Variables: { toolInput?: ToolInputSummary } };

export function recordToolInput(c: Context<ToolRequestEnv>, body: Record<string, unknown>) {
  const { action, target, id, jobId } = body;
  c.set('toolInput', {
    action: typeof action === 'string' && toolActions.has(action) ? action : undefined,
    target: typeof target === 'string' && toolTargets.has(target) ? target : undefined,
    id: typeof id === 'string' && /^[a-z0-9_-]{1,100}$/i.test(id) ? id : undefined,
    jobId: typeof jobId === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(jobId) ? jobId : undefined,
  });
}

export function requestTimeout(timeoutMs: number): MiddlewareHandler<ToolRequestEnv> {
  return async (c, next) => {
    const started = performance.now();
    const route = routePath(c, -1);
    const logFields = () => ({ method: c.req.method, route, durationMs: Math.round(performance.now() - started), ...c.get('toolInput') });
    let timer: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    const deadline = new Promise<true>(resolve => { timer = setTimeout(() => resolve(true), timeoutMs); });
    const completed = next().then(() => {
      if (timedOut) console.info('API request finished after timeout', logFields());
      else if (c.get('toolInput')) console.info('Hermes tool completed', { ...logFields(), status: c.res.status });
    });
    try {
      if (await Promise.race([completed, deadline])) {
        timedOut = true;
        console.warn('API request timed out', { ...logFields(), status: 504 });
        // Finalize the response while the downstream work continues.
        c.res = c.json({ ok: false, error: 'request_timeout', message: '请求处理超时' }, 504, { 'Cache-Control': 'no-store' });
      }
    } finally {
      clearTimeout(timer);
    }
  };
}
