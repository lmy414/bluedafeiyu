import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { bulkJobs, submissions } from '../db/schema.js';
import { ApiError } from '../errors.js';
import type { createPublisher } from './publish.js';

type Publisher = Pick<ReturnType<typeof createPublisher>, 'autoPublishSubmission'>;
type Retry = { attempts?: number; retryAt?: number; lastError?: string; blocked?: boolean };
export type PendingBulkPublication = Retry & { submissionId: string; jobId: string; token: string; cursor: number; result: Record<string, unknown>; status: string };

function failure(error: unknown, retry: Retry) {
  const attempts = (retry.attempts ?? 0) + 1;
  const blocked = error instanceof ApiError && [400, 404, 409, 410, 422].includes(error.status);
  return { attempts, blocked, retryAt: Date.now() + Math.min(60_000 * 2 ** Math.min(attempts - 1, 6), 3_600_000),
    lastError: error instanceof ApiError ? error.code : 'publication_unavailable' };
}

function due(retry: Retry) {
  return !retry.blocked && (retry.retryAt ?? 0) <= Date.now();
}

export async function attemptSubmissionPublication(db: Database, publish: Publisher, id: string, retry: Retry) {
  if (!due(retry)) return false;
  try {
    await publish.autoPublishSubmission(id);
    return true;
  } catch (error) {
    const next = failure(error, retry);
    const changed = await db.update(submissions).set({ updatedAt: new Date(),
      agentProgress: sql`jsonb_set(${submissions.agentProgress}, '{publication}', ${JSON.stringify(next)}::jsonb)`,
    }).where(and(eq(submissions.id, id), eq(submissions.state, 'auto_passed'),
      sql`coalesce(${submissions.agentProgress}->'publication'->>'attempts','0') = ${String(retry.attempts ?? 0)}`)).returning({ id: submissions.id });
    if (changed.length) console.warn('Submission publication pending', { id, ...next });
    return false;
  }
}

export async function attemptBulkPublication(db: Database, publish: Publisher, pending: PendingBulkPublication) {
  if (!due(pending)) return false;
  const { jobId, token, cursor, status, result, submissionId } = pending;
  let next: ReturnType<typeof failure> | undefined;
  try { await publish.autoPublishSubmission(submissionId); }
  catch (error) { next = failure(error, pending); }
  await db.transaction(async tx => {
    const [row] = await tx.select().from(bulkJobs).where(eq(bulkJobs.id, jobId)).for('update');
    const current = row?.progress.pendingPublication as PendingBulkPublication | undefined;
    if (!row || current?.token !== token || current.cursor !== cursor) return;
    if (next) {
      if ((current.attempts ?? 0) !== (pending.attempts ?? 0)) return;
      await tx.update(bulkJobs).set({ progress: { ...row.progress, pendingPublication: { ...current, ...next } }, updatedAt: new Date() }).where(eq(bulkJobs.id, jobId));
      console.warn('Bulk publication pending', { jobId, submissionId, ...next });
      return;
    }
    const results = Array.isArray(row.result.results) ? row.result.results : [];
    await tx.update(bulkJobs).set({ status, updatedAt: new Date(), progress: { ...row.progress, cursor: cursor + 1, agent: {}, pendingPublication: null }, result: { ...row.result, results: [...results, result] } }).where(eq(bulkJobs.id, jobId));
  });
  return !next;
}

export async function retryPublications(db: Database, publish: Publisher, limit = 5) {
  const timestamp = Date.now();
  const [entries, batches] = await Promise.all([
    db.select({ id: submissions.id, progress: submissions.agentProgress }).from(submissions).where(and(eq(submissions.state, 'auto_passed'),
      sql`jsonb_typeof(${submissions.agentProgress}->'publication') = 'object'`,
      sql`coalesce(${submissions.agentProgress}->'publication'->>'blocked','false') <> 'true'`,
      sql`coalesce((${submissions.agentProgress}->'publication'->>'retryAt')::bigint,0) <= ${timestamp}`,
    )).orderBy(asc(submissions.updatedAt), asc(submissions.id)).limit(limit),
    db.select({ progress: bulkJobs.progress }).from(bulkJobs).where(and(inArray(bulkJobs.status, ['queued', 'running']),
      sql`jsonb_typeof(${bulkJobs.progress}->'pendingPublication') = 'object'`,
      sql`coalesce(${bulkJobs.progress}->'pendingPublication'->>'blocked','false') <> 'true'`,
      sql`coalesce((${bulkJobs.progress}->'pendingPublication'->>'retryAt')::bigint,0) <= ${timestamp}`,
    )).orderBy(asc(bulkJobs.updatedAt), asc(bulkJobs.id)).limit(limit),
  ]);
  let published = 0;
  for (const item of entries) published += Number(await attemptSubmissionPublication(db, publish, item.id, item.progress.publication as Retry));
  for (const item of batches) published += Number(await attemptBulkPublication(db, publish, item.progress.pendingPublication as PendingBulkPublication));
  return { scanned: entries.length + batches.length, published };
}
