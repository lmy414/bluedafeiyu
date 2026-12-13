#!/usr/bin/env -S tsx --conditions=development
import { createHash } from 'node:crypto';
import { lstat, mkdir, open, readFile, realpath, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Config } from '../../apps/api/src/config.js';
import type { Database } from '../../apps/api/src/db/client.js';
import type { JsonObject } from '../../apps/api/src/db/schema.js';
import type { PublishDeps } from '../../apps/api/src/services/publish.js';
import { ApiError } from '../../apps/api/src/errors.js';

const apiRequire = createRequire(new URL('../../apps/api/package.json', import.meta.url));
const shared = apiRequire('@dafeiyu/shared') as typeof import('../../packages/shared/src/index.js');
const { CATEGORY_IDS, WORK_LICENSE_TYPES, isSafeHttpUrl, validateTrilingualCompleteness } = shared;

export const MANIFEST_VERSION = 1;
export const MAX_BATCH_ITEMS = 30;
export const MAX_IMAGE_BYTES = 16 * 1024 * 1024;
const MAX_SIDE = 16_384;
const BATCH_ID = /^[a-z0-9][a-z0-9-]{1,63}$/;
const ITEM_KEY = /^[a-z0-9][a-z0-9-]{0,63}$/;
const CHARACTER_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const DIGEST = /^[a-f0-9]{64}$/;
const ITEM_KEYS = [
  'key',
  'file',
  'name',
  'description',
  'commentary',
  'primaryCharacterId',
  'characterIds',
  'categoryId',
  'tags',
  'i18n',
  'origin',
  'submitter',
  'license',
  'kind',
  'sha256',
  'width',
  'height',
];
const LOCALES = ['en', 'ja'] as const;
const KINDS = ['owner-picks', 'blue-fish'] as const;

export class ContentImportError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status?: number,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

export type ImageInfo = {
  sha256: string;
  width: number;
  height: number;
  format: string;
  fileSize: number;
  isAnimated: boolean;
};
export type WorkRef = { id: string; slug: string; status: string };
export type CacheState = 'purged' | 'skipped' | 'failed';
export type InspectResult =
  | { state: 'none' }
  | { state: 'imported'; work: WorkRef }
  | { state: 'conflict'; work?: WorkRef; submissionId?: string; code?: string; message: string };

export type PreparedItem = {
  key: string;
  file: string;
  bytes: Buffer;
  sha256: string;
  width: number;
  height: number;
  fields: JsonObject;
  kind: (typeof KINDS)[number];
};
export type ItemIssue = { key: string; code: string; message: string };
export type ContentPlan = {
  manifestPath: string;
  manifestDir: string;
  batchId: string;
  manifestDigest: string;
  items: PreparedItem[];
};

export interface ImportStore {
  checkTaxonomy(item: PreparedItem): Promise<void>;
  batchDigest(batchId: string): Promise<string | null>;
  inspect(sha256: string, actorId: string): Promise<InspectResult>;
  bind(input: { batchId: string; manifestDigest: string; itemCount: number }): Promise<void>;
  publish(item: PreparedItem, actorId: string): Promise<WorkRef>;
  refresh(work: WorkRef): Promise<CacheState>;
}

export type PreflightItem = {
  key: string;
  file: string;
  sha256: string;
  width: number;
  height: number;
  actorId: string;
  state: 'ready' | 'imported' | 'conflict' | 'invalid';
  workId?: string;
  slug?: string;
  workStatus?: string;
  submissionId?: string;
  code?: string;
  message?: string;
};
export type PreflightReport = {
  ok: boolean;
  mode: 'dry-run';
  batchId: string;
  manifestDigest: string;
  counts: Record<string, number>;
  items: PreflightItem[];
  issues: ItemIssue[];
  next: { apply: string } | null;
};

export type ApplyItem = Omit<PreflightItem, 'state'> & {
  state: 'published' | 'skipped' | 'recovered' | 'failed' | 'conflict' | 'pending' | 'invalid';
  cache?: CacheState;
};
export type ApplyReport = {
  ok: boolean;
  mode: 'apply';
  batchId: string;
  manifestDigest: string;
  counts: Record<string, number>;
  items: ApplyItem[];
  issues: ItemIssue[];
  stoppedAt?: string;
  error?: { code: string; message: string };
  resume: { batchId: string; confirm: string; command: string } | null;
};

const stable = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object')
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stable((value as JsonObject)[key])}`)
      .join(',')}}`;
  return JSON.stringify(value) ?? 'null';
};
const digest = (value: unknown) => createHash('sha256').update(stable(value)).digest('hex');
const isObject = (value: unknown): value is JsonObject =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const inside = (root: string, path: string) => {
  const portion = relative(root, path);
  return portion !== '' && portion !== '..' && !portion.startsWith(`..${sep}`) && !isAbsolute(portion);
};
export const actorFor = (batchId: string, key: string) => `content-import:${batchId}:${key}`;
const workFields = (work: WorkRef) => ({ workId: work.id, slug: work.slug, workStatus: work.status });
const errorInfo = (error: unknown) =>
  error instanceof ContentImportError
    ? { code: error.code, message: error.message, status: error.status, details: error.details }
    : { code: 'import_failed', message: '操作失败；修正后可沿用同一批次和摘要重跑' };

