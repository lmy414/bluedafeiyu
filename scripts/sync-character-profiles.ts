#!/usr/bin/env -S tsx --conditions=development
import { createRequire } from 'node:module';
import { isDeepStrictEqual } from 'node:util';
import { loadConfig } from '../apps/api/src/config.js';
import { createDb } from '../apps/api/src/db/client.js';
import { characters, type JsonObject } from '../apps/api/src/db/schema.js';
import { requiredEnv, runCli } from '../apps/api/src/jobs/runtime.js';
import { writeAudit } from '../apps/api/src/services/audit.js';
import { createCloudflare } from '../apps/api/src/services/cloudflare.js';
import { defaultCharacterName } from '../packages/shared/src/character-names.js';
import profiles from './character-profiles.json' with { type: 'json' };

const apiRequire = createRequire(new URL('../apps/api/package.json', import.meta.url));
const { eq, inArray, asc } = apiRequire('drizzle-orm');
const { validateTrilingualCompleteness } = apiRequire('@dafeiyu/shared') as typeof import('../packages/shared/src/index.js');
const locales = ['en', 'ja'] as const;

class SyncError extends Error {}

function translation(value: unknown): JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : {};
}

function profileUpdate(row: typeof characters.$inferSelect, profile: (typeof profiles)[number]) {
  const { description, aliases } = profile;
  const en = translation(row.i18n.en);
  const ja = translation(row.i18n.ja);
  const i18n = {
    ...row.i18n,
    en: { ...en, description: profile.i18n?.en?.description },
    ja: { ...ja, description: profile.i18n?.ja?.description },
  };
  const name = (locale: typeof locales[number]) => {
    const stored = translation(row.i18n[locale]).name;
    return (typeof stored === 'string' && stored.trim()) || defaultCharacterName(row.id, locale) || row.name.replace(/(.+?)\s*娘$/u, '$1 Chan');
  };
  const validation = validateTrilingualCompleteness({
    name: row.name, description,
    i18n: { en: { name: name('en'), description: i18n.en.description }, ja: { name: name('ja'), description: i18n.ja.description } },
  });
  if (!validation.success) throw new SyncError(`${row.id} 三语校验失败（${validation.error.issues.map(issue => issue.path.join('.')).join(', ')}）`);

  const missingDescription = (record: JsonObject) => typeof record.description !== 'string' || !record.description.trim();
  const summary = {
    id: row.id,
    addedAliases: aliases.filter(alias => !row.aliases.includes(alias)),
    removedAliases: row.aliases.filter(alias => !aliases.includes(alias)),
    descriptionLength: [row.description.length, description.length],
    filled: { en: missingDescription(en), ja: missingDescription(ja) },
    changed: row.description !== description || !isDeepStrictEqual(row.aliases, aliases) || !isDeepStrictEqual(row.i18n, i18n),
  };
  return { description, aliases, i18n, summary };
}

runCli(import.meta.url, async () => {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const purgeCache = args.includes('--purge-cache');
  if (args.some(arg => !['--apply', '--dry-run', '--purge-cache'].includes(arg)) || (apply && args.includes('--dry-run')) || (purgeCache && !apply)) {
    throw new SyncError('用法：sync-character-profiles.ts [--dry-run | --apply [--purge-cache]]');
  }
  if (!Array.isArray(profiles) || profiles.length !== 36 || profiles.some(profile =>
    !profile || typeof profile.id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(profile.id) || !Array.isArray(profile.aliases) ||
    !profile.aliases.length || profile.aliases.some(alias => typeof alias !== 'string' || !alias || alias.trim() !== alias) ||
    new Set(profile.aliases).size !== profile.aliases.length
  )) throw new SyncError('角色档案须包含 36 条有效 ID 与别名记录');
  const ids = profiles.map(profile => profile.id);
  if (new Set(ids).size !== ids.length) throw new SyncError('角色档案 ID 重复');

  const cloudflare = purgeCache && process.env.CF_ZONE_ID && process.env.CF_API_TOKEN ? createCloudflare(loadConfig()) : undefined;
  const databaseUrl = requiredEnv('DATABASE_URL');
  let stage = '连接数据库';
  try {
    const { db, close } = createDb(databaseUrl);
    try {
      const result = await db.transaction(async tx => {
        stage = '读取角色档案';
        const query = tx.select().from(characters).where(inArray(characters.id, ids)).orderBy(asc(characters.id));
        const rows = await (apply ? query.for('update') : query);
        const byId = new Map(rows.map(row => [row.id, row]));
        const missing = ids.filter(id => !byId.has(id));
        if (missing.length) throw new SyncError(`数据库缺少角色 ${missing.join(', ')}`);

        const updates = profiles.map(profile => profileUpdate(byId.get(profile.id)!, profile));
        const pending = updates.filter(update => update.summary.changed);
        if (!apply) for (const { summary } of updates) console.log(JSON.stringify(summary));
        for (const { description, aliases, i18n, summary } of apply ? pending : []) {
          stage = `更新角色 ${summary.id}`;
          await tx.update(characters).set({ description, aliases, i18n }).where(eq(characters.id, summary.id));
          await writeAudit(tx, { actorType: 'system', actorId: 'sync-character-profiles', entityType: 'character', entityId: summary.id,
            action: 'update', diff: { aliasesCount: aliases.length, descriptionLength: description.length } });
        }
        stage = '结束数据库事务';
        return { mode: apply ? 'apply' : 'dry-run', matched: rows.length, changed: pending.length, unchanged: updates.length - pending.length };
      }, { accessMode: apply ? 'read write' : 'read only' });
      console.log(JSON.stringify(result));
      stage = '关闭数据库连接';
    } finally {
      await close();
    }
  } catch (error) {
    if (error instanceof SyncError) throw error;
    // Driver errors can include connection details or bound parameters.
    throw new SyncError(`角色档案同步失败（${stage}）`);
  }

  if (cloudflare) {
    const languages = ['', '/zh-hant', '/en', '/ja'];
    await cloudflare.purgePaths(languages.map(prefix => `${prefix}/`));
    await cloudflare.purgePrefixes([...languages.map(prefix => `${prefix}/characters`), '/open-api/v1/']);
    if (cloudflare.status().state === 'failed') throw new SyncError('角色档案已提交，Cloudflare 缓存清理失败');
    console.log('Cloudflare 缓存清理成功（四语首页、四语角色索引及档案、OpenAPI 前缀）');
  } else if (purgeCache) {
    console.log('已跳过 Cloudflare 缓存清理（缺少 CF_ZONE_ID 或 CF_API_TOKEN）');
  }
});
