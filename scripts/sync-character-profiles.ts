#!/usr/bin/env -S tsx --conditions=development
import { createRequire } from 'node:module';
import { loadConfig } from '../apps/api/src/config.js';
import { createDb } from '../apps/api/src/db/client.js';
import type { Database } from '../apps/api/src/db/client.js';
import { characters } from '../apps/api/src/db/schema.js';
import { requiredEnv, runCli } from '../apps/api/src/jobs/runtime.js';
import { writeAudit } from '../apps/api/src/services/audit.js';
import { createCloudflare } from '../apps/api/src/services/cloudflare.js';
import profiles from './character-profiles.json' with { type: 'json' };
import {
  buildCharacterProfilePlan,
  CharacterProfileError,
  prepareCharacterProfileUpdates,
} from './character-profile-plan.js';
import type { CharacterProfilePlan } from './character-profile-plan.js';

const apiRequire = createRequire(new URL('../apps/api/package.json', import.meta.url));
const { eq, inArray, asc } = apiRequire('drizzle-orm');

class SyncError extends Error {}

const usage =
  '用法：sync-character-profiles.ts [--dry-run] [--apply [--skip-conflicts] [--purge-cache]] [--accept-repo=<ID,ID>]';

interface Options {
  apply: boolean;
  skipConflicts: boolean;
  purgeCache: boolean;
  accept: Set<string>;
}

function options(args: string[]): Options {
  let apply = false;
  let dryRun = false;
  let skipConflicts = false;
  let purgeCache = false;
  const accept = new Set<string>();
  for (const arg of args) {
    if (arg === '--apply') apply = true;
    else if (arg === '--dry-run') dryRun = true;
    else if (arg === '--skip-conflicts') skipConflicts = true;
    else if (arg === '--purge-cache') purgeCache = true;
    else if (arg.startsWith('--accept-repo=')) {
      const ids = arg
        .slice('--accept-repo='.length)
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean);
      if (!ids.length) throw new SyncError(`--accept-repo 需要至少一个角色 ID\n${usage}`);
      for (const id of ids) {
        if (accept.has(id)) throw new SyncError(`--accept-repo 中的角色 ID 重复：${id}`);
        accept.add(id);
      }
    } else throw new SyncError(`未知参数：${arg}\n${usage}`);
  }
  if (apply && dryRun) throw new SyncError('--apply 与 --dry-run 不能同时使用');
  if (purgeCache && !apply) throw new SyncError('--purge-cache 只能与 --apply 一起使用');
  if (skipConflicts && !apply) throw new SyncError('--skip-conflicts 只能与 --apply 一起使用');
  return { apply, skipConflicts, purgeCache, accept };
}

function summary(plan: CharacterProfilePlan, mode: 'dry-run' | 'preflight') {
  return {
    mode,
    profiles: plan.profiles,
    database: plan.database,
    matched: plan.matched.length,
    extra: plan.extra,
    changes: plan.changes.map((change) => ({
      id: change.id,
      addedAliases: change.addedAliases,
      filled: { description: change.filledDescription, i18n: change.filledI18n },
      accepted: change.acceptedFields,
    })),
    conflicts: plan.conflicts,
    conflictCharacters: new Set(plan.conflicts.map((conflict) => conflict.id)).size,
    unchanged: plan.unchanged.length,
  };
}

async function readPlan(db: Database, accept: Set<string>) {
  return db.transaction(
    async (tx) => {
      const rows = await tx.select().from(characters).orderBy(asc(characters.id));
      return buildCharacterProfilePlan(profiles, rows, accept);
    },
    { accessMode: 'read only' },
  );
}

runCli(import.meta.url, async () => {
  const args = options(process.argv.slice(2));
  const databaseUrl = requiredEnv('DATABASE_URL');
  let stage = '连接数据库';
  let changed: string[] | undefined;
  try {
    const { db, close } = createDb(databaseUrl);
    try {
      stage = '读取角色档案';
      const plan = await readPlan(db, args.accept);
      console.log(JSON.stringify(summary(plan, args.apply ? 'preflight' : 'dry-run')));
      if (!args.apply) return;

      if (plan.conflicts.length && !args.skipConflicts) {
        throw new SyncError(
          `存在 ${plan.conflicts.length} 处冲突，未写入数据库。请复查预检结果；仅应用安全增补时加 --skip-conflicts，确认按仓库文本替换指定角色时加 --accept-repo=<ID,...>`,
        );
      }

      const result = await db.transaction(
        async (tx) => {
          stage = '核对角色档案版本';
          if (!plan.changes.length) return { changed: [], unchanged: plan.unchanged.length };
          const ids = plan.changes.map((change) => change.id);
          const rows = await tx
            .select()
            .from(characters)
            .where(inArray(characters.id, ids))
            .orderBy(asc(characters.id))
            .for('update');
          const updates = prepareCharacterProfileUpdates(rows, plan);
          stage = '更新角色档案';
          for (const update of updates) {
            await tx
              .update(characters)
              .set({ aliases: update.aliases, description: update.description, i18n: update.i18n })
              .where(eq(characters.id, update.id));
            await writeAudit(tx, {
              actorType: 'system',
              actorId: 'sync-character-profiles',
              entityType: 'character',
              entityId: update.id,
              action: 'update',
              diff: {
                fields: update.fields,
                addedAliases: update.addedAliases,
                sourceVersion: update.sourceVersion,
                beforeVersion: update.beforeVersion,
                afterVersion: update.afterVersion,
              },
            });
          }
          stage = '结束数据库事务';
          return { changed: updates.map((update) => update.id), unchanged: plan.unchanged.length };
        },
        { accessMode: 'read write' },
      );
      changed = result.changed;
      console.log(
        JSON.stringify({
          mode: 'apply',
          ...result,
          conflictCount: plan.conflicts.length,
          extraCharacterCount: plan.extra.length,
        }),
      );
    } finally {
      await close();
    }
  } catch (error) {
    if (error instanceof SyncError || error instanceof CharacterProfileError) throw error;
    // Driver errors can include connection details or bound parameters.
    throw new SyncError(`角色档案同步失败（${stage}）`);
  }

  if (!args.purgeCache) return;
  if (!changed?.length) {
    console.log('没有角色变更，跳过 Cloudflare 缓存清理');
    return;
  }
  const cloudflare = process.env.CF_ZONE_ID && process.env.CF_API_TOKEN ? createCloudflare(loadConfig()) : undefined;
  if (cloudflare) {
    const languages = ['', '/zh-hant', '/en', '/ja'];
    await cloudflare.purgePaths(languages.map((prefix) => `${prefix}/`));
    await cloudflare.purgePrefixes([...languages.map((prefix) => `${prefix}/characters`), '/open-api/v1/']);
    if (cloudflare.status().state === 'failed') throw new SyncError('角色档案已提交，Cloudflare 缓存清理失败');
    console.log('Cloudflare 缓存清理成功（四语首页、四语角色索引及档案、OpenAPI 前缀）');
  } else {
    console.log('已跳过 Cloudflare 缓存清理（缺少 CF_ZONE_ID 或 CF_API_TOKEN）');
  }
});