function objectAt(value: unknown, path: string): JsonObject {
  if (!isObject(value)) throw new ContentImportError('invalid_manifest', `${path} 必须是对象`);
  return value;
}
function onlyKeys(value: JsonObject, allowed: readonly string[], path: string) {
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length) throw new ContentImportError('invalid_manifest', `${path} 含未知字段：${unknown.join(', ')}`);
}
function text(value: unknown, path: string, min: number, max: number) {
  if (typeof value !== 'string') throw new ContentImportError('invalid_manifest', `${path} 必须是字符串`);
  const result = value.trim();
  if (result.length < min || result.length > max)
    throw new ContentImportError('invalid_manifest', `${path} 长度须为 ${min}-${max}`);
  return result;
}
function optionalText(value: unknown, path: string, max: number) {
  if (value === undefined) return undefined;
  return text(value, path, 0, max);
}
function optionalUrl(value: unknown, path: string) {
  const result = optionalText(value, path, 500);
  if (result && !isSafeHttpUrl(result))
    throw new ContentImportError('invalid_manifest', `${path} 必须是 HTTP 或 HTTPS 链接`);
  return result;
}
function optionalInteger(value: unknown, path: string, max: number) {
  if (value === undefined) return undefined;
  if (!Number.isInteger(value) || Number(value) < 1 || Number(value) > max)
    throw new ContentImportError('invalid_manifest', `${path} 必须是 1-${max} 的整数`);
  return Number(value);
}

/** 清单声明的批次必须与命令行一致，避免把不同来源的条目混进同一批次。 */
export async function buildPlan(input: {
  manifestPath: string;
  batchId: string;
  inspect?: (bytes: Buffer) => Promise<ImageInfo>;
}) {
  if (!BATCH_ID.test(input.batchId))
    throw new ContentImportError('invalid_batch', '批次 ID 须为 2-64 位小写字母、数字或连字符');
  const manifestPath = resolve(input.manifestPath);
  let rawText: string;
  try {
    rawText = await readFile(manifestPath, 'utf8');
  } catch {
    throw new ContentImportError('manifest_unreadable', '无法读取清单文件');
  }
  let manifest: JsonObject;
  try {
    manifest = objectAt(JSON.parse(rawText), 'manifest');
  } catch (error) {
    if (error instanceof ContentImportError) throw error;
    throw new ContentImportError('manifest_invalid', '清单不是有效的 JSON 对象');
  }
  onlyKeys(manifest, ['version', 'batchId', 'defaults', 'items', 'description', '$schema'], 'manifest');
  if (manifest.version !== MANIFEST_VERSION)
    throw new ContentImportError('manifest_version', `仅支持清单版本 ${MANIFEST_VERSION}`);
  if (manifest.batchId !== input.batchId)
    throw new ContentImportError('batch_mismatch', '清单的 batchId 与 --batch 不一致');
  if (!Array.isArray(manifest.items) || !manifest.items.length)
    throw new ContentImportError('invalid_manifest', 'items 必须是非空数组');
  if (manifest.items.length > MAX_BATCH_ITEMS)
    throw new ContentImportError('batch_too_large', `每批最多 ${MAX_BATCH_ITEMS} 项`);
  const defaults = manifest.defaults === undefined ? {} : objectAt(manifest.defaults, 'defaults');
  onlyKeys(defaults, ['origin', 'submitter', 'license'], 'defaults');
  for (const field of ['origin', 'submitter', 'license'] as const)
    if (defaults[field] !== undefined) objectAt(defaults[field], `defaults.${field}`);

  const keys = new Set<string>();
  const files = new Set<string>();
  for (const [index, raw] of manifest.items.entries()) {
    const item = objectAt(raw, `items[${index}]`);
    const key = typeof item.key === 'string' && item.key ? item.key : `#${index + 1}`;
    if (keys.has(key)) throw new ContentImportError('duplicate_key', `条目 key 重复：${key}`);
    keys.add(key);
    const file = typeof item.file === 'string' ? item.file.replace(/\\/g, '/') : '';
    if (file && files.has(file)) throw new ContentImportError('duplicate_file', `图像路径重复：${file}`);
    if (file) files.add(file);
  }

  const manifestDir = await realpath(dirname(manifestPath));
  const inspect =
    input.inspect ??
    (async (bytes: Buffer) => (await import('../../apps/api/src/services/image.js')).inspectImage(bytes));
  const items: PreparedItem[] = [];
  const issues: ItemIssue[] = [];
  for (const [index, raw] of manifest.items.entries()) {
    const key =
      typeof (raw as JsonObject)?.key === 'string' && (raw as JsonObject).key
        ? String((raw as JsonObject).key)
        : `#${index + 1}`;
    try {
      items.push(await prepareItem({ raw, index, root: manifestDir, defaults, inspect }));
    } catch (error) {
      const info = errorInfo(error);
      issues.push({ key, code: info.code, message: info.message });
    }
  }
  const seen = new Map<string, string>();
  for (const item of items) {
    const prior = seen.get(item.sha256);
    if (prior) throw new ContentImportError('duplicate_image', `图像摘要重复：${prior} 与 ${item.key}`);
    seen.set(item.sha256, item.key);
  }
  const manifestDigest = digest({
    version: MANIFEST_VERSION,
    batchId: manifest.batchId,
    defaults: manifest.defaults ?? null,
    items: manifest.items,
    images: items.map((item) => ({ key: item.key, sha256: item.sha256, width: item.width, height: item.height })),
  });
  return {
    plan: { manifestPath, manifestDir, batchId: input.batchId, manifestDigest, items } satisfies ContentPlan,
    issues,
  };
}

