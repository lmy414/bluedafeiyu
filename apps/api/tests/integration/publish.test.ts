import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { and, eq, sql } from 'drizzle-orm';
import { buildR2Keys } from '@dafeiyu/shared';
import { ApiError } from '../../src/errors.js';
import {
  auditEvents,
  notifyOutbox,
  submissions,
  topicWorks,
  topics,
  workCharacters,
  works,
} from '../../src/db/schema.js';
import type { WorkRow } from '../../src/db/schema.js';
import { refreshWorkRevision, workRelations } from '../../src/services/publish.js';
import { openWorkWithRevision } from '../../src/services/work-data.js';
import {
  assertOnlyIsolatedExternalCalls,
  assertSafeTestDatabaseUrl,
  completeFields,
  createHarness,
  createTestContext,
  sampleImage,
  sha256,
  uniqueViolation,
  waitForCloudflare,
} from './harness.js';
import type { TestContext, TestHarness } from './harness.js';

let harness: TestHarness;

before(async () => {
  harness = await createHarness();
});

after(async () => {
  if (harness) await harness.close();
});

async function rows<T>(statement: string): Promise<T[]> {
  return (await harness.db.execute(sql.raw(statement))) as unknown as T[];
}

async function countRows(table: 'works' | 'submissions' | 'audit_events' | 'notify_outbox'): Promise<number> {
  const [row] = await rows<{ count: number }>(`select count(*)::int as count from "${harness.schema}"."${table}"`);
  return row?.count ?? 0;
}

function cloudflareCalls(context: TestContext): number {
  return context.external.filter((call) => call.url.startsWith('https://api.cloudflare.com/')).length;
}

function checkSitemapPurge(context: TestContext, before: number) {
  const host = new URL(context.config.SITE_PUBLIC_URL).host;
  const batches = context.external
    .filter((call) => call.url.startsWith('https://api.cloudflare.com/'))
    .slice(before)
    .flatMap((call) => (call.body as { prefixes?: string[] }).prefixes ?? []);
  for (const path of ['/open-api/v1/', '/sitemap.xml', '/sitemap-zh.xml']) {
    assert.equal(batches.filter((target) => target === host + path).length, 1, path);
  }
  assert.ok(!batches.some((target) => target === host || target === `${host}/`));
}

function mediaKeys(row: WorkRow): string[] {
  return [row.r2OriginalKey, row.r2ThumbKey, row.r2DisplayKey];
}

async function expectedRevision(row: WorkRow): Promise<string> {
  const relation = await workRelations(harness.db, row);
  const projected = await openWorkWithRevision(
    row,
    relation.roles,
    harness.config.SITE_PUBLIC_URL,
    harness.config.R2_PUBLIC_BASE_URL,
    relation.topicIds,
    relation.creatorIds,
  );
  return projected.revision;
}

async function isPubliclyVisible(id: string): Promise<boolean> {
  const [row] = await harness.db
    .select({ id: works.id })
    .from(works)
    .where(and(eq(works.id, id), eq(works.status, 'published')));
  return Boolean(row);
}

test('数据库守卫拒绝缺失、远程和非 dafeiyu_test 连接', () => {
  assert.throws(() => assertSafeTestDatabaseUrl(undefined), /TEST_DATABASE_URL/);
  assert.throws(
    () => assertSafeTestDatabaseUrl('postgres://user:password@db.example.com:5432/dafeiyu_test'),
    /127\.0\.0\.1/,
  );
  assert.throws(() => assertSafeTestDatabaseUrl('postgres://user:password@127.0.0.1:5432/dafeiyu_v2'), /dafeiyu_test/);
  assert.throws(() => assertSafeTestDatabaseUrl('postgres://user:password@localhost:5432/postgres'), /dafeiyu_test/);
  assert.throws(() => assertSafeTestDatabaseUrl('postgres://localhost/dafeiyu_test?host=db.example.com'), /参数/);
  assert.equal(
    assertSafeTestDatabaseUrl('postgres://user:password@localhost:5432/dafeiyu_test'),
    'postgres://user:password@localhost:5432/dafeiyu_test',
  );
});

