import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { applyPlan, buildPlan, ContentImportError, preflightPlan, parseArgs } from './import.js';
import type { CacheState, ImportStore, PreparedItem, WorkRef } from './import.js';

const apiRequire = createRequire(new URL('../../apps/api/package.json', import.meta.url));
type SharpFactory = (input: { create: { width: number; height: number; channels: 3; background: string } }) => {
  png(): { toBuffer(): Promise<Buffer> };
};
const sharp = apiRequire('sharp') as SharpFactory;
const BATCH = 'test-batch-01';

type FakeRecord = WorkRef & { actorId: string };
function fakeStore() {
  const records = new Map<string, FakeRecord>();
  const bound = new Map<string, string>();
  const published: string[] = [];
  const failKeys = new Set<string>();
  const commitThenFail = new Set<string>();
  const submissionConflicts = new Set<string>();
  let taxonomyError: unknown;
  let bindCalls = 0;
  const store: ImportStore & {
    records: typeof records;
    published: typeof published;
    failKeys: typeof failKeys;
    commitThenFail: typeof commitThenFail;
    submissionConflicts: typeof submissionConflicts;
    bindCalls: () => number;
    setTaxonomyError: (error: unknown) => void;
  } = {
    records,
    published,
    failKeys,
    commitThenFail,
    submissionConflicts,
    bindCalls: () => bindCalls,
    setTaxonomyError(error) {
      taxonomyError = error;
    },
    async checkTaxonomy() {
      if (taxonomyError) throw taxonomyError;
    },
    async batchDigest(batchId) {
      return bound.get(batchId) ?? null;
    },
    async inspect(sha256, actorId) {
      const record = records.get(sha256);
      if (!record && submissionConflicts.has(sha256))
        return {
          state: 'conflict',
          submissionId: 'sub_example',
          code: 'duplicate_submission',
          message: '同图已有投稿记录',
        };
      if (!record) return { state: 'none' };
      const work = { id: record.id, slug: record.slug, status: record.status };
      return record.actorId === actorId
        ? { state: 'imported', work }
        : { state: 'conflict', work, message: '该图已由其他批次或人工收录' };
    },
    async bind(input) {
      bindCalls++;
      const existing = bound.get(input.batchId);
      if (existing && existing !== input.manifestDigest)
        throw new ContentImportError('batch_manifest_mismatch', '批次已绑定其他清单');
      bound.set(input.batchId, input.manifestDigest);
    },
    async publish(item: PreparedItem, actorId) {
      if (failKeys.has(item.key)) throw new Error('simulated r2 failure');
      const work = { id: `sticker_${item.sha256.slice(0, 24)}`, slug: `work-${item.key}`, status: 'published' };
      records.set(item.sha256, { ...work, actorId });
      if (commitThenFail.has(item.key)) throw new Error('simulated timeout after commit');
      published.push(item.key);
      return work;
    },
    async refresh(): Promise<CacheState> {
      return 'skipped';
    },
  };
  return store;
}

let root: string;
const images = new Map<string, string>();
const items = (overrides: Record<string, unknown> = {}) => ({
  key: 'one',
  file: 'images/a.png',
  name: '测试作品',
  description: '用于测试的示例描述。',
  primaryCharacterId: 'deepseek',
  characterIds: ['deepseek'],
  categoryId: 'illustration',
  tags: ['测试'],
  i18n: {
    en: { name: 'Test work', description: 'A test description.' },
    ja: { name: 'テスト作品', description: 'テスト用の説明です。' },
  },
  origin: { type: 'manual', author: '测试作者' },
  submitter: { credit: 'named', name: '测试作者', url: 'https://example.com/author' },
  license: { type: 'author-permission', note: '测试授权' },
  ...overrides,
});
async function manifest(name: string, list: Record<string, unknown>[], defaults?: Record<string, unknown>) {
  const path = join(root, name);
  await writeFile(
    path,
    JSON.stringify({ version: 1, batchId: BATCH, ...(defaults && { defaults }), items: list }, null, 2),
  );
  return path;
}
async function image(name: string, color: string) {
  const path = join(root, 'images', `${name}.png`);
  await writeFile(
    path,
    await sharp({ create: { width: 3, height: 2, channels: 3, background: color } })
      .png()
      .toBuffer(),
  );
  return path;
}

before(async () => {
  root = await mkdtemp(join(tmpdir(), 'dafeiyu-content-'));
  await mkdir(join(root, 'images'), { recursive: true });
  for (const [name, color] of [
    ['a', '#ff0000'],
    ['b', '#00ff00'],
    ['c', '#0000ff'],
    ['d', '#ffff00'],
  ] as const)
    images.set(name, await image(name, color));
});
after(async () => {
  await rm(root, { recursive: true, force: true });
});