async function prepareItem(input: {
  raw: unknown;
  index: number;
  root: string;
  defaults: JsonObject;
  inspect: (bytes: Buffer) => Promise<ImageInfo>;
}) {
  const path = `items[${input.index}]`;
  const item = objectAt(input.raw, path);
  onlyKeys(item, ITEM_KEYS, path);
  const key = text(item.key, `${path}.key`, 1, 64);
  if (!ITEM_KEY.test(key)) throw new ContentImportError('invalid_key', `${path}.key 须为小写字母、数字或连字符`);
  const file = text(item.file, `${path}.file`, 1, 500).replace(/\\/g, '/');
  const imagePath = await imageWithin(input.root, file);
  const size = (await stat(imagePath)).size;
  if (size > MAX_IMAGE_BYTES) throw new ContentImportError('image_too_large', `${file} 超过 16 MiB`);
  let bytes: Buffer;
  try {
    bytes = await readFile(imagePath);
  } catch {
    throw new ContentImportError('image_unreadable', `无法读取图像 ${file}`);
  }
  let image: ImageInfo;
  try {
    image = await input.inspect(bytes);
  } catch (error) {
    if (error instanceof ApiError) throw new ContentImportError(error.code, error.message);
    throw new ContentImportError('invalid_image', `无法解析图像 ${file}`);
  }
  if (
    !DIGEST.test(image.sha256) ||
    !Number.isInteger(image.width) ||
    !Number.isInteger(image.height) ||
    image.width < 1 ||
    image.height < 1
  ) {
    throw new ContentImportError('invalid_image', `图像信息无效：${file}`);
  }
  if (image.width > MAX_SIDE || image.height > MAX_SIDE)
    throw new ContentImportError('image_too_large', `${file} 边长超过 ${MAX_SIDE}`);
  const expectedSha = optionalText(item.sha256, `${path}.sha256`, 64);
  if (expectedSha && (!DIGEST.test(expectedSha) || expectedSha !== image.sha256))
    throw new ContentImportError('sha256_mismatch', `${file} 摘要与清单不符`);
  const expectedWidth = optionalInteger(item.width, `${path}.width`, MAX_SIDE);
  const expectedHeight = optionalInteger(item.height, `${path}.height`, MAX_SIDE);
  if ((expectedWidth === undefined) !== (expectedHeight === undefined))
    throw new ContentImportError('invalid_manifest', `${path} 的 width 与 height 须同时提供`);
  if (expectedWidth !== undefined && (expectedWidth !== image.width || expectedHeight !== image.height))
    throw new ContentImportError('dimensions_mismatch', `${file} 尺寸与清单不符`);

  const name = text(item.name, `${path}.name`, 1, 200);
  const description = text(item.description, `${path}.description`, 1, 2000);
  const commentary = optionalText(item.commentary, `${path}.commentary`, 2000) ?? '';
  const primaryCharacterId = text(item.primaryCharacterId, `${path}.primaryCharacterId`, 1, 64);
  if (!CHARACTER_ID.test(primaryCharacterId))
    throw new ContentImportError('invalid_character', `${path}.primaryCharacterId 无效`);
  const characterIds =
    item.characterIds === undefined
      ? [primaryCharacterId]
      : validateCharacterIds(item.characterIds, primaryCharacterId, `${path}.characterIds`);
  const categoryId = text(item.categoryId, `${path}.categoryId`, 1, 20);
  if (!(CATEGORY_IDS as readonly string[]).includes(categoryId))
    throw new ContentImportError('invalid_category', `${path}.categoryId 不是可用分类`);
  const tags = validateTags(item.tags, `${path}.tags`);
  const kindValue = item.kind === undefined ? 'owner-picks' : text(item.kind, `${path}.kind`, 1, 20);
  if (!(KINDS as readonly string[]).includes(kindValue))
    throw new ContentImportError('invalid_kind', `${path}.kind 只能是 owner-picks 或 blue-fish`);
  const kind = kindValue as (typeof KINDS)[number];

  const i18n = objectAt(item.i18n, `${path}.i18n`);
  onlyKeys(i18n, LOCALES, `${path}.i18n`);
  const translations: JsonObject = {};
  for (const locale of LOCALES) {
    const translation = objectAt(i18n[locale], `${path}.i18n.${locale}`);
    onlyKeys(translation, ['name', 'description', 'commentary'], `${path}.i18n.${locale}`);
    translations[locale] = {
      name: optionalText(translation.name, `${path}.i18n.${locale}.name`, 2500) ?? '',
      description: optionalText(translation.description, `${path}.i18n.${locale}.description`, 2500) ?? '',
      ...(translation.commentary !== undefined && {
        commentary: text(translation.commentary, `${path}.i18n.${locale}.commentary`, 0, 2500),
      }),
    };
  }
  const checked = validateTrilingualCompleteness({ name, description, commentary, i18n: translations });
  if (!checked.success) {
    const issue = checked.error.issues[0];
    if (!issue) throw new ContentImportError('invalid_translations', '三语校验失败，请检查清单中的标题和说明');
    throw new ContentImportError('invalid_translations', `三语校验失败：${issue.path.join('.')} ${issue.message}`);
  }

  const merge = (field: 'origin' | 'submitter' | 'license') => {
    const fallback = input.defaults[field] === undefined ? {} : objectAt(input.defaults[field], `defaults.${field}`);
    const own = item[field] === undefined ? {} : objectAt(item[field], `${path}.${field}`);
    return { ...fallback, ...own };
  };
  const origin = validateOrigin(merge('origin'), `${path}.origin`);
  const submitter = validateSubmitter(merge('submitter'), `${path}.submitter`);
  const license = validateLicense(merge('license'), `${path}.license`);
  const fields: JsonObject = {
    name: checked.data.name,
    description: checked.data.description,
    commentary: checked.data.commentary,
    primaryCharacterId,
    characterIds,
    categoryId,
    tags,
    i18n: checked.data.i18n,
    origin,
    submitter,
    license,
  };
  return {
    key,
    file,
    bytes,
    sha256: image.sha256,
    width: image.width,
    height: image.height,
    fields,
    kind,
  } satisfies PreparedItem;
}

