import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { defaultCharacterName } from '../packages/shared/src/character-names.js';
import { validateTrilingualCompleteness } from '../packages/shared/src/index.js';
import type { JsonObject } from '../apps/api/src/db/schema.js';

type Locale = 'en' | 'ja';
export type ProfileField = 'aliases' | 'description' | `i18n.${Locale}.description`;

export class CharacterProfileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CharacterProfileError';
  }
}

/** 仓库内角色档案，只保留同步需要的字段。 */
export interface CharacterProfile {
  id: string;
  aliases: string[];
  description: string;
  i18n: Record<Locale, { description: string }>;
}

/** 数据库角色中参与同步的字段。 */
export interface CharacterRecord {
  id: string;
  name: string;
  aliases: string[];
  description: string;
  i18n: JsonObject;
}

export interface ProfileConflict {
  id: string;
  field: Exclude<ProfileField, 'aliases'>;
  currentLength: number;
  repositoryLength: number;
}

export interface ProfileChange {
  id: string;
  expectedVersion: string;
  sourceVersion: string;
  aliases: string[];
  description: string;
  i18n: JsonObject;
  addedAliases: string[];
  filledDescription: boolean;
  filledI18n: Locale[];
  acceptedFields: Array<Exclude<ProfileField, 'aliases'>>;
}

export interface CharacterProfilePlan {
  profiles: number;
  database: number;
  matched: string[];
  extra: string[];
  changes: ProfileChange[];
  conflicts: ProfileConflict[];
  unchanged: string[];
}

export interface CharacterProfileUpdate {
  id: string;
  aliases: string[];
  description: string;
  i18n: JsonObject;
  fields: ProfileField[];
  addedAliases: string[];
  sourceVersion: string;
  beforeVersion: string;
  afterVersion: string;
}

function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, item) => {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) return item;
    return Object.fromEntries(
      Object.keys(item)
        .sort()
        .map((key) => [key, (item as Record<string, unknown>)[key]]),
    );
  });
}

export function characterProfileHash(value: unknown): string {
  return createHash('sha256').update(canonical(value)).digest('hex');
}

export function characterSyncVersion(row: Pick<CharacterRecord, 'aliases' | 'description' | 'i18n'>): string {
  return characterProfileHash({ aliases: row.aliases, description: row.description, i18n: row.i18n });
}

function translation(value: unknown): JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as JsonObject) : {};
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function storedName(row: CharacterRecord, locale: Locale): string {
  const stored = translation(row.i18n[locale]).name;
  return (
    (typeof stored === 'string' && stored.trim()) ||
    defaultCharacterName(row.id, locale) ||
    row.name.replace(/(.+?)\s*娘$/u, '$1 Chan')
  );
}

export function normalizeCharacterProfiles(input: unknown): CharacterProfile[] {
  if (!Array.isArray(input) || input.length === 0) throw new CharacterProfileError('角色档案不能为空');
  const seen = new Set<string>();
  return input.map((value, index) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new CharacterProfileError(`第 ${index + 1} 条角色档案格式无效`);
    }
    const record = value as Record<string, unknown>;
    if (typeof record.id !== 'string' || !record.id.trim()) {
      throw new CharacterProfileError(`第 ${index + 1} 条角色档案缺少 ID`);
    }
    const id = record.id;
    if (id !== id.trim() || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id))
      throw new CharacterProfileError(`角色 ID 无效：${id}`);
    if (seen.has(id)) throw new CharacterProfileError(`角色档案 ID 重复：${id}`);
    seen.add(id);

    if (!Array.isArray(record.aliases) || record.aliases.length === 0)
      throw new CharacterProfileError(`角色 ${id} 缺少别名`);
    const aliases = record.aliases.map((alias) => {
      if (typeof alias !== 'string' || !alias.trim()) throw new CharacterProfileError(`角色 ${id} 包含空别名`);
      if (alias !== alias.trim()) throw new CharacterProfileError(`角色 ${id} 的别名含首尾空格：${alias}`);
      return alias;
    });
    if (new Set(aliases).size !== aliases.length) throw new CharacterProfileError(`角色 ${id} 的别名重复`);

    if (typeof record.description !== 'string' || !record.description.trim()) {
      throw new CharacterProfileError(`角色 ${id} 缺少中文描述`);
    }
    const i18n = record.i18n;
    if (!i18n || typeof i18n !== 'object' || Array.isArray(i18n))
      throw new CharacterProfileError(`角色 ${id} 缺少英日译文`);
    const localized = (locale: Locale) => {
      const value = (i18n as Record<string, unknown>)[locale];
      if (!value || typeof value !== 'object' || Array.isArray(value))
        throw new CharacterProfileError(`角色 ${id} 缺少 ${locale} 描述`);
      const description = (value as Record<string, unknown>).description;
      if (typeof description !== 'string' || !description.trim())
        throw new CharacterProfileError(`角色 ${id} 缺少 ${locale} 描述`);
      return description.trim();
    };

    return {
      id,
      aliases,
      description: record.description.trim(),
      i18n: { en: { description: localized('en') }, ja: { description: localized('ja') } },
    };
  });
}

function validateRepositoryProfile(profile: CharacterProfile, row: CharacterRecord) {
  const result = validateTrilingualCompleteness({
    name: row.name,
    description: profile.description,
    i18n: {
      en: { name: storedName(row, 'en'), description: profile.i18n.en.description },
      ja: { name: storedName(row, 'ja'), description: profile.i18n.ja.description },
    },
  });
  if (result.success) return;
  const fields = result.error.issues.map((issue) => issue.path.join('.')).join(', ');
  throw new CharacterProfileError(`角色 ${profile.id} 三语校验失败（${fields}）`);
}

