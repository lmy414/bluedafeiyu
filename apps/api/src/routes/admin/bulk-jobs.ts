import { randomUUID } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppContext } from '../../app.js';
import { bulkJobs, submissions, topics, works } from '../../db/schema.js';
import { ApiError } from '../../errors.js';
import { writeAudit } from '../../services/audit.js';
import { boundedJson } from '../body.js';
import { topicRevision } from '../hermes/protocol.js';
import type { AdminEnv } from './auth.js';

const operations = { 'ai-fill': 'works', translate: 'works', 'translate-topic': 'topics', 'manual-include': 'submissions' } as const;
const jobBody = z.strictObject({ operation: z.enum(['ai-fill', 'translate', 'translate-topic', 'manual-include']),
  ids: z.array(z.string().trim().min(1).max(100)).min(1).max(30).transform(ids => [...new Set(ids)]),
});

export function createAdminBulkJobRoutes({ db }: AppContext) {
  const routes = new Hono<AdminEnv>();
  routes.post('/bulk-jobs', async c => {
    const { operation, ids } = jobBody.parse(await boundedJson(c.req.raw, 8192));
    const actorId = c.get('owner').id;
    const target = operations[operation];
    const job = await db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('dafeiyu:queue-bulk-job'))`);
      const active = await tx.select({ payload: bulkJobs.payload }).from(bulkJobs).where(inArray(bulkJobs.status, ['queued', 'running']));
      if (active.some(({ payload }) => payload.target === target && Array.isArray(payload.ids) && ids.some(id => (payload.ids as string[]).includes(id))))
        throw new ApiError(409, 'bulk_items_already_queued', '部分条目已在进行中的批任务里');
      const versions: Record<string, string> = Object.create(null);
      if (target === 'works') {
        const rows = await tx.select().from(works).where(inArray(works.id, ids));
        for (const row of rows) if (['published', 'hidden'].includes(row.status) && (row.r2DisplayKey || row.r2OriginalKey)) versions[row.id] = row.revision;
      } else if (target === 'topics') {
        const rows = await tx.select({ id: topics.id, name: topics.name, summary: topics.summary, i18n: topics.i18n }).from(topics).where(inArray(topics.id, ids));
        for (const row of rows) versions[row.id] = await topicRevision(row);
      } else {
        const rows = await tx.select().from(submissions).where(inArray(submissions.id, ids)).orderBy(submissions.id).for('update');
        for (const row of rows) {
          if (!row.workId && row.sha256 && row.r2StagingKey && !row.review.legacyPreview &&
            ['received', 'needs_manual', 'auto_rejected', 'rejected'].includes(row.state) && Number(row.agentProgress.expiresAt ?? 0) <= Date.now())
            versions[row.id] = row.updatedAt.toISOString();
        }
      }
      const invalidIds = ids.filter(id => !Object.hasOwn(versions, id));
      if (invalidIds.length) throw new ApiError(422, 'bulk_items_ineligible', '条目不存在、原图不可用或当前状态不允许操作', { ids: invalidIds });
      const [row] = await tx.insert(bulkJobs).values({ id: randomUUID(), kind: operation,
        payload: { operation, target, ids, requestedBy: actorId, options: { versions } }, progress: { cursor: 0, total: ids.length },
      }).returning();
      await writeAudit(tx, { actorType: 'owner', actorId, entityType: 'bulk_job', entityId: row!.id, action: 'enqueue', diff: { operation, items: ids.length } });
      return row;
    });
    return c.json(job, 201);
  });
  routes.get('/bulk-jobs/:id', async c => {
    const id = z.uuid().parse(c.req.param('id'));
    const [row] = await db.select().from(bulkJobs).where(eq(bulkJobs.id, id));
    if (!row) throw new ApiError(404, 'bulk_job_not_found', '任务不存在');
    return c.json(row);
  });
  routes.post('/bulk-jobs/:id/retry-publication', async c => {
    const id = z.uuid().parse(c.req.param('id'));
    const actorId = c.get('owner').id;
    const job = await db.transaction(async tx => {
      const [row] = await tx.select().from(bulkJobs).where(and(eq(bulkJobs.id, id), eq(bulkJobs.status, 'running'))).for('update');
      const pending = row?.progress.pendingPublication;
      if (!row || !pending || typeof pending !== 'object' || !('blocked' in pending) || pending.blocked !== true)
        throw new ApiError(409, 'publication_not_blocked', '没有已阻塞的发布任务');
      const [updated] = await tx.update(bulkJobs).set({ progress: { ...row.progress, pendingPublication: { ...pending, blocked: false, retryAt: 0 } }, updatedAt: new Date() })
        .where(eq(bulkJobs.id, id)).returning();
      await writeAudit(tx, { actorType: 'owner', actorId, entityType: 'bulk_job', entityId: id, action: 'retry_publication' });
      return updated;
    });
    return c.json(job);
  });
  return routes;
}
