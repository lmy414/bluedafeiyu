import assert from 'node:assert/strict';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { createApp } from '../app.js';
import { loadConfig } from '../config.js';
import { createDb } from '../db/client.js';

const env = {
  DATABASE_URL: 'postgres://test@127.0.0.1/test', R2_ACCOUNT_ID: 'a'.repeat(32),
  R2_ACCESS_KEY_ID: 'test', R2_SECRET_ACCESS_KEY: 'test', SESSION_SECRET: 'b'.repeat(32),
};
const searchPath = '/api/v1/works?q=' + encodeURIComponent('中文');

type Scope = 'pool' | 'transaction';
type Execute = (scope: Scope, statement: string, params: unknown[]) => unknown[][];
function fakeClient(scope: Scope, execute: Execute) {
  return { unsafe(statement: string, params: unknown[]) {
    const result = Promise.resolve().then(() => execute(scope, statement, params));
    return Object.assign(result, { values: () => result });
  } };
}

function searchApp(t: TestContext, execute: Execute, timeout?: string) {
  const config = loadConfig({ ...env, DB_SEARCH_STATEMENT_TIMEOUT_MS: timeout });
  const { db, close } = createDb(config.DATABASE_URL);
  t.after(close);
  Object.assign(db.$client, fakeClient('pool', execute), {
    begin: (action: (tx: ReturnType<typeof fakeClient>) => Promise<unknown>) => action(fakeClient('transaction', execute)),
  });
  return createApp({ db, config });
}

test('keyword search sets a local timeout before its page and count queries', async t => {
  const calls: string[] = [];
  const app = searchApp(t, (scope, statement, params) => {
    if (statement === "select set_config('statement_timeout', $1, true)") {
      assert.deepEqual(params, ['5000']);
      calls.push(`${scope}:timeout`);
      return [];
    }
    assert.match(statement, /from "works"/);
    assert(params.includes('%中文%'));
    if (statement.startsWith('select count(')) {
      calls.push(`${scope}:count`);
      return [[0]];
    }
    assert.match(statement, / limit /);
    calls.push(`${scope}:page`);
    return [];
  });
  const response = await app.request(searchPath);
  assert.equal(response.status, 200);
  assert.deepEqual(calls, ['transaction:timeout', 'transaction:page', 'transaction:count']);
  const { items, total, nextCursor } = await response.json();
  assert.deepEqual({ items, total, nextCursor }, { items: [], total: 0, nextCursor: null });
});

test('ordinary listings and keyword searches with timeout disabled use the pool directly', async t => {
  for (const [path, timeout] of [['/api/v1/works', undefined], ['/api/v1/works?q=%20', undefined], [searchPath, '0']] as const) {
    let queryCount = 0;
    const app = searchApp(t, (scope, statement) => {
      assert.equal(scope, 'pool');
      assert.match(statement, /from "works"/);
      queryCount++;
      return statement.startsWith('select count(') ? [[0]] : [];
    }, timeout);
    assert.equal((await app.request(path)).status, 200);
    assert.equal(queryCount, 2);
  }
});

test('a canceled search returns 503 without running the count query', async t => {
  const calls: string[] = [];
  const app = searchApp(t, (scope, statement, params) => {
    assert.equal(scope, 'transaction');
    if (statement === "select set_config('statement_timeout', $1, true)") {
      assert.deepEqual(params, ['8000']);
      calls.push('timeout');
      return [];
    }
    assert.match(statement, / limit /);
    calls.push('page');
    throw Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' });
  }, '8000');
  const response = await app.request(searchPath);
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal((await response.json()).error, 'search_query_canceled');
  assert.deepEqual(calls, ['timeout', 'page']);
});

test('invalid search timeout settings fall back to the enabled default', () => {
  for (const invalid of ['', ' ', '-1', '2.5', 'disable', '2147483648']) {
    assert.equal(loadConfig({ ...env, DB_SEARCH_STATEMENT_TIMEOUT_MS: invalid }).DB_SEARCH_STATEMENT_TIMEOUT_MS, 5000, invalid);
  }
});