async function imageWithin(root: string, file: string) {
  if (!file || file.length > 500 || file.includes('\0') || isAbsolute(file) || /^[a-zA-Z]:/.test(file))
    throw new ContentImportError('image_outside', `图像路径无效：${file}`);
  const parts = file.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..' || /[<>:"|?*\\\p{Cc}]/u.test(part)))
    throw new ContentImportError('image_outside', `图像路径须位于清单目录内：${file}`);
  let current = root;
  for (const part of parts) {
    current = join(current, part);
    let info;
    try {
      info = await lstat(current);
    } catch {
      throw new ContentImportError('image_missing', `图像不存在：${file}`);
    }
    if (info.isSymbolicLink()) throw new ContentImportError('image_symlink', `图像路径不得包含符号链接：${file}`);
  }
  let real: string;
  try {
    real = await realpath(current);
  } catch {
    throw new ContentImportError('image_missing', `图像不存在：${file}`);
  }
  if (!inside(root, real)) throw new ContentImportError('image_outside', `图像路径须位于清单目录内：${file}`);
  let info;
  try {
    info = await stat(real);
  } catch {
    throw new ContentImportError('image_unreadable', `无法读取图像 ${file}`);
  }
  if (!info.isFile()) throw new ContentImportError('image_unreadable', `图像不是普通文件：${file}`);
  return real;
}

function validateCharacterIds(value: unknown, primary: string, path: string) {
  if (!Array.isArray(value) || !value.length || value.length > 24)
    throw new ContentImportError('invalid_character', `${path} 须为 1-24 个角色`);
  const ids = [
    ...new Set(
      value.map((id, index) => {
        const result = text(id, `${path}[${index}]`, 1, 64);
        if (!CHARACTER_ID.test(result)) throw new ContentImportError('invalid_character', `${path}[${index}] 无效`);
        return result;
      }),
    ),
  ];
  if (ids.length !== value.length) throw new ContentImportError('invalid_character', `${path} 含重复角色`);
  if (!ids.includes(primary)) throw new ContentImportError('invalid_character', `${path} 必须包含主角色`);
  return ids;
}
function validateTags(value: unknown, path: string) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 20)
    throw new ContentImportError('invalid_tags', `${path} 最多 20 个标签`);
  return [...new Set(value.map((tag, index) => text(tag, `${path}[${index}]`, 1, 40)))];
}
function validateOrigin(value: JsonObject, path: string) {
  onlyKeys(value, ['type', 'author', 'sourceUrl', 'issueUrl', 'note'], path);
  const type = text(value.type, `${path}.type`, 1, 50);
  const result: JsonObject = { type };
  for (const field of ['author', 'note'] as const) {
    const item = optionalText(value[field], `${path}.${field}`, field === 'author' ? 120 : 2000);
    if (item) result[field] = item;
  }
  for (const field of ['sourceUrl', 'issueUrl'] as const) {
    const item = optionalUrl(value[field], `${path}.${field}`);
    if (item) result[field] = item;
  }
  return result;
}
function validateSubmitter(value: JsonObject, path: string) {
  onlyKeys(value, ['credit', 'name', 'url', 'github'], path);
  const credit = text(value.credit, `${path}.credit`, 1, 20);
  if (credit !== 'named' && credit !== 'anonymous')
    throw new ContentImportError('invalid_credit', `${path}.credit 只能是 named 或 anonymous`);
  const name = optionalText(value.name, `${path}.name`, 120);
  const url = optionalUrl(value.url, `${path}.url`);
  const github = optionalText(value.github, `${path}.github`, 100);
  if (credit === 'named' && !name) throw new ContentImportError('invalid_credit', `${path}.name 为必填`);
  if (credit === 'anonymous' && (name || url || github))
    throw new ContentImportError('invalid_credit', `${path} 匿名时不得填写署名信息`);
  return { credit, ...(name && { name }), ...(url && { url }), ...(github && { github }) };
}
function validateLicense(value: JsonObject, path: string) {
  onlyKeys(value, ['type', 'note', 'url'], path);
  const type = text(value.type, `${path}.type`, 1, 40);
  if (!(WORK_LICENSE_TYPES as readonly string[]).includes(type))
    throw new ContentImportError('invalid_license', `${path}.type 不是支持的授权类型`);
  const note = optionalText(value.note, `${path}.note`, 2000);
  const url = optionalUrl(value.url, `${path}.url`);
  return { type, ...(note && { note }), ...(url && { url }) };
}

