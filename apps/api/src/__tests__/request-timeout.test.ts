import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { drizzle } from 'drizzle-orm/pg-proxy';
import type { RemoteCallback } from 'drizzle-orm/pg-proxy';
import { createApp } from '../app.js';
import { loadConfig } from '../config.js';
import type { Database } from '../db/client.js';

const env = {
  DATABASE_URL: 'postgres://test:test@127.0.0.1:5432/test',
  R2_ACCOUNT_ID: 'a'.repeat(32), R2_ACCESS_KEY_ID: 'test', R2_SECRET_ACCESS_KEY: 'test', SESSION_SECRET: 'b'.repeat(32),
  ADMIN_WORKER_TOKEN: 'test-worker-credential', HERMES_REVIEW_TOKEN: 'test-review-credential',
};
const responseDeadline = 20;
const owner = { id: 'test-owner', email: 'owner@example.test', role: 'owner' as const };

function appFor(execute: RemoteCallback, timeout = String(responseDeadline)) {
  return createApp({
    db: drizzle(execute) as unknown as Database,
    config: loadConfig({ ...env, ADMIN_REQUEST_TIMEOUT_MS: timeout }),
    services: { authenticateAdmin: async () => owner },
  });
}

function toolRequest(body: object, token = env.ADMIN_WORKER_TOKEN): RequestInit {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, Cookie: 'session=test-private-cookie' },
    body: JSON.stringify(body),
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

const timeoutBody = { ok: false, error: 'request_timeout', message: '请求处理超时' };

test('admin, CMS and internal agent requests return a no-store 504 while the database is pending', { timeout: 5000 }, async t => {
  const warning = t.mock.method(console, 'warn', () => {});
  const finished = deferred<void>();
  let finishedCount = 0;
  const info = t.mock.method(console, 'info', () => {
    if (++finishedCount === 3) finished.resolve();
  });
  const query = deferred<{ rows: never[] }>();
  const app = appFor(() => query.promise);
  const id = 'sticker_example';
  const jobId = '766f2c20-cd6d-41c3-a042-866cb677e96c';

  try {
    const responses = await Promise.all([
      app.request('/api/v1/admin/bulk-jobs'),
      app.request('/cms-api/agent', toolRequest({ action: 'list', target: 'admin', id, jobId, token: 'test-private-lease' })),
      app.request('/api/v1/internal/agent', toolRequest({ action: 'list', target: 'submission' }, env.HERMES_REVIEW_TOKEN)),
    ]);
    for (const response of responses) {
      assert.equal(response.status, 504);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await response.json(), timeoutBody);
    }
    assert.equal(info.mock.callCount(), 0);
    assert.equal(warning.mock.callCount(), 3);
    const cmsLog = warning.mock.calls.map(call => call.arguments[1]).find(fields => fields.route === '/cms-api/agent');
    assert.ok(cmsLog);
    assert.ok(cmsLog.durationMs >= responseDeadline - 1);
    assert.deepEqual(cmsLog, { method: 'POST', route: '/cms-api/agent', status: 504, durationMs: cmsLog.durationMs, action: 'list', target: 'admin', id, jobId });
    assert.doesNotMatch(JSON.stringify(warning.mock.calls.map(call => call.arguments)), /token|authorization|cookie|test-private-lease|test-worker-credential/i);
  } finally {
    query.resolve({ rows: [] });
  }
  await finished.promise;
  assert.ok(info.mock.calls.every(call => call.arguments[0] === 'API request finished after timeout'));
});

test('fast admin and Hermes requests preserve their success and error responses', async t => {
  const info = t.mock.method(console, 'info', () => {});
  const app = appFor(async () => ({ rows: [] }), '1000');
  const admin = await app.request('/api/v1/admin/me');
  assert.equal(admin.status, 200);
  assert.equal(admin.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await admin.json(), { user: owner });

  const list = await app.request('/cms-api/agent', toolRequest({ action: 'list', target: 'topics', token: 'test-private-lease', content: 'test-private-content' }));
  assert.equal(list.status, 200);
  assert.deepEqual(await list.json(), { jobs: [] });
  const sync = await app.request('/cms-api/submissions/sync', toolRequest({ action: 'sync', target: 'admin' }));
  assert.equal(sync.status, 200);
  assert.deepEqual(await sync.json(), { ok: true, status: 'ok', synced: 0, errors: [] });
  const denied = await app.request('/api/v1/internal/agent', toolRequest({ action: 'list' }));
  assert.equal(denied.status, 401);
  assert.equal(denied.headers.get('www-authenticate'), 'Bearer');
  assert.deepEqual(await denied.json(), { ok: false, error: 'unauthorized' });

  const logs = info.mock.calls.map(call => call.arguments);
  assert.equal(logs.length, 2);
  const [event, fields] = logs[0]!;
  assert.equal(event, 'Hermes tool completed');
  assert.equal(fields.route, '/cms-api/agent');
  assert.equal(fields.status, 200);
  assert.equal(fields.action, 'list');
  assert.equal(fields.target, 'topics');
  assert.ok(Number.isInteger(fields.durationMs) && fields.durationMs >= 0);
  assert.doesNotMatch(JSON.stringify(logs), /token|authorization|cookie|test-private-(lease|content)|test-worker-credential/i);
});

test('ADMIN_REQUEST_TIMEOUT_MS accepts a positive integer below the Hermes deadline and otherwise defaults to 60 seconds', () => {
  assert.equal(loadConfig(env).ADMIN_REQUEST_TIMEOUT_MS, 60_000);
  assert.equal(loadConfig({ ...env, ADMIN_REQUEST_TIMEOUT_MS: '74000' }).ADMIN_REQUEST_TIMEOUT_MS, 74_000);
  for (const value of ['', 'slow', '0', '-1', '1.5', '0x20', '75000', '99999999999999']) {
    assert.equal(loadConfig({ ...env, ADMIN_REQUEST_TIMEOUT_MS: value }).ADMIN_REQUEST_TIMEOUT_MS, 60_000, value);
  }
});

test('public reads still complete after the admin and Hermes deadline', async () => {
  const app = appFor(async () => {
    await delay(responseDeadline * 2);
    return { rows: [] };
  });
  const response = await app.request('/api/v1/works');
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).items, []);
});
