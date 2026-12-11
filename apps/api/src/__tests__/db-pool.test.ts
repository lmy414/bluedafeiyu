import assert from 'node:assert/strict';
import test from 'node:test';
import { poolOptions } from '../config.js';
import { createDb } from '../db/client.js';

test('database pool keeps ten connections and recycles idle and aging connections by default', () => {
  assert.deepEqual(poolOptions({}), { max: 10, connect_timeout: 10, idle_timeout: 60, max_lifetime: 1800 });
});

test('database pool settings accept integer environment overrides in seconds', () => {
  assert.deepEqual(poolOptions({ DB_POOL_MAX: ' 8 ', DB_IDLE_TIMEOUT_S: '45', DB_MAX_LIFETIME_S: '2700' }), {
    max: 8, connect_timeout: 10, idle_timeout: 45, max_lifetime: 2700,
  });
});

test('invalid database pool settings fall back independently', () => {
  for (const invalid of ['', ' ', '0', '-1', '2.5', '1e2', '0x10', 'off', '9007199254740993']) {
    assert.deepEqual(poolOptions({ DB_POOL_MAX: invalid, DB_IDLE_TIMEOUT_S: invalid, DB_MAX_LIFETIME_S: invalid }), poolOptions({}), invalid);
  }
  assert.deepEqual(poolOptions({ DB_POOL_MAX: '101', DB_IDLE_TIMEOUT_S: '20', DB_MAX_LIFETIME_S: '2147484' }), {
    max: 10, connect_timeout: 10, idle_timeout: 20, max_lifetime: 1800,
  });
});

test('createDb applies pool options to the postgres client without connecting', async t => {
  const { db, close } = createDb('postgres://test@127.0.0.1/test');
  t.after(close);
  const { max, connect_timeout, idle_timeout, max_lifetime } = db.$client.options;
  assert.deepEqual({ max, connect_timeout, idle_timeout, max_lifetime }, poolOptions(process.env));
});