export async function preflightPlan(
  plan: ContentPlan,
  issues: ItemIssue[],
  store: ImportStore,
): Promise<PreflightReport> {
  const bound = await store.batchDigest(plan.batchId);
  if (bound && bound !== plan.manifestDigest)
    throw new ContentImportError(
      'batch_manifest_mismatch',
      '该批次已绑定其他清单摘要，请换用新批次或还原清单',
      undefined,
      { batchId: plan.batchId, boundDigest: bound, manifestDigest: plan.manifestDigest },
    );
  const items: PreflightItem[] = [];
  for (const item of plan.items) {
    const actorId = actorFor(plan.batchId, item.key);
    const base = {
      key: item.key,
      file: item.file,
      sha256: item.sha256,
      width: item.width,
      height: item.height,
      actorId,
    };
    const existing = await store.inspect(item.sha256, actorId);
    if (existing.state === 'conflict') {
      items.push({
        ...base,
        state: 'conflict',
        ...(existing.work && workFields(existing.work)),
        ...(existing.submissionId && { submissionId: existing.submissionId }),
        code: existing.code ?? 'duplicate_work',
        message: existing.message,
      });
      continue;
    }
    if (existing.state === 'imported') {
      items.push({ ...base, state: 'imported', ...workFields(existing.work), code: 'already_imported' });
      continue;
    }
    try {
      await store.checkTaxonomy(item);
      items.push({ ...base, state: 'ready' });
    } catch (error) {
      const info = errorInfo(error);
      items.push({ ...base, state: 'invalid', code: info.code, message: info.message });
    }
  }
  const counts = countPreflight(items, issues);
  const ok = !issues.length && items.every((item) => item.state === 'ready' || item.state === 'imported');
  return {
    ok,
    mode: 'dry-run',
    batchId: plan.batchId,
    manifestDigest: plan.manifestDigest,
    counts,
    items,
    issues,
    next: ok ? { apply: applyCommand(plan) } : null,
  };
}

export async function applyPlan(
  plan: ContentPlan,
  issues: ItemIssue[],
  store: ImportStore,
  confirm: string,
): Promise<ApplyReport> {
  if (issues.length)
    throw new ContentImportError('invalid_manifest', `清单有 ${issues.length} 项未通过预检，拒绝写入`, undefined, {
      issues,
    });
  if (confirm.trim().toLowerCase() !== plan.manifestDigest)
    throw new ContentImportError('confirm_mismatch', '--confirm 与预检摘要不一致，请先运行只读预检', undefined, {
      expected: plan.manifestDigest,
    });
  const pre = new Map<string, InspectResult>();
  for (const item of plan.items) {
    const existing = await store.inspect(item.sha256, actorFor(plan.batchId, item.key));
    if (existing.state === 'conflict') {
      return failedPlan(
        plan,
        issues,
        item.key,
        'conflict',
        existing.code ?? 'duplicate_work',
        existing.message,
        existing.work,
        existing.submissionId,
      );
    }
    if (existing.state === 'none') {
      try {
        await store.checkTaxonomy(item);
      } catch (error) {
        const info = errorInfo(error);
        return failedPlan(plan, issues, item.key, 'invalid', info.code, info.message);
      }
    }
    pre.set(item.key, existing);
  }
  try {
    await store.bind({ batchId: plan.batchId, manifestDigest: plan.manifestDigest, itemCount: plan.items.length });
  } catch (error) {
    const info = errorInfo(error);
    return failedPlan(plan, issues, undefined, 'pending', info.code, info.message);
  }

  const results = new Map<string, ApplyItem>();
  let stopped: string | undefined;
  let failure: { code: string; message: string } | undefined;
  for (const item of plan.items) {
    const actorId = actorFor(plan.batchId, item.key);
    const base = {
      key: item.key,
      file: item.file,
      sha256: item.sha256,
      width: item.width,
      height: item.height,
      actorId,
    };
    if (stopped) {
      results.set(item.key, { ...base, state: 'pending' });
      continue;
    }
    const existing = pre.get(item.key)!;
    if (existing.state === 'imported') {
      results.set(item.key, {
        ...base,
        ...workFields(existing.work),
        state: 'skipped',
        code: 'already_imported',
        cache: await safeRefresh(store, existing.work),
      });
      continue;
    }
    try {
      const work = await store.publish(item, actorId);
      results.set(item.key, {
        ...base,
        ...workFields(work),
        state: 'published',
        cache: await safeRefresh(store, work),
      });
    } catch (error) {
      const after = await store.inspect(item.sha256, actorId);
      if (after.state === 'imported') {
        results.set(item.key, {
          ...base,
          ...workFields(after.work),
          state: 'recovered',
          code: 'committed_before_failure',
          cache: await safeRefresh(store, after.work),
        });
        continue;
      }
      const info = errorInfo(error);
      if (after.state === 'conflict') {
        results.set(item.key, {
          ...base,
          ...(after.work && workFields(after.work)),
          ...(after.submissionId && { submissionId: after.submissionId }),
          state: 'conflict',
          code: after.code ?? 'duplicate_work',
          message: after.message,
        });
      } else {
        results.set(item.key, { ...base, state: 'failed', code: info.code, message: info.message });
        failure = { code: info.code, message: info.message };
      }
      stopped = item.key;
    }
  }
  const items = plan.items.map((item) => results.get(item.key)!);
  const counts = countApply(items, issues);
  const ok = !issues.length && items.every((item) => ['published', 'skipped', 'recovered'].includes(item.state));
  return {
    ok,
    mode: 'apply',
    batchId: plan.batchId,
    manifestDigest: plan.manifestDigest,
    counts,
    items,
    issues,
    ...(stopped && { stoppedAt: stopped }),
    ...(failure && { error: failure }),
    resume: ok ? null : resumeFor(plan),
  };
}