test('真实迁移在临时 schema 中应用并启用 pg_trgm', async () => {
  const [current] = await rows<{ schema: string | null }>('select current_schema() as schema');
  assert.equal(current?.schema, harness.schema);

  const [version] = await rows<{ version: number }>(`select current_setting('server_version_num')::int as version`);
  assert.ok((version?.version ?? 0) >= 160000);

  const [extension] = await rows<{ extname: string }>(`select extname from pg_extension where extname = 'pg_trgm'`);
  assert.equal(extension?.extname, 'pg_trgm');
  const [similarity] = await rows<{ score: number }>(`select similarity('dafeiyu', 'dafeiyu')::float8 as score`);
  assert.equal(similarity?.score, 1);

  const applied = await rows<{ tag: string }>(
    `select tag from "${harness.schema}"._integration_migrations order by tag`,
  );
  assert.ok(harness.migrationTags.length > 0);
  assert.deepEqual(
    applied.map((row) => row.tag),
    harness.migrationTags,
  );

  for (const table of [
    'works',
    'submissions',
    'topics',
    'topic_works',
    'work_characters',
    'audit_events',
    'notify_outbox',
  ]) {
    const [row] = await rows<{ table: string | null }>(
      `select to_regclass('"${harness.schema}"."${table}"')::text as table`,
    );
    assert.ok(row?.table, `missing table ${table}`);
  }

  const [digest] = await rows<{ is_nullable: string }>(`select is_nullable from information_schema.columns
    where table_schema = '${harness.schema}' and table_name = 'submissions' and column_name = 'sha256'`);
  assert.equal(digest?.is_nullable, 'YES');
  const [evidence] = await rows<{ column_name: string }>(`select column_name from information_schema.columns
    where table_schema = '${harness.schema}' and table_name = 'videos' and column_name = 'evidence_attempts'`);
  assert.equal(evidence?.column_name, 'evidence_attempts');

  const indexes = await rows<{ indexname: string }>(`select indexname from pg_indexes
    where schemaname = '${harness.schema}' and indexname in ('works_search_trgm_idx', 'characters_search_trgm_idx')`);
  assert.deepEqual(indexes.map((row) => row.indexname).sort(), ['characters_search_trgm_idx', 'works_search_trgm_idx']);
});

test('并发发布同一张图只有一次成功', async () => {
  const context = createTestContext(harness.db, harness.config);
  const bytes = await sampleImage('concurrent');
  const digest = sha256(bytes);
  const fields = completeFields('Concurrent Same Image', ['it-alpha', 'it-beta']);

  const attempts = await Promise.allSettled([
    context.publisher.publishWorkDirect({ bytes, fields, deferCachePurge: true }),
    context.publisher.publishWorkDirect({ bytes, fields, deferCachePurge: true }),
  ]);
  const success = attempts.find(
    (attempt): attempt is PromiseFulfilledResult<WorkRow> => attempt.status === 'fulfilled',
  );
  const failure = attempts.find((attempt): attempt is PromiseRejectedResult => attempt.status === 'rejected');
  assert.ok(success, 'expected exactly one successful publication');
  assert.ok(failure, 'expected exactly one rejected publication');
  assert.ok(failure.reason instanceof ApiError);
  assert.equal(failure.reason.status, 409);
  assert.equal(failure.reason.code, 'duplicate_work');

  const [work] = await harness.db.select().from(works).where(eq(works.sha256, digest));
  assert.ok(work);
  assert.equal(work.id, `sticker_${digest.slice(0, 24)}`);
  assert.equal(work.status, 'published');
  assert.equal(success.value.id, work.id);

  const roles = await harness.db
    .select({ id: workCharacters.characterId })
    .from(workCharacters)
    .where(eq(workCharacters.workId, work.id));
  assert.deepEqual(roles.map((row) => row.id).sort(), ['it-alpha', 'it-beta']);
  for (const key of mediaKeys(work)) assert.ok(context.r2.has(harness.config.R2_MEDIA_BUCKET, key), key);
  assert.equal(context.r2.keys(harness.config.R2_MEDIA_BUCKET).filter((key) => key.includes(digest)).length, 3);
  assertOnlyIsolatedExternalCalls(context);
});