/**
 * 生成只读预检结果。默认只接受安全增补：
 * 追加缺失别名、补齐空描述与空译文。非空且与仓库不同的文本记为冲突，保留数据库原文。
 * acceptIds 中的角色允许用仓库文本替换其冲突字段，别名始终只增不删。
 */
export function buildCharacterProfilePlan(
  input: unknown,
  rows: CharacterRecord[],
  acceptIds: Iterable<string> = [],
): CharacterProfilePlan {
  const profiles = normalizeCharacterProfiles(input);
  const accepted = new Set(acceptIds);
  const profileIds = new Set(profiles.map((profile) => profile.id));
  const unknownAccepted = [...accepted].filter((id) => !profileIds.has(id));
  if (unknownAccepted.length) throw new CharacterProfileError(`未知的角色 ID：${unknownAccepted.join(', ')}`);

  const rowsById = new Map(rows.map((row) => [row.id, row]));
  const missing = profiles.map((profile) => profile.id).filter((id) => !rowsById.has(id));
  if (missing.length) throw new CharacterProfileError(`数据库缺少角色 ${missing.join(', ')}`);

  const changes: ProfileChange[] = [];
  const conflicts: ProfileConflict[] = [];
  const unchanged: string[] = [];
  for (const profile of profiles) {
    const row = rowsById.get(profile.id)!;
    validateRepositoryProfile(profile, row);

    const currentAliases = Array.isArray(row.aliases)
      ? row.aliases.filter((alias) => typeof alias === 'string' && alias)
      : [];
    const knownAliases = new Set(currentAliases);
    const addedAliases = profile.aliases.filter((alias) => !knownAliases.has(alias));
    const aliases = [...currentAliases, ...addedAliases];

    const currentDescription = text(row.description);
    const hasDescription = Boolean(currentDescription.trim());
    const descriptionConflict = hasDescription && currentDescription.trim() !== profile.description;
    const acceptDescription = descriptionConflict && accepted.has(profile.id);
    const acceptedFields: ProfileChange['acceptedFields'] = [];
    if (descriptionConflict && !acceptDescription) {
      conflicts.push({
        id: profile.id,
        field: 'description',
        currentLength: currentDescription.trim().length,
        repositoryLength: profile.description.length,
      });
    }
    if (acceptDescription) acceptedFields.push('description');
    const description = !hasDescription || acceptDescription ? profile.description : currentDescription;

    const i18n: JsonObject = { ...translation(row.i18n) };
    const filledI18n: Locale[] = [];
    for (const locale of ['en', 'ja'] as const) {
      const current = translation(i18n[locale]);
      const currentText = text(current.description);
      const hasText = Boolean(currentText.trim());
      const desired = profile.i18n[locale].description;
      const field = `i18n.${locale}.description` as const;
      const conflict = hasText && currentText.trim() !== desired;
      const accept = conflict && accepted.has(profile.id);
      if (!hasText) filledI18n.push(locale);
      if (conflict && !accept) {
        conflicts.push({
          id: profile.id,
          field,
          currentLength: currentText.trim().length,
          repositoryLength: desired.length,
        });
      }
      if (accept) acceptedFields.push(field);
      i18n[locale] = { ...current, description: !hasText || accept ? desired : currentText };
    }

    const changed = addedAliases.length > 0 || description !== row.description || !isDeepStrictEqual(i18n, row.i18n);
    if (!changed) {
      if (!conflicts.some((conflict) => conflict.id === profile.id)) unchanged.push(profile.id);
      continue;
    }
    changes.push({
      id: profile.id,
      expectedVersion: characterSyncVersion(row),
      sourceVersion: characterProfileHash(profile),
      aliases,
      description,
      i18n,
      addedAliases,
      filledDescription: !hasDescription,
      filledI18n,
      acceptedFields,
    });
  }

  return {
    profiles: profiles.length,
    database: rows.length,
    matched: profiles.map((profile) => profile.id),
    extra: rows
      .map((row) => row.id)
      .filter((id) => !profileIds.has(id))
      .sort(),
    changes,
    conflicts,
    unchanged,
  };
}

/**
 * 在事务内核对预检版本并生成待写字段。任一角色在预检后发生变化都会中止，避免部分覆盖。
 */
export function prepareCharacterProfileUpdates(
  rows: CharacterRecord[],
  plan: CharacterProfilePlan,
): CharacterProfileUpdate[] {
  const rowsById = new Map(rows.map((row) => [row.id, row]));
  const updates: CharacterProfileUpdate[] = [];
  for (const change of plan.changes) {
    const row = rowsById.get(change.id);
    if (!row) throw new CharacterProfileError(`数据库缺少角色 ${change.id}`);
    const beforeVersion = characterSyncVersion(row);
    if (beforeVersion !== change.expectedVersion)
      throw new CharacterProfileError(`角色 ${change.id} 在预检后已被修改，请重新预检`);

    const fields: ProfileField[] = [];
    if (change.addedAliases.length) fields.push('aliases');
    if (change.filledDescription || change.acceptedFields.includes('description')) fields.push('description');
    for (const locale of ['en', 'ja'] as const) {
      const field = `i18n.${locale}.description` as const;
      if (change.filledI18n.includes(locale) || change.acceptedFields.includes(field)) fields.push(field);
    }
    updates.push({
      id: change.id,
      aliases: change.aliases,
      description: change.description,
      i18n: change.i18n,
      fields,
      addedAliases: change.addedAliases,
      sourceVersion: change.sourceVersion,
      beforeVersion,
      afterVersion: characterSyncVersion({
        aliases: change.aliases,
        description: change.description,
        i18n: change.i18n,
      }),
    });
  }
  return updates;
}