function failedPlan(
  plan: ContentPlan,
  issues: ItemIssue[],
  stoppedAt: string | undefined,
  state: 'conflict' | 'invalid' | 'pending',
  code: string,
  message: string,
  work?: WorkRef,
  submissionId?: string,
): ApplyReport {
  const items: ApplyItem[] = plan.items.map((item) => ({
    key: item.key,
    file: item.file,
    sha256: item.sha256,
    width: item.width,
    height: item.height,
    actorId: actorFor(plan.batchId, item.key),
    state: item.key === stoppedAt ? state : ('pending' as const),
    ...(item.key === stoppedAt && work && workFields(work)),
    ...(item.key === stoppedAt && submissionId && { submissionId }),
    code: item.key === stoppedAt ? code : undefined,
    message: item.key === stoppedAt ? message : undefined,
  }));
  return {
    ok: false,
    mode: 'apply',
    batchId: plan.batchId,
    manifestDigest: plan.manifestDigest,
    counts: countApply(items, issues),
    items,
    issues,
    ...(stoppedAt && { stoppedAt }),
    error: { code, message },
    resume: resumeFor(plan),
  };
}

async function safeRefresh(store: ImportStore, work: WorkRef): Promise<CacheState> {
  try {
    return await store.refresh(work);
  } catch {
    return 'failed';
  }
}

function countPreflight(items: PreflightItem[], issues: ItemIssue[]) {
  const counts: Record<string, number> = {
    total: items.length + issues.length,
    ready: 0,
    imported: 0,
    conflict: 0,
    invalid: issues.length,
  };
  for (const item of items) counts[item.state] = (counts[item.state] ?? 0) + 1;
  return counts;
}
function countApply(items: ApplyItem[], issues: ItemIssue[]) {
  const counts: Record<string, number> = {
    total: items.length + issues.length,
    published: 0,
    skipped: 0,
    recovered: 0,
    failed: 0,
    conflict: 0,
    pending: 0,
    invalid: issues.length,
  };
  for (const item of items) counts[item.state] = (counts[item.state] ?? 0) + 1;
  return counts;
}

const usage = `批量收录（默认只读预检）
  pnpm --filter @dafeiyu/api exec tsx --conditions=development ../../scripts/content/import.ts \\
    --manifest <清单.json> --batch <批次ID> [--apply --confirm <预检摘要>] [--purge-cache] [--report <报告.json>]
  批次 ID 与清单 batchId 必须一致；--apply 必须携带只读预检输出的 manifestDigest。`;

export type ParsedArgs =
  | { help: true }
  | {
      help: false;
      manifest: string;
      batch: string;
      apply: boolean;
      confirm?: string;
      report?: string;
      purgeCache: boolean;
    };