test('R2 部分上传失败时回滚数据库并补偿已上传媒体', async () => {
  const context = createTestContext(harness.db, harness.config);
  context.r2.failPut = (bucket, key) => bucket === harness.config.R2_MEDIA_BUCKET && key.startsWith('display/');
  const bytes = await sampleImage('r2-rollback');
  const digest = sha256(bytes);
  const submissionId = `sub_it_${digest.slice(0, 12)}`;
  const stagingKey = buildR2Keys(digest, 'png', submissionId).stagingKey;
  const fields = completeFields('R2 Rollback Sample', ['it-alpha']);
  await context.r2.putObject(harness.config.R2_STAGING_BUCKET, stagingKey, bytes, 'image/png');
  await harness.db.insert(submissions).values({
    id: submissionId,
    source: 'web',
    sha256: digest,
    r2StagingKey: stagingKey,
    fields,
    state: 'auto_passed',
  });
  const before = {
    works: await countRows('works'),
    audits: await countRows('audit_events'),
    notices: await countRows('notify_outbox'),
  };

  await assert.rejects(context.publisher.autoPublishSubmission(submissionId), /simulated R2 upload failure/);

  assert.equal(await countRows('works'), before.works);
  assert.equal(await countRows('audit_events'), before.audits);
  assert.equal(await countRows('notify_outbox'), before.notices);
  const [current] = await harness.db.select().from(submissions).where(eq(submissions.id, submissionId));
  assert.equal(current?.state, 'auto_passed');
  assert.equal(current?.workId, null);
  assert.ok(context.r2.has(harness.config.R2_STAGING_BUCKET, stagingKey), 'failed publication keeps the staging image');
  assert.equal(context.r2.keys(harness.config.R2_MEDIA_BUCKET).filter((key) => key.includes(digest)).length, 0);
  assert.equal(
    context.r2.puts.filter((put) => put.bucket === harness.config.R2_MEDIA_BUCKET && put.key.includes(digest)).length,
    3,
  );
  assertOnlyIsolatedExternalCalls(context);
});

test('同图已有投稿时拒绝直接发布，重复投稿触发数据库唯一约束', async () => {
  const context = createTestContext(harness.db, harness.config);
  const bytes = await sampleImage('duplicate-submission');
  const digest = sha256(bytes);
  const submissionId = `sub_it_${digest.slice(0, 12)}`;
  const stagingKey = buildR2Keys(digest, 'png', submissionId).stagingKey;
  const fields = completeFields('Queued Submission Sample', ['it-alpha']);
  await context.r2.putObject(harness.config.R2_STAGING_BUCKET, stagingKey, bytes, 'image/png');
  await harness.db.insert(submissions).values({
    id: submissionId,
    source: 'web',
    sha256: digest,
    r2StagingKey: stagingKey,
    fields,
    state: 'auto_passed',
  });

  await assert.rejects(
    context.publisher.publishWorkDirect({ bytes, fields, deferCachePurge: true }),
    (error: unknown) => error instanceof ApiError && error.status === 409 && error.code === 'duplicate_submission',
  );
  assert.equal((await harness.db.select().from(works).where(eq(works.sha256, digest))).length, 0);
  assert.ok(
    context.r2.has(harness.config.R2_STAGING_BUCKET, stagingKey),
    'direct publish must not consume the queued staging image',
  );

  await assert.rejects(
    harness.db.insert(submissions).values({
      id: 'sub_conflict',
      source: 'web',
      sha256: digest,
      r2StagingKey: 'submissions/conflict/original.png',
      fields,
      state: 'auto_passed',
    }),
    uniqueViolation,
  );
  assertOnlyIsolatedExternalCalls(context);
});

