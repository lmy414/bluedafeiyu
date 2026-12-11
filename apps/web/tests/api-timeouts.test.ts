import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { dev } from 'astro';
import type { APIContext } from 'astro';
import { archivedNationalDay, loadActiveEvent } from '../src/lib/active-event.js';
import { apiTimeoutSignal } from '../src/lib/api-timeouts.js';
import { legacyMediaResponse } from '../src/lib/legacy-media.js';
import { POST as postPublicAction } from '../src/pages/api/v1/[...publicAction].js';
import { GET as getOpenApi } from '../src/pages/open-api/v1/[...resource].js';

// The Node test runner does not provide Astro's import.meta.env.
process.env.API_BASE_URL = 'http://api.example';
process.env.ASTRO_TELEMETRY_DISABLED = '1';
process.env.ASTRO_DISABLE_UPDATE_CHECK = 'true';

beforeEach(t => {
  const previousTimeout = process.env.API_TIMEOUT_MS;
  delete process.env.API_TIMEOUT_MS;
  t.after(() => {
    if (previousTimeout === undefined) delete process.env.API_TIMEOUT_MS;
    else process.env.API_TIMEOUT_MS = previousTimeout;
  });
});

test('API timeout defaults to 10 seconds and only accepts positive integer timer delays', t => {
  const timeout = t.mock.method(AbortSignal, 'timeout', (_ms: number) => new AbortController().signal);
  apiTimeoutSignal();
  assert.equal(timeout.mock.calls[0]?.arguments[0], 10_000);

  for (const value of ['1750', '', 'text', '0', '-1', '1.5', '0x10', '1e3', '2147483648', 'Infinity']) {
    process.env.API_TIMEOUT_MS = value;
    apiTimeoutSignal();
    assert.equal(timeout.mock.calls.at(-1)?.arguments[0], value === '1750' ? 1750 : 10_000, value);
  }
});

test('Chinese search serves a four-second response and returns 503 when its configured timeout expires', { timeout: 45_000 }, async t => {
  const server = await dev({ root: new URL('../', import.meta.url), logLevel: 'silent', devToolbar: { enabled: false }, server: { host: '127.0.0.1', port: 0 } });
  t.after(() => server.stop());
  const fetchPage = globalThis.fetch;
  const searchUrl = new URL(`http://127.0.0.1:${server.address.port}/search`);
  searchUrl.searchParams.set('q', '写作');

  const timeout = t.mock.method(AbortSignal, 'timeout');
  let worksRespond = true;
  const workRequests: { url: URL; signal: AbortSignal }[] = [];
  t.mock.method(globalThis, 'fetch', async (url: URL, { signal }: { signal: AbortSignal }) => {
    if (url.pathname !== '/api/v1/works') return Response.json({ items: [], total: 0 });
    workRequests.push({ url, signal });
    if (worksRespond) {
      await delay(4_000, undefined, { signal });
      return Response.json({ items: [], total: 0 });
    }
    return new Promise<Response>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  });

  const success = await fetchPage(searchUrl, { signal: t.signal });
  assert.equal(success.status, 200);
  await success.text();
  const [slowRequest] = workRequests;
  assert.ok(slowRequest);
  assert.equal(slowRequest.url.searchParams.get('q'), '写作');
  assert.equal(timeout.mock.calls.find(call => call.result === slowRequest.signal)?.arguments[0], 10_000);

  worksRespond = false;
  process.env.API_TIMEOUT_MS = '150';
  const unavailable = await fetchPage(searchUrl, { signal: t.signal });
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.headers.get('cache-control'), 'no-store');
  await unavailable.text();
  const [, unavailableRequest] = workRequests;
  assert.ok(unavailableRequest);
  assert.equal(unavailableRequest.signal.reason?.name, 'TimeoutError');
  assert.equal(timeout.mock.calls.find(call => call.result === unavailableRequest.signal)?.arguments[0], 150);
});

test('legacy media, view and download counts, and OpenAPI use the configured timeout', async t => {
  process.env.API_TIMEOUT_MS = '7250';
  const timeout = t.mock.method(AbortSignal, 'timeout', (_ms: number) => new AbortController().signal);
  const fetchMock = t.mock.method(globalThis, 'fetch', async (url: URL, _init: RequestInit) => url.pathname === '/api/v1/legacy-media'
    ? Response.json({ ok: true, status: 301, location: '/new-image.webp' })
    : Response.json({ ok: true }));
  const origin = 'https://archive.example';
  assert.equal((await legacyMediaResponse(new URL('/submissions/old.png', origin), 'GET'))?.status, 301);
  for (const operation of ['view', 'download']) {
    const publicAction = `works/example/${operation}`;
    const url = new URL(`/api/v1/${publicAction}`, origin);
    const request = new Request(url, { method: 'POST', headers: { Origin: origin } });
    assert.equal((await postPublicAction({ params: { publicAction }, url, request, clientAddress: '127.0.0.1' } as APIContext)).status, 200);
  }
  const request = new Request(`${origin}/open-api/v1/index.json`);
  assert.equal((await getOpenApi({ params: { resource: 'index.json' }, request } as APIContext)).status, 200);

  assert.deepEqual(timeout.mock.calls.map(call => call.arguments[0]), [7250, 7250, 7250, 7250]);
  assert.deepEqual(fetchMock.mock.calls.map(call => call.arguments[0].pathname), [
    '/api/v1/legacy-media', '/api/v1/works/example/view', '/api/v1/works/example/download', '/open-api/v1/index.json',
  ]);
  assert.deepEqual(fetchMock.mock.calls.map(call => call.arguments[1].signal), timeout.mock.calls.map(call => call.result));
});

test('activity popup and preview retain their short timeouts and degrade if the API is unavailable', async t => {
  process.env.API_TIMEOUT_MS = '7250';
  const reason = new DOMException('The operation timed out', 'TimeoutError');
  const timeout = t.mock.method(AbortSignal, 'timeout', (_ms: number) => AbortSignal.abort(reason));
  t.mock.method(globalThis, 'fetch', async (_url: URL, { signal }: { signal: AbortSignal }) => signal.throwIfAborted());

  assert.equal(await loadActiveEvent('zh'), undefined);
  assert.deepEqual(await loadActiveEvent('zh', '1'), { activeEvent: undefined, preview: { event: archivedNationalDay, isPreview: true } });
  assert.deepEqual(timeout.mock.calls.map(call => call.arguments[0]), [250, 900, 900]);
});