export function parseArgs(argv: string[]): ParsedArgs {
  const values = new Map<string, string | boolean>();
  const valueFlags = new Set(['manifest', 'batch', 'confirm', 'report']);
  const booleanFlags = new Set(['apply', 'dry-run', 'purge-cache', 'help']);
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]!;
    if (!arg.startsWith('--')) throw new ContentImportError('invalid_arguments', `未知参数：${arg}\n${usage}`);
    const [name, inline] = arg.slice(2).split('=', 2) as [string, string | undefined];
    if (!valueFlags.has(name) && !booleanFlags.has(name))
      throw new ContentImportError('invalid_arguments', `未知参数：--${name}\n${usage}`);
    if (values.has(name)) throw new ContentImportError('invalid_arguments', `参数重复：--${name}`);
    if (booleanFlags.has(name)) {
      if (inline !== undefined) throw new ContentImportError('invalid_arguments', `--${name} 不接受值`);
      values.set(name, true);
    } else {
      const value = inline ?? argv[++index];
      if (!value || value.startsWith('--')) throw new ContentImportError('invalid_arguments', `--${name} 缺少值`);
      values.set(name, value);
    }
  }
  const help = values.has('help');
  if (help) return { help: true } as const;
  const apply = values.has('apply');
  if (apply && values.has('dry-run'))
    throw new ContentImportError('invalid_arguments', '--apply 与 --dry-run 不能同时使用');
  if (!apply && values.has('confirm'))
    throw new ContentImportError('invalid_arguments', '--confirm 只在 --apply 时使用');
  if (!apply && values.has('purge-cache'))
    throw new ContentImportError('invalid_arguments', '--purge-cache 只在 --apply 时使用');
  const manifest = values.get('manifest');
  const batch = values.get('batch');
  if (typeof manifest !== 'string' || typeof batch !== 'string')
    throw new ContentImportError('invalid_arguments', `缺少 --manifest 或 --batch\n${usage}`);
  if (apply && typeof values.get('confirm') !== 'string')
    throw new ContentImportError('invalid_arguments', `--apply 必须提供 --confirm\n${usage}`);
  return {
    help: false,
    manifest,
    batch,
    apply,
    confirm: values.get('confirm') as string | undefined,
    report: values.get('report') as string | undefined,
    purgeCache: values.has('purge-cache'),
  } as const;
}

function applyCommand(plan: ContentPlan) {
  return `pnpm --filter @dafeiyu/api exec tsx --conditions=development ../../scripts/content/import.ts --manifest "${plan.manifestPath}" --batch ${plan.batchId} --apply --confirm ${plan.manifestDigest}`;
}
function resumeFor(plan: ContentPlan) {
  return { batchId: plan.batchId, confirm: plan.manifestDigest, command: applyCommand(plan) };
}

const noopFeishu = { enqueue: async () => '', sendPending: async () => false, notify: async () => false };
const noopIndexNow = {
  status: () => ({ state: 'unavailable' as const, lastFailure: null }),
  submitPaths: async () => [],
};

export async function createStore(
  db: Database,
  config: Config | undefined,
  purgeCache: boolean,
  storage?: PublishDeps['r2'],
): Promise<ImportStore> {
  // Dependencies resolve from apps/api, matching the CLI's --conditions=development entry.
  const { and, desc, eq, sql } = apiRequire('drizzle-orm');
  const schema = await import('../../apps/api/src/db/schema.js');
  const { auditEvents, submissions, works } = schema;
  const { resolveTaxonomy, publishWorkDirect, purgeWorkCaches } =
    await import('../../apps/api/src/services/publish.js');
  const { writeAudit } = await import('../../apps/api/src/services/audit.js');
  let deps: PublishDeps | undefined;
  let cloudflare:
    ReturnType<(typeof import('../../apps/api/src/services/cloudflare.js'))['createCloudflare']> | undefined;
  if (config) {
    const [{ createR2 }, { createCloudflare }] = await Promise.all([
      import('../../apps/api/src/services/r2.js'),
      import('../../apps/api/src/services/cloudflare.js'),
    ]);
    cloudflare = createCloudflare(config);
    deps = {
      db,
      config,
      r2: storage ?? createR2(config),
      cloudflare,
      feishu: noopFeishu as unknown as PublishDeps['feishu'],
      indexnow: noopIndexNow as unknown as PublishDeps['indexnow'],
    };
  }
  const taxonomies = new Set<string>();
  const mapError = (error: unknown) =>
    error instanceof ApiError ? new ContentImportError(error.code, error.message, error.status, error.details) : error;
  return {
    async checkTaxonomy(item) {
      const primary = String(item.fields.primaryCharacterId);
      const ids = item.fields.characterIds as string[];
      const category = String(item.fields.categoryId);
      const key = `${primary}|${ids.join(',')}|${category}`;
      if (taxonomies.has(key)) return;
      try {
        await db.transaction(async (tx) => resolveTaxonomy(tx, primary, ids, category), { accessMode: 'read only' });
        taxonomies.add(key);
      } catch (error) {
        throw mapError(error);
      }
    },
    async batchDigest(batchId) {
      const [row] = await db
        .select({ diff: auditEvents.diff })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.entityType, 'content-import'),
            eq(auditEvents.entityId, batchId),
            eq(auditEvents.action, 'manifest'),
          ),
        )
        .orderBy(desc(auditEvents.createdAt))
        .limit(1);
      if (!row) return null;
      return typeof row.diff.manifestDigest === 'string' ? row.diff.manifestDigest : 'invalid';
    },
    async inspect(sha256, actorId) {
      const [work] = await db
        .select({ id: works.id, slug: works.slug, status: works.status })
        .from(works)
        .where(eq(works.sha256, sha256))
        .limit(1);
      if (!work) {
        const [queued] = await db
          .select({ id: submissions.id })
          .from(submissions)
          .where(eq(submissions.sha256, sha256))
          .limit(1);
        return queued
          ? {
              state: 'conflict',
              submissionId: queued.id,
              code: 'duplicate_submission',
              message: '同图已有投稿记录，请先在投稿审核中处理',
            }
          : { state: 'none' };
      }
      const [audit] = await db
        .select({ id: auditEvents.id })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.entityType, 'work'),
            eq(auditEvents.entityId, work.id),
            eq(auditEvents.action, 'publish'),
            eq(auditEvents.actorId, actorId),
          ),
        )
        .limit(1);
      return audit
        ? { state: 'imported', work }
        : { state: 'conflict', work, message: '该图已由其他批次或人工收录，不自动认领' };
    },
    async bind(input) {
      try {
        await db.transaction(async (tx) => {
          await tx.execute(
            sql`select pg_advisory_xact_lock(hashtextextended(${`content-import:${input.batchId}`}, 0))`,
          );
          const [row] = await tx
            .select({ diff: auditEvents.diff })
            .from(auditEvents)
            .where(
              and(
                eq(auditEvents.entityType, 'content-import'),
                eq(auditEvents.entityId, input.batchId),
                eq(auditEvents.action, 'manifest'),
              ),
            )
            .orderBy(desc(auditEvents.createdAt))
            .limit(1);
          const bound = row
            ? typeof row.diff.manifestDigest === 'string'
              ? row.diff.manifestDigest
              : 'invalid'
            : null;
          if (bound && bound !== input.manifestDigest)
            throw new ContentImportError(
              'batch_manifest_mismatch',
              '该批次已绑定其他清单摘要，请换用新批次或还原清单',
              undefined,
              { batchId: input.batchId, boundDigest: bound, manifestDigest: input.manifestDigest },
            );
          if (!bound)
            await writeAudit(tx, {
              actorType: 'system',
              actorId: 'content-import',
              entityType: 'content-import',
              entityId: input.batchId,
              action: 'manifest',
              diff: {
                manifestVersion: MANIFEST_VERSION,
                manifestDigest: input.manifestDigest,
                itemCount: input.itemCount,
              },
            });
        });
      } catch (error) {
        throw error instanceof ContentImportError ? error : mapError(error);
      }
    },
    async publish(item, actorId) {
      if (!deps) throw new ContentImportError('read_only', '只读预检不发布作品');
      try {
        const work = await publishWorkDirect(
          deps,
          { bytes: item.bytes, fields: item.fields, kind: item.kind, channel: 'manual', deferCachePurge: true },
          { actorType: 'system', actorId },
        );
        return { id: work.id, slug: work.slug, status: work.status };
      } catch (error) {
        throw mapError(error);
      }
    },
    async refresh(work) {
      if (!purgeCache || !deps || !cloudflare) return 'skipped';
      const [row] = await db.select().from(works).where(eq(works.id, work.id)).limit(1);
      if (!row) return 'skipped';
      try {
        await purgeWorkCaches(deps, row);
      } catch {
        return 'failed';
      }
      const state = cloudflare.status().state;
      return state === 'failed' ? 'failed' : state === 'unavailable' ? 'skipped' : 'purged';
    },
  };
}