test('通过投稿发布后保留多角色、专题关联和可验证修订', async () => {
  const context = createTestContext(harness.db, harness.config);
  const bytes = await sampleImage('submission-publish');
  const digest = sha256(bytes);
  const submissionId = `sub_it_${digest.slice(0, 12)}`;
  const stagingKey = buildR2Keys(digest, 'png', submissionId).stagingKey;
  const fields = completeFields('Multi Role Sample', ['it-alpha', 'it-beta', 'it-gamma']);
  await context.r2.putObject(harness.config.R2_STAGING_BUCKET, stagingKey, bytes, 'image/png');
  await harness.db.insert(submissions).values({
    id: submissionId,
    source: 'web',
    sha256: digest,
    r2StagingKey: stagingKey,
    fields,
    state: 'auto_passed',
  });

  const cloudflareBefore = cloudflareCalls(context);
  const work = await context.publisher.autoPublishSubmission(submissionId);
  await waitForCloudflare(context, cloudflareBefore + 1);
  checkSitemapPurge(context, cloudflareBefore);

  assert.equal(work.status, 'published');
  assert.equal(work.sha256, digest);
  assert.equal(work.submissionId, submissionId);
  assert.equal(work.revision, await expectedRevision(work));
  assert.equal(await isPubliclyVisible(work.id), true);
  assert.equal(context.r2.has(harness.config.R2_STAGING_BUCKET, stagingKey), false);
  for (const key of mediaKeys(work)) assert.ok(context.r2.has(harness.config.R2_MEDIA_BUCKET, key), key);

  const [publishedSubmission] = await harness.db.select().from(submissions).where(eq(submissions.id, submissionId));
  assert.equal(publishedSubmission?.state, 'published');
  assert.equal(publishedSubmission?.workId, work.id);
  assert.equal(publishedSubmission?.stateHistory.at(-1)?.to, 'published');

  const firstRelation = await workRelations(harness.db, work);
  assert.deepEqual(firstRelation.roles.slice().sort(), ['it-alpha', 'it-beta', 'it-gamma']);

  const topicId = `it-topic-${digest.slice(0, 8)}`;
  await harness.db.insert(topics).values({
    id: topicId,
    name: 'Integration Serial',
    summary: 'Serial used by the database integration test.',
    isSerial: true,
    status: 'active',
    author: {
      name: 'Integration Creator',
      channels: [{ platform: 'bilibili', url: 'https://space.bilibili.com/123456' }],
    },
  });
  await harness.db.insert(topicWorks).values({ topicId, workId: work.id, position: 0, pageNumber: 1 });

  const withTopic = await refreshWorkRevision(harness.db, harness.config, work);
  const relation = await workRelations(harness.db, withTopic);
  assert.deepEqual(relation.topicIds, [topicId]);
  assert.deepEqual(relation.creatorIds, ['bilibili-123456']);
  assert.notEqual(withTopic.revision, work.revision, 'topic relation must change the public revision');

  const projected = await openWorkWithRevision(
    withTopic,
    relation.roles,
    harness.config.SITE_PUBLIC_URL,
    harness.config.R2_PUBLIC_BASE_URL,
    relation.topicIds,
    relation.creatorIds,
  );
  assert.equal(withTopic.revision, projected.revision);
  assert.match(withTopic.revision, /^[a-f0-9]{64}$/);
  assert.deepEqual(projected.characterIds.slice().sort(), ['it-alpha', 'it-beta', 'it-gamma']);
  assert.deepEqual(projected.topicIds, [topicId]);
  assert.deepEqual(projected.creatorIds, ['bilibili-123456']);
  assert.equal(projected.image.originalUrl, context.r2.publicUrl(work.r2OriginalKey));

  const notices = await harness.db.select().from(notifyOutbox).where(eq(notifyOutbox.eventType, 'work.published'));
  assert.ok(notices.some((notice) => String(notice.payload.text).includes(work.name)));
  const audits = await harness.db
    .select({ action: auditEvents.action })
    .from(auditEvents)
    .where(and(eq(auditEvents.entityId, work.id), eq(auditEvents.action, 'publish')));
  assert.equal(audits.length, 1);
  assertOnlyIsolatedExternalCalls(context);
});

