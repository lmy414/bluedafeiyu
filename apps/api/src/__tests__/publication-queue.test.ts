import assert from 'node:assert/strict';
import test from 'node:test';
import { drizzle } from 'drizzle-orm/pg-proxy';
import type { Database } from '../db/client.js';
import { ApiError } from '../errors.js';
import type { HermesContext } from '../routes/hermes/context.js';
import { submissionAgent } from '../routes/hermes/submission.js';
import { attemptSubmissionPublication } from '../services/publication-queue.js';

test('Hermes claim response is preserved across different Response constructors', async () => {
  const original = globalThis.Response;
  const reply = original.json({ ok: true, token: 'test-lease' });
  const db = { transaction: async () => reply } as unknown as Database;
  try {
    globalThis.Response = class extends original {};
    const actual = await submissionAgent({ db } as HermesContext, { id: 'sub_example', action: 'claim' });
    assert.deepEqual(await actual.json(), { ok: true, token: 'test-lease' });
  } finally {
    globalThis.Response = original;
  }
});

test('publication failures persist bounded retries and block permanent errors', async () => {
  const writes: { attempts: number; retryAt: number; lastError: string; blocked: boolean }[] = [];
  const db = drizzle(async (statement, params) => {
    assert.match(statement, /update "submissions".+jsonb_set/);
    const retry = params.find(value => typeof value === 'string' && value.startsWith('{"attempts":'));
    assert.equal(typeof retry, 'string');
    writes.push(JSON.parse(retry as string));
    return { rows: [] };
  }) as unknown as Database;
  const transient = { autoPublishSubmission: async () => { throw new Error('R2 timeout'); } };
  const permanent = { autoPublishSubmission: async () => { throw new ApiError(410, 'staging_image_unavailable', 'staging missing'); } };
  const now = Date.now();
  assert.equal(await attemptSubmissionPublication(db, transient, 'sub_example', { attempts: 1 }), false);
  assert.equal(writes[0]?.attempts, 2);
  assert.equal(writes[0]?.blocked, false);
  assert.equal(writes[0]?.lastError, 'publication_unavailable');
  assert.ok(Number(writes[0]?.retryAt) >= now + 120_000);
  assert.equal(await attemptSubmissionPublication(db, transient, 'sub_example', { retryAt: now + 60_000 }), false);
  assert.equal(writes.length, 1);
  assert.equal(await attemptSubmissionPublication(db, permanent, 'sub_example', {}), false);
  assert.equal(writes[1]?.blocked, true);
  assert.equal(writes[1]?.lastError, 'staging_image_unavailable');
});