test('样例清单可预检、显式写入并幂等重跑', async () => {
  const sample = fileURLToPath(new URL('./sample/manifest.json', import.meta.url));
  const { plan, issues } = await buildPlan({ manifestPath: sample, batchId: 'sample-2026-12' });
  assert.equal(issues.length, 0);
  assert.equal(plan.items.length, 1);
  assert.match(plan.manifestDigest, /^[a-f0-9]{64}$/);
  const store = fakeStore();
  const preflight = await preflightPlan(plan, issues, store);
  assert.equal(preflight.ok, true);
  assert.equal(preflight.counts.ready, 1);
  assert.match(preflight.next!.apply, /--apply --confirm [a-f0-9]{64}/);
  await assert.rejects(
    () => applyPlan(plan, issues, store, '0'.repeat(64)),
    (error: unknown) => error instanceof ContentImportError && error.code === 'confirm_mismatch',
  );
  const first = await applyPlan(plan, issues, store, plan.manifestDigest);
  assert.equal(first.ok, true);
  assert.equal(first.items[0]!.state, 'published');
  assert.equal(store.records.get(plan.items[0]!.sha256)?.actorId, 'content-import:sample-2026-12:sample-001');
  const again = await preflightPlan(plan, issues, store);
  assert.equal(again.items[0]!.state, 'imported');
  const second = await applyPlan(plan, issues, store, plan.manifestDigest);
  assert.equal(second.ok, true);
  assert.equal(second.items[0]!.state, 'skipped');
  assert.equal(store.published.length, 1);
});

test('三语、分类、路径、摘要和重复边界都会被预检拦截', async () => {
  const missing = await manifest('missing-ja.json', [
    items({
      key: 'missing',
      i18n: { en: { name: 'Only English', description: 'Only English description.' }, ja: { name: 'テスト' } },
    }),
  ]);
  const missingPlan = await buildPlan({ manifestPath: missing, batchId: BATCH });
  assert.equal(missingPlan.issues[0]?.code, 'invalid_translations');

  const category = await manifest('bad-category.json', [items({ key: 'category', categoryId: 'banner' })]);
  const categoryPlan = await buildPlan({ manifestPath: category, batchId: BATCH });
  assert.equal(categoryPlan.issues[0]?.code, 'invalid_category');

  const outside = await manifest('outside.json', [items({ key: 'outside', file: '../escape.png' })]);
  const outsidePlan = await buildPlan({ manifestPath: outside, batchId: BATCH });
  assert.equal(outsidePlan.issues[0]?.code, 'image_outside');

  const sha = await manifest('sha.json', [items({ key: 'sha', sha256: '0'.repeat(64) })]);
  const shaPlan = await buildPlan({ manifestPath: sha, batchId: BATCH });
  assert.equal(shaPlan.issues[0]?.code, 'sha256_mismatch');

  const duplicateFile = await manifest('duplicate-file.json', [items({ key: 'one' }), items({ key: 'two' })]);
  await assert.rejects(
    () => buildPlan({ manifestPath: duplicateFile, batchId: BATCH }),
    (error: unknown) => error instanceof ContentImportError && error.code === 'duplicate_file',
  );

  await copyFile(images.get('d')!, join(root, 'images', 'd-copy.png'));
  const duplicateImage = await manifest('duplicate-image.json', [
    items({ key: 'copy-a', file: 'images/d.png' }),
    items({ key: 'copy-b', file: 'images/d-copy.png' }),
  ]);
  await assert.rejects(
    () => buildPlan({ manifestPath: duplicateImage, batchId: BATCH }),
    (error: unknown) => error instanceof ContentImportError && error.code === 'duplicate_image',
  );

  const tooMany = await manifest(
    'too-many.json',
    Array.from({ length: 31 }, (_, index) => items({ key: `item-${index}` })),
  );
  await assert.rejects(
    () => buildPlan({ manifestPath: tooMany, batchId: BATCH }),
    (error: unknown) => error instanceof ContentImportError && error.code === 'batch_too_large',
  );

  try {
    await symlink(images.get('a')!, join(root, 'linked.png'), 'file');
    const linked = await manifest('linked.json', [items({ key: 'linked', file: 'linked.png' })]);
    const linkedPlan = await buildPlan({ manifestPath: linked, batchId: BATCH });
    assert.equal(linkedPlan.issues[0]?.code, 'image_symlink');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
  }
});

