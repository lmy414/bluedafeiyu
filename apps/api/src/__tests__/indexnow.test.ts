import assert from 'node:assert/strict';
import test from 'node:test';
import { loadConfig } from '../config.js';
import { createIndexNow } from '../services/indexnow.js';

const origin = 'https://xn--pssy23gqgbz2d718b.com';
const key = 'abcd-1234';
const config = { SITE_PUBLIC_URL: origin, INDEXNOW_KEY: key };

test('IndexNow submits unique normalized URLs for the configured origin', async () => {
  const request: typeof fetch = async (input, init) => {
    assert.equal(input, 'https://api.indexnow.org/indexnow');
    assert.equal(init?.method, 'POST');
    assert.ok(init.signal instanceof AbortSignal);
    assert.deepEqual(JSON.parse(String(init.body)), {
      host: new URL(origin).hostname, key, keyLocation: `${origin}/${key}.txt`,
      urlList: [`${origin}/`, `${origin}/works/%E9%B1%BC.html`, `${origin}/ja/characters/test?sort=latest`],
    });
    return new Response(null, { status: 202 });
  };
  const client = createIndexNow(config, request);
  assert.deepEqual(await client.submitPaths(new Set([
    '/', '/works/鱼.html#image', `${origin}/works/%E9%B1%BC.html`, 'ja/characters/test?sort=latest',
    'https://other.example/', 'http://xn--pssy23gqgbz2d718b.com/', '//other.example/', 'http://[',
    'https://user@xn--pssy23gqgbz2d718b.com/', '', '#fragment',
  ])), [{ count: 3, status: 202 }]);
  assert.equal(client.status().state, 'configured');
});

test('IndexNow splits submissions at 10,000 URLs and attempts remaining batches after rejection', async t => {
  const warn = t.mock.method(console, 'warn', () => {});
  const seen: string[][] = [];
  const request: typeof fetch = async (_, init) => {
    seen.push(JSON.parse(String(init?.body)).urlList);
    return new Response(null, { status: seen.length === 1 ? 429 : 200 });
  };
  const client = createIndexNow(config, request);
  const paths = Array.from({ length: 10_001 }, (_, i) => `/works/item-${i}.html`);
  assert.deepEqual(await client.submitPaths([...paths, paths[0]!]), [{ count: 10_000, status: 429 }, { count: 1, status: 200 }]);
  assert.equal(seen[0]?.length, 10_000);
  assert.deepEqual(seen[1], [`${origin}/works/item-10000.html`]);
  assert.equal(client.status().lastFailure?.status, 429);
  assert.deepEqual(await client.submitPaths(['/']), [{ count: 1, status: 200 }]);
  assert.equal(client.status().state, 'configured');
  assert.equal(warn.mock.callCount(), 1);
});

test('IndexNow skips unconfigured or empty submissions and contains network failures', async t => {
  const warn = t.mock.method(console, 'warn', () => {});
  const request = t.mock.fn<typeof fetch>(async () => { throw new Error('failed'); });
  const disabled = createIndexNow({ ...config, INDEXNOW_KEY: undefined }, request);
  assert.deepEqual(await disabled.submitPaths(['/']), []);
  assert.equal(disabled.status().state, 'unavailable');
  const enabled = createIndexNow(config, request);
  assert.deepEqual(await enabled.submitPaths([]), []);
  assert.equal(request.mock.callCount(), 0);
  assert.deepEqual(await enabled.submitPaths(['/']), [{ count: 1, status: null }]);
  assert.equal(enabled.status().state, 'failed');
  assert.equal(warn.mock.callCount(), 1);
});

test('API configuration accepts a blank or valid IndexNow key and rejects an invalid key', () => {
  const env = { DATABASE_URL: 'postgres://localhost/db', R2_ACCOUNT_ID: '0'.repeat(32), R2_ACCESS_KEY_ID: 'test', R2_SECRET_ACCESS_KEY: 'test', SESSION_SECRET: '0'.repeat(32) };
  assert.equal(loadConfig({ ...env, INDEXNOW_KEY: '' }).INDEXNOW_KEY, undefined);
  assert.equal(loadConfig({ ...env, INDEXNOW_KEY: key }).INDEXNOW_KEY, key);
  assert.throws(() => loadConfig({ ...env, INDEXNOW_KEY: 'invalid_key' }), /Invalid environment variables: INDEXNOW_KEY/);
});