function resolveInput(path: string) {
  // pnpm --filter runs the CLI from apps/api. Keep manifest and report paths repo-relative unless absolute.
  return isAbsolute(path) ? resolve(path) : resolve(dirname(fileURLToPath(import.meta.url)), '../..', path);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(usage);
    return;
  }
  const manifestPath = resolveInput(args.manifest);
  const reportPath = args.report ? resolveInput(args.report) : undefined;
  if (reportPath && reportPath === manifestPath)
    throw new ContentImportError('invalid_arguments', '报告路径不能覆盖清单');
  const { plan, issues } = await buildPlan({ manifestPath, batchId: args.batch });
  if (args.apply && issues.length)
    throw new ContentImportError('invalid_manifest', `清单有 ${issues.length} 项未通过预检，拒绝写入`, undefined, {
      issues,
    });

  let config: Config | undefined;
  if (args.apply) {
    try {
      config = (await import('../../apps/api/src/config.js')).loadConfig();
    } catch (error) {
      throw new ContentImportError('config_unavailable', error instanceof Error ? error.message : '环境变量不完整');
    }
  }
  const databaseUrl = config?.DATABASE_URL ?? process.env.DATABASE_URL;
  if (!databaseUrl) throw new ContentImportError('database_unavailable', '缺少 DATABASE_URL');
  const { createDb } = await import('../../apps/api/src/db/client.js');
  const connection = createDb(databaseUrl);
  let output: Awaited<ReturnType<typeof open>> | undefined;
  try {
    if (reportPath) {
      await mkdir(dirname(reportPath), { recursive: true });
      output = await open(reportPath, 'wx', 0o600).catch(() => {
        throw new ContentImportError('report_unavailable', '无法新建报告文件，请使用未占用的可写路径');
      });
    }
    const store = await createStore(connection.db, config, args.purgeCache);
    const report = args.apply
      ? await applyPlan(plan, issues, store, args.confirm!)
      : await preflightPlan(plan, issues, store);
    const json = `${JSON.stringify(report, null, 2)}\n`;
    console.log(json.trimEnd());
    if (output) await output.writeFile(json, 'utf8');
    if (!report.ok) process.exitCode = 1;
  } finally {
    await output?.close();
    await connection.close();
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    const info = errorInfo(error);
    console.log(
      JSON.stringify({ ok: false, mode: process.argv.includes('--apply') ? 'apply' : 'dry-run', error: info }, null, 2),
    );
    process.exitCode = 1;
  });
}