test('隐藏、下架、恢复与永久删除维护媒体、修订和墓碑', async () => {
  const context = createTestContext(harness.db, harness.config);
  const bytes = await sampleImage('visibility-lifecycle');
  const digest = sha256(bytes);
  const cloudflareBefore = cloudflareCalls(context);
  const work = await context.publisher.publishWorkDirect({
    bytes,
    fields: completeFields('Visibility Lifecycle Sample', ['it-alpha', 'it-beta']),
  });
  await waitForCloudflare(context, cloudflareBefore + 1);

  const keys = mediaKeys(work);
  const initialRevision = work.revision;
  assert.equal(work.status, 'published');
  assert.equal(initialRevision, await expectedRevision(work));
  for (const key of keys) assert.ok(context.r2.has(harness.config.R2_MEDIA_BUCKET, key), key);

  const beforeHide = cloudflareCalls(context);
  const hidden = await context.publisher.hideWork(work.id);
  checkSitemapPurge(context, beforeHide);
  assert.equal(hidden.status, 'hidden');
  assert.equal(hidden.revision, await expectedRevision(hidden));
  assert.equal(await isPubliclyVisible(work.id), false);
  for (const key of keys)
    assert.ok(context.r2.has(harness.config.R2_MEDIA_BUCKET, key), `hidden media stays public: ${key}`);

  const hiddenAudits = await harness.db
    .select({ action: auditEvents.action })
    .from(auditEvents)
    .where(and(eq(auditEvents.entityId, work.id), eq(auditEvents.action, 'hidden')));
  assert.equal(hiddenAudits.length, 1);

  const cloudflareBeforeRestore = cloudflareCalls(context);
  const restored = await context.publisher.restoreWork(work.id);
  await waitForCloudflare(context, cloudflareBeforeRestore + 1);
  checkSitemapPurge(context, cloudflareBeforeRestore);
  assert.equal(restored.status, 'published');
  assert.equal(restored.revision, await expectedRevision(restored));
  assert.equal(await isPubliclyVisible(work.id), true);
  for (const key of keys) assert.ok(context.r2.has(harness.config.R2_MEDIA_BUCKET, key), key);

  const removed = await context.publisher.removeWork(work.id);
  assert.equal(removed.status, 'removed');
  assert.equal(removed.sha256, digest);
  assert.equal(removed.revision, await expectedRevision(removed));
  for (const key of keys) {
    assert.equal(
      context.r2.has(harness.config.R2_MEDIA_BUCKET, key),
      false,
      `removed media leaves public bucket: ${key}`,
    );
    assert.equal(
      context.r2.has(harness.config.R2_BACKUPS_BUCKET, `quarantine/${key}`),
      true,
      `removed media is quarantined: ${key}`,
    );
  }

  const cloudflareBeforeSecondRestore = cloudflareCalls(context);
  const restoredFromRemoved = await context.publisher.restoreWork(work.id);
  await waitForCloudflare(context, cloudflareBeforeSecondRestore + 1);
  assert.equal(restoredFromRemoved.status, 'published');
  assert.equal(restoredFromRemoved.revision, await expectedRevision(restoredFromRemoved));
  for (const key of keys)
    assert.ok(context.r2.has(harness.config.R2_MEDIA_BUCKET, key), `restored media returns: ${key}`);

  await context.publisher.removeWork(work.id);
  const deleted = await context.publisher.deleteWork(work.id);
  assert.equal(deleted.status, 'deleted');
  assert.equal(deleted.revision, await expectedRevision(deleted));
  assert.equal(await isPubliclyVisible(work.id), false);

  const [tombstone] = await harness.db.select().from(works).where(eq(works.id, work.id));
  assert.ok(tombstone, 'deleted work must keep its database row');
  assert.equal(tombstone.sha256, digest);
  assert.equal(tombstone.r2OriginalKey, work.r2OriginalKey);
  assert.equal(tombstone.r2ThumbKey, work.r2ThumbKey);
  assert.equal(tombstone.r2DisplayKey, work.r2DisplayKey);
  for (const key of keys) {
    assert.equal(context.r2.has(harness.config.R2_MEDIA_BUCKET, key), false, `deleted media is removed: ${key}`);
    assert.equal(
      context.r2.has(harness.config.R2_BACKUPS_BUCKET, `quarantine/${key}`),
      false,
      `deleted quarantine is removed: ${key}`,
    );
  }
  const roles = await harness.db
    .select({ id: workCharacters.characterId })
    .from(workCharacters)
    .where(eq(workCharacters.workId, work.id));
  assert.equal(roles.length, 2);

  const audits = await harness.db
    .select({ action: auditEvents.action })
    .from(auditEvents)
    .where(eq(auditEvents.entityId, work.id));
  const actions = new Set(audits.map((row) => row.action));
  for (const action of ['publish', 'hidden', 'published', 'removed', 'deleted']) assert.ok(actions.has(action), action);

  const purgeBodies = context.external
    .filter((call) => call.url.startsWith('https://api.cloudflare.com/'))
    .map((call) => call.body as { files?: string[] });
  assert.ok(purgeBodies.some((body) => body.files?.some((url) => url.endsWith(`/works/${work.slug}.html`))));
  assert.ok(purgeBodies.some((body) => body.files?.includes(context.r2.publicUrl(work.r2OriginalKey))));
  assertOnlyIsolatedExternalCalls(context);
});

test('暂存原图缺失时投稿保持待发布且不写入作品', async () => {
  const context = createTestContext(harness.db, harness.config);
  const bytes = await sampleImage('missing-staging');
  const digest = sha256(bytes);
  const submissionId = `sub_it_${digest.slice(0, 12)}`;
  const stagingKey = buildR2Keys(digest, 'png', submissionId).stagingKey;
  const fields = completeFields('Missing Staging Sample', ['it-alpha']);
  await harness.db.insert(submissions).values({
    id: submissionId,
    source: 'web',
    sha256: digest,
    r2StagingKey: stagingKey,
    fields,
    state: 'auto_passed',
  });

  await assert.rejects(
    context.publisher.autoPublishSubmission(submissionId),
    (error: unknown) => error instanceof ApiError && error.status === 410 && error.code === 'staging_image_unavailable',
  );
  const [current] = await harness.db.select().from(submissions).where(eq(submissions.id, submissionId));
  assert.equal(current?.state, 'auto_passed');
  assert.equal(current?.workId, null);
  assert.equal((await harness.db.select().from(works).where(eq(works.sha256, digest))).length, 0);
  assert.equal(context.r2.keys(harness.config.R2_MEDIA_BUCKET).length, 0);
  assertOnlyIsolatedExternalCalls(context);
});