test('角色或分类停用会在写入前停止', async () => {
  const path = await manifest('inactive.json', [items({ key: 'inactive' })]);
  const { plan, issues } = await buildPlan({ manifestPath: path, batchId: BATCH });
  const store = fakeStore();
  store.setTaxonomyError(new ContentImportError('invalid_taxonomy', '角色或分类无效', 422));
  const preflight = await preflightPlan(plan, issues, store);
  assert.equal(preflight.ok, false);
  assert.equal(preflight.items[0]!.state, 'invalid');
  const applied = await applyPlan(plan, issues, store, plan.manifestDigest);
  assert.equal(applied.ok, false);
  assert.equal(applied.counts.invalid, 1);
  assert.equal(store.bindCalls(), 0);
  assert.equal(store.published.length, 0);
});

test('失败停止并可用同一摘要续跑', async () => {
  const path = await manifest('resume.json', [
    items({ key: 'one', file: 'images/a.png' }),
    items({ key: 'two', file: 'images/b.png' }),
    items({ key: 'three', file: 'images/c.png' }),
  ]);
  const { plan, issues } = await buildPlan({ manifestPath: path, batchId: BATCH });
  const store = fakeStore();
  store.failKeys.add('two');
  const failed = await applyPlan(plan, issues, store, plan.manifestDigest);
  assert.equal(failed.ok, false);
  assert.deepEqual(
    failed.items.map((item) => item.state),
    ['published', 'failed', 'pending'],
  );
  assert.equal(failed.stoppedAt, 'two');
  assert.match(failed.resume!.command, /--apply --confirm [a-f0-9]{64}/);

  store.failKeys.clear();
  const resumed = await applyPlan(plan, issues, store, plan.manifestDigest);
  assert.equal(resumed.ok, true);
  assert.deepEqual(
    resumed.items.map((item) => item.state),
    ['skipped', 'published', 'published'],
  );
  assert.equal(store.published.length, 3);
  assert.deepEqual([...store.records.values()].map((record) => record.actorId).sort(), [
    'content-import:test-batch-01:one',
    'content-import:test-batch-01:three',
    'content-import:test-batch-01:two',
  ]);
});

test('提交后失败按审计摘要恢复，不重复发布', async () => {
  const path = await manifest('recover.json', [
    items({ key: 'one', file: 'images/a.png' }),
    items({ key: 'two', file: 'images/b.png' }),
  ]);
  const { plan, issues } = await buildPlan({ manifestPath: path, batchId: BATCH });
  const store = fakeStore();
  store.commitThenFail.add('one');
  const report = await applyPlan(plan, issues, store, plan.manifestDigest);
  assert.equal(report.ok, true);
  assert.deepEqual(
    report.items.map((item) => item.state),
    ['recovered', 'published'],
  );
  assert.equal(store.published.length, 1);
});

test('其他批次的同图记录会冲突且不会被认领', async () => {
  const path = await manifest('conflict.json', [items({ key: 'one' })]);
  const { plan, issues } = await buildPlan({ manifestPath: path, batchId: BATCH });
  const sha = plan.items[0]!.sha256;
  const store = fakeStore();
  store.records.set(sha, {
    id: 'sticker_other',
    slug: 'other',
    status: 'published',
    actorId: 'content-import:other-batch:one',
  });
  const preflight = await preflightPlan(plan, issues, store);
  assert.equal(preflight.ok, false);
  assert.equal(preflight.items[0]!.state, 'conflict');
  assert.equal(preflight.items[0]!.workId, 'sticker_other');
  const applied = await applyPlan(plan, issues, store, plan.manifestDigest);
  assert.equal(applied.ok, false);
  assert.equal(applied.items[0]!.state, 'conflict');
  assert.equal(store.bindCalls(), 0);
  assert.equal(store.published.length, 0);
});

test('未关联投稿的同图记录也会在预检中停止', async () => {
  const path = await manifest('submission.json', [items({ key: 'one' })]);
  const { plan, issues } = await buildPlan({ manifestPath: path, batchId: BATCH });
  const store = fakeStore();
  store.submissionConflicts.add(plan.items[0]!.sha256);
  const preflight = await preflightPlan(plan, issues, store);
  assert.equal(preflight.ok, false);
  assert.equal(preflight.items[0]!.code, 'duplicate_submission');
  assert.equal(preflight.items[0]!.workId, undefined);
  assert.equal(preflight.items[0]!.submissionId, 'sub_example');
});

test('参数必须显式给出批次、摘要和写入开关', () => {
  const preview = parseArgs(['--manifest', 'm.json', '--batch', 'b-1']);
  assert.equal(preview.help, false);
  assert.equal(preview.apply, false);
  assert.throws(() => parseArgs(['--manifest', 'm.json', '--batch', 'b-1', '--apply']), /--confirm/);
  assert.throws(() => parseArgs(['--manifest', 'm.json', '--batch', 'b-1', '--confirm', 'x']), /--apply/);
  const apply = parseArgs(['--manifest', 'm.json', '--batch', 'b-1', '--apply', '--confirm', 'x']);
  assert.equal(apply.help, false);
  assert.equal(apply.apply, true);
});
