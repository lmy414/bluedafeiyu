import assert from 'node:assert/strict';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { drizzle } from 'drizzle-orm/pg-proxy';
import { Hono } from 'hono';
import { catalogTiming, createSlowRequestLog } from '../middleware/slow-request-log.js';
import { createApp } from '../app.js';
import { loadConfig } from '../config.js';
import type { Database } from '../db/client.js';
import { formatStartupLog } from '../startup-log.js';

const config = loadConfig({
  DATABASE_URL: 'postgres://test:test@127.0.0.1:5432/test',
  R2_ACCOUNT_ID: 'a'.repeat(32),
  R2_ACCESS_KEY_ID: 'test',
  R2_SECRET_ACCESS_KEY: 'test',
  SESSION_SECRET: 'b'.repeat(32),
});

const worksPath = '/api/v1/works';
const logPrefix = 'API slow request ';

function captureRequests(t: TestContext) {
  const previousThreshold = process.env.SLOW_REQUEST_LOG_MS;
  t.after(() => {
    if (previousThreshold === undefined) delete process.env.SLOW_REQUEST_LOG_MS;
    else process.env.SLOW_REQUEST_LOG_MS = previousThreshold;
  });
  const log = t.mock.method(console, 'log', () => {});
  let now = 0;
  t.mock.method(performance, 'now', () => now);

  function appFor(durationMs: number, threshold?: string, queryError?: Error) {
    if (threshold === undefined) delete process.env.SLOW_REQUEST_LOG_MS;
    else process.env.SLOW_REQUEST_LOG_MS = threshold;
    const db = drizzle(async (statement) => {
      // Keyword searches prefix the statement with the matching_characters CTE.
      if (!/select count\(\*\) from "works"/.test(statement)) return { rows: [] };
      now += durationMs;
      if (queryError) throw queryError;
      return { rows: [[0]] };
    }) as unknown as Database;
    return createApp({ db, config });
  }

  function readLog() {
    assert.equal(log.mock.callCount(), 1);
    const [line] = log.mock.calls[0]!.arguments;
    assert.equal(log.mock.calls[0]!.arguments.length, 1);
    assert.equal(typeof line, 'string');
    assert.ok(line.startsWith(logPrefix));
    assert.doesNotMatch(line, /[\r\n]/);
    return { line, data: JSON.parse(line.slice(logPrefix.length)) };
  }

  return { appFor, log, readLog };
}

test('fast requests and requests at the default threshold are silent', async (t) => {
  const { appFor, log } = captureRequests(t);
  for (const durationMs of [12, 2000]) {
    const response = await appFor(durationMs).request(worksPath);
    assert.equal(response.status, 200);
  }
  assert.equal(log.mock.callCount(), 0);
});

test('slow searches report the operation but no query values or credentials', async (t) => {
  const { appFor, readLog } = captureRequests(t);
  const query = 'q=blue%20fish&page=2&tag=fan%0Aart&character=deepseek&sort=oldest&token=query-secret';
  const response = await appFor(2001).request(worksPath + '?' + query, {
    headers: { Authorization: 'Bearer header-secret', Cookie: 'session=cookie-secret' },
  });
  assert.equal(response.status, 200);
  const { line, data } = readLog();
  assert.deepEqual(data, {
    method: 'GET',
    path: worksPath,
    status: 200,
    duration_ms: 2001,
    search: true,
  });
  assert.ok(!line.includes(query));
  assert.doesNotMatch(line, /token|query-secret|header-secret|cookie-secret|blue|deepseek|fan|oldest/i);
});

test('SLOW_REQUEST_LOG_MS overrides the threshold and HEAD keeps its request method', async (t) => {
  const { appFor, readLog } = captureRequests(t);
  const response = await appFor(51, '50').request(worksPath, { method: 'HEAD' });
  assert.equal(response.status, 200);
  assert.equal(await response.text(), '');
  assert.deepEqual(readLog().data, { method: 'HEAD', path: worksPath, status: 200, duration_ms: 51 });
});

test('slow catalog logging exposes route templates and cache stages, not request identifiers', async (t) => {
  const log = t.mock.method(console, 'log', () => {});
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const app = new Hono();
  app.use(createSlowRequestLog());
  app.get('/open-api/v1/*', (c) => {
    const timing = catalogTiming(c.req.raw);
    timing.cache = 'hit';
    timing.serialize_ms = 0;
    now += 3000;
    return c.body(null, 304);
  });
  await app.request('/open-api/v1/works/secret-id.json?q=secret-search');
  const line = String(log.mock.calls[0]!.arguments[0]);
  assert.doesNotMatch(line, /secret/);
  assert.deepEqual(JSON.parse(line.slice(logPrefix.length)), {
    method: 'GET',
    path: '/open-api/v1/works/:id.json',
    status: 304,
    duration_ms: 3000,
    cache: 'hit',
    serialize_ms: 0,
  });
});

test('invalid SLOW_REQUEST_LOG_MS values fall back to 2000 ms', async (t) => {
  const { appFor, log } = captureRequests(t);
  for (const threshold of ['', 'bad', '0', '-10', '1.5', 'Infinity']) {
    assert.equal((await appFor(100, threshold).request(worksPath)).status, 200);
    assert.equal(log.mock.callCount(), 0, threshold);
    assert.equal((await appFor(2001, threshold).request(worksPath)).status, 200);
    assert.equal(log.mock.callCount(), 1, threshold);
    log.mock.resetCalls();
  }
});

test('slow errors log the status from the existing error handler and preserve the response', async (t) => {
  const { appFor, readLog } = captureRequests(t);
  const errorLog = t.mock.method(console, 'error', () => {});
  const response = await appFor(2500, undefined, new Error('test database error')).request(worksPath);
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { ok: false, error: 'internal_error', message: '请求处理失败' });
  assert.equal(errorLog.mock.callCount(), 1);
  assert.deepEqual(readLog().data, { method: 'GET', path: worksPath, status: 500, duration_ms: 2500 });
});

test('the startup log formats build metadata and falls back when it is unavailable', () => {
  assert.equal(
    formatStartupLog('127.0.0.1', 4331, { version: '0.1.0', commit: 'ed7a205\n' }),
    'dafeiyu API listening at http://127.0.0.1:4331 version=0.1.0 commit=ed7a205',
  );
  assert.equal(
    formatStartupLog('127.0.0.1', 4331),
    'dafeiyu API listening at http://127.0.0.1:4331 version=unknown commit=unknown',
  );
  assert.equal(
    formatStartupLog('127.0.0.1', 4331, { version: ' ', commit: 'ed7a205' }),
    'dafeiyu API listening at http://127.0.0.1:4331 version=unknown commit=ed7a205',
  );
});
