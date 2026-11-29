import assert from 'node:assert/strict';
import test from 'node:test';
import { adminUsers, bulkJobs, topics } from '../db/schema.js';
import { adminAgent } from '../routes/hermes/admin.js';
import type { HermesContext } from '../routes/hermes/context.js';
import { topicRevision } from '../routes/hermes/protocol.js';

test('an owner translation edit advances a stale batch without overwriting the topic', async () => {
  const jobId = 'c284ef9b-2452-4f22-a492-d4c632d0b88b';
  const original = { id: 'topic-example', name: '原文', summary: '简介', i18n: { en: { name: 'Title', summary: 'Summary' } } };
  const edited = { ...original, i18n: { en: { summary: 'Summary', name: 'Owner edit' } } };
  const version = await topicRevision(original);
  assert.equal(await topicRevision({ ...original, i18n: { en: { summary: 'Summary', name: 'Title' } } }), version);
  const row = {
    id: jobId, kind: 'translate-topic', status: 'queued',
    payload: { requestedBy: 'owner', ids: [original.id, 'next-topic'], options: { versions: { [original.id]: version } } },
    progress: { cursor: 0, total: 2 }, result: {},
  };
  const updates: Partial<typeof bulkJobs.$inferInsert>[] = [];
  const tx = {
    select: () => ({ from: (table: unknown) => ({ where: () => table === adminUsers ? [{ role: 'owner' }] : ({
      for: () => table === bulkJobs ? [row] : table === topics ? [edited] : assert.fail('Unexpected row lock'),
    }) }) }),
    update: (table: unknown) => ({ set: (patch: Partial<typeof bulkJobs.$inferInsert>) => ({ where: () => {
      assert.equal(table, bulkJobs);
      updates.push(patch);
    } }) }),
  };
  const ctx = { db: { transaction: async (run: (connection: typeof tx) => Promise<Response>) => run(tx) } } as unknown as HermesContext;
  const response = await adminAgent(ctx, { action: 'claim', target: 'topics', jobId, id: original.id });
  assert.equal(response.status, 409);
  assert.equal(updates.length, 1);
  assert.equal(updates[0]?.status, 'running');
  assert.equal(updates[0]?.progress?.cursor, 1);
  assert.deepEqual(updates[0]?.result?.results, [{ id: original.id, status: 'failed', message: '内容已修改或不存在，请检查后重新提交' }]);
});
