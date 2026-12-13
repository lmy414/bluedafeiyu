import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { applyPlan, buildPlan, createStore, preflightPlan } from '../../../../scripts/content/import.js';
import { auditEvents, characters, notifyOutbox, works } from '../../src/db/schema.js';
import { createHarness, createTestContext } from './harness.js';

test('批次预检不写库，实际发布后使用审计续跑并保留来源、署名和授权', async (t) => {
  const { db, config, close } = await createHarness();
  t.after(close);
  await db.insert(characters).values({ id: 'deepseek', name: '示例角色' });
  const context = createTestContext(db, config);
  const { plan, issues } = await buildPlan({
    manifestPath: fileURLToPath(new URL('../../../../scripts/content/sample/manifest.json', import.meta.url)),
    batchId: 'sample-2026-12',
  });
  assert.deepEqual(issues, []);
  const readOnly = await createStore(db, undefined, false);
  const preview = await preflightPlan(plan, issues, readOnly);
  assert.equal(preview.ok, true);
  assert.deepEqual(await db.select().from(works), []);
  assert.deepEqual(await db.select().from(auditEvents), []);

  const store = await createStore(db, config, false, context.deps.r2);
  const result = await applyPlan(plan, issues, store, preview.manifestDigest);
  assert.equal(result.items[0]?.state, 'published', JSON.stringify(result));
  const resumed = await applyPlan(plan, issues, store, preview.manifestDigest);
  assert.equal(resumed.items[0]?.state, 'skipped');
  const rows = await db.select().from(works);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.id, result.items[0]?.workId);
  assert.equal(rows[0]?.origin.author, '示例作者');
  assert.equal(rows[0]?.submitter.name, '示例作者');
  assert.equal(rows[0]?.license.type, 'author-permission');
  assert.equal(context.r2.puts.length, 3);
  assert.equal(await readOnly.batchDigest(plan.batchId), preview.manifestDigest);
  assert.equal((await db.select().from(auditEvents)).length, 2);
  assert.deepEqual(await db.select().from(notifyOutbox), []);
  await assert.rejects(store.bind({ batchId: plan.batchId, manifestDigest: 'a'.repeat(64), itemCount: 1 }), /已绑定/);
});
