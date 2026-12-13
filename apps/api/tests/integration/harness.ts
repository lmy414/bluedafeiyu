import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import postgres from 'postgres';
import sharp from 'sharp';
import { loadConfig } from '../../src/config.js';
import type { Config } from '../../src/config.js';
import { createDb } from '../../src/db/client.js';
import type { Database } from '../../src/db/client.js';
import { categories, characters } from '../../src/db/schema.js';
import type { JsonObject } from '../../src/db/schema.js';
import { createCloudflare } from '../../src/services/cloudflare.js';
import { createFeishu } from '../../src/services/feishu.js';
import { createIndexNow } from '../../src/services/indexnow.js';
import { createPublisher } from '../../src/services/publish.js';
import type { PublishDeps } from '../../src/services/publish.js';
import type { R2Service } from '../../src/services/r2.js';

export const TEST_DATABASE_NAME = 'dafeiyu_test';
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost']);
const RUN_COMMAND = 'pnpm --filter @dafeiyu/api exec tsx --conditions=development --test tests/integration/*.test.ts';

const migrationDirectory = fileURLToPath(new URL('../../drizzle/', import.meta.url));

type Journal = { entries: Array<{ tag: string }> };
type StoredObject = { body: Buffer; contentType: string; cacheControl?: string };

export type ExternalCall = { url: string; method: string; body: unknown };

export type TestHarness = {
  schema: string;
  extensionSchema: string;
  migrationTags: string[];
  db: Database;
  config: Config;
  close: () => Promise<void>;
};

export type TestContext = {
  config: Config;
  r2: MemoryR2;
  external: ExternalCall[];
  deps: PublishDeps;
  publisher: ReturnType<typeof createPublisher>;
};

/** 只接受本机独立测试库。错误信息不回显连接串，避免泄露凭证。 */
export function assertSafeTestDatabaseUrl(value: string | undefined): string {
  if (!value?.trim()) {
    throw new Error(
      [
        '缺少 TEST_DATABASE_URL，数据库集成测试不会跳过。',
        '只接受 127.0.0.1 或 localhost 上的独立 dafeiyu_test 数据库；不会读取 DATABASE_URL。',
        '示例：$env:TEST_DATABASE_URL="postgres://user:password@127.0.0.1:5432/dafeiyu_test"',
        `运行：${RUN_COMMAND}`,
      ].join('\n'),
    );
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('TEST_DATABASE_URL 不是有效的 PostgreSQL 连接串。');
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new Error('TEST_DATABASE_URL 必须使用 postgres:// 或 postgresql:// 协议。');
  }
  if (!LOOPBACK_HOSTS.has(url.hostname)) {
    throw new Error('TEST_DATABASE_URL 只允许 127.0.0.1 或 localhost，拒绝远程与生产主机。');
  }
  if (url.search || url.hash) throw new Error('TEST_DATABASE_URL 不接受额外参数或片段。');
  let database: string;
  try {
    database = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
  } catch {
    throw new Error('TEST_DATABASE_URL 的数据库名无法解析。');
  }
  if (database !== TEST_DATABASE_NAME) {
    throw new Error(`TEST_DATABASE_URL 必须指向独立测试库 ${TEST_DATABASE_NAME}，拒绝其他数据库。`);
  }
  return url.href;
}

function quoteIdentifier(value: string): string {
  return `"${value.replaceAll('"', '""')}"`;
}

function withSearchPath(databaseUrl: string, schema: string, extensionSchema: string): string {
  const url = new URL(databaseUrl);
  url.searchParams.set('options', `-c search_path=${schema},${extensionSchema}`);
  return url.href;
}

function newSchemaName(): string {
  return `dafeiyu_it_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`;
}

function uniqueViolation(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; current !== null && current !== undefined && depth < 5; depth += 1) {
    if (typeof current === 'object' && 'code' in current && (current as { code?: unknown }).code === '23505')
      return true;
    current = current instanceof Error ? current.cause : undefined;
  }
  return false;
}

export { uniqueViolation };

export function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

async function readJournal(): Promise<Journal> {
  return JSON.parse(await readFile(join(migrationDirectory, 'meta', '_journal.json'), 'utf8')) as Journal;
}

/**
 * 执行仓库里真实的 Drizzle SQL。只把显式的 "public". 限定符改写成临时 schema，
 * 使迁移、外键、函数和 trigram 索引都落在本次运行独占的 schema 中。
 */
async function applyMigrations(databaseUrl: string, schema: string, extensionSchema: string): Promise<string[]> {
  const journal = await readJournal();
  const client = postgres(withSearchPath(databaseUrl, schema, extensionSchema), {
    max: 1,
    connect_timeout: 10,
    idle_timeout: 5,
    onnotice: () => undefined,
  });
  const tags: string[] = [];
  try {
    const [path] = await client<{ database: string; schema: string | null }[]>`
      select current_database() as database, current_schema() as schema
    `;
    if (path?.database !== TEST_DATABASE_NAME) throw new Error('迁移连接不是独立测试库，已停止迁移。');
    if (path?.schema !== schema) throw new Error('临时 schema 的 search_path 未生效，已停止迁移。');
    await client.unsafe(`create table ${quoteIdentifier(schema)}._integration_migrations (
      tag text primary key,
      source_sha256 text not null,
      applied_at timestamp with time zone not null default now()
    )`);
    for (const entry of journal.entries) {
      if (!/^[a-z0-9_]+$/.test(entry.tag)) throw new Error(`Invalid migration tag: ${entry.tag}`);
      const source = await readFile(join(migrationDirectory, `${entry.tag}.sql`), 'utf8');
      const rewritten = source.replaceAll('"public".', `${quoteIdentifier(schema)}.`);
      const sourceSha = sha256(Buffer.from(source));
      await client.unsafe('begin');
      try {
        for (const statement of rewritten
          .split('--> statement-breakpoint')
          .map((item) => item.trim())
          .filter(Boolean)) {
          await client.unsafe(statement);
        }
        await client.unsafe(
          `insert into ${quoteIdentifier(schema)}._integration_migrations (tag, source_sha256) values ($1, $2)`,
          [entry.tag, sourceSha],
        );
        await client.unsafe('commit');
      } catch (error) {
        await client.unsafe('rollback').catch(() => undefined);
        throw error;
      }
      tags.push(entry.tag);
    }
    return tags;
  } finally {
    await client.end({ timeout: 10 }).catch(() => undefined);
  }
}

async function seedReferenceData(db: Database): Promise<void> {
  await db
    .insert(categories)
    .values([
      { id: 'meme', name: '梗图', sortOrder: 1 },
      { id: 'illustration', name: '插画', sortOrder: 2 },
      { id: 'setting', name: '设定', sortOrder: 3 },
      { id: 'comic', name: '漫画', sortOrder: 4 },
      { id: 'standing', name: '立绘', sortOrder: 5 },
      { id: 'other', name: '其他', sortOrder: 6 },
    ])
    .onConflictDoNothing();
  await db
    .insert(characters)
    .values([
      { id: 'it-alpha', name: 'Alpha', aliases: ['α'], description: 'Integration character Alpha.' },
      { id: 'it-beta', name: 'Beta', aliases: ['β'], description: 'Integration character Beta.' },
      { id: 'it-gamma', name: 'Gamma', aliases: ['γ'], description: 'Integration character Gamma.' },
    ])
    .onConflictDoNothing();
}

export async function createHarness(): Promise<TestHarness> {
  const databaseUrl = assertSafeTestDatabaseUrl(process.env.TEST_DATABASE_URL);
  const schema = newSchemaName();
  const admin = postgres(databaseUrl, { max: 1, connect_timeout: 10, idle_timeout: 5, onnotice: () => undefined });
  let handle: ReturnType<typeof createDb> | undefined;
  try {
    const [server] = await admin<{ version: number; database: string }[]>`
      select current_setting('server_version_num')::int as version, current_database() as database
    `;
    if (!server) throw new Error('无法读取 PostgreSQL 版本。');
    if (server.version < 160000)
      throw new Error(`数据库集成测试要求 PostgreSQL 16 及以上，当前版本号 ${server.version}。`);
    if (server.database !== TEST_DATABASE_NAME)
      throw new Error(`当前连接不是独立测试库 ${TEST_DATABASE_NAME}，已拒绝。`);

    await admin.unsafe('create extension if not exists pg_trgm');
    const [extension] = await admin<{ schema: string }[]>`
      select n.nspname as schema
      from pg_extension e join pg_namespace n on n.oid = e.extnamespace
      where e.extname = 'pg_trgm'
    `;
    if (!extension) throw new Error('pg_trgm 扩展不可用，无法运行真实迁移。');
    await admin.unsafe(`create schema ${quoteIdentifier(schema)}`);

    const migrationTags = await applyMigrations(databaseUrl, schema, extension.schema);
    handle = createDb(withSearchPath(databaseUrl, schema, extension.schema));
    const [servicePath] = (await handle.db.execute(
      sql.raw('select current_database() as database, current_schema() as schema'),
    )) as unknown as Array<{ database: string; schema: string | null }>;
    if (servicePath?.database !== TEST_DATABASE_NAME) throw new Error('测试连接不是独立测试库，已停止写入。');
    if (servicePath?.schema !== schema) throw new Error('测试连接未进入临时 schema，已停止写入。');
    await seedReferenceData(handle.db);
    const config = testConfig(databaseUrl);

    let closed = false;
    return {
      schema,
      extensionSchema: extension.schema,
      migrationTags,
      db: handle.db,
      config,
      close: async () => {
        if (closed) return;
        closed = true;
        await handle?.close().catch(() => undefined);
        try {
          await admin.unsafe(`drop schema if exists ${quoteIdentifier(schema)} cascade`);
        } finally {
          await admin.end({ timeout: 5 }).catch(() => undefined);
        }
      },
    };
  } catch (error) {
    await handle?.close().catch(() => undefined);
    await admin.unsafe(`drop schema if exists ${quoteIdentifier(schema)} cascade`).catch(() => undefined);
    await admin.end({ timeout: 5 }).catch(() => undefined);
    throw error;
  }
}

/** 所有外部写操作只走进程内假实现，测试进程不访问真实网络。 */
function recordingFetch(calls: ExternalCall[]): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    let body: unknown;
    if (typeof init?.body === 'string') {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    calls.push({ url, method: init?.method ?? 'GET', body });
    if (url.startsWith('https://api.cloudflare.com/client/v4/zones/')) {
      return new Response(JSON.stringify({ success: true, errors: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url === 'https://api.indexnow.org/indexnow') return new Response(null, { status: 202 });
    if (url.startsWith('https://open.feishu.cn/'))
      throw new Error('Feishu network access is disabled in integration tests');
    throw new Error(`Unexpected external request in integration tests: ${url}`);
  }) as typeof fetch;
}

export class MemoryR2 {
  private readonly buckets = new Map<string, Map<string, StoredObject>>();
  readonly puts: Array<{ bucket: string; key: string; bytes: number }> = [];
  failPut?: (bucket: string, key: string) => boolean;

  constructor(private readonly baseUrl = 'https://media.dafeiyu.test') {}

  private bucket(name: string): Map<string, StoredObject> {
    let map = this.buckets.get(name);
    if (!map) {
      map = new Map();
      this.buckets.set(name, map);
    }
    return map;
  }

  async putObject(
    bucket: string,
    key: string,
    body: Uint8Array,
    contentType: string,
    cacheControl?: string,
  ): Promise<void> {
    this.puts.push({ bucket, key, bytes: body.byteLength });
    if (this.failPut?.(bucket, key)) throw new Error('simulated R2 upload failure');
    this.bucket(bucket).set(key, { body: Buffer.from(body), contentType, cacheControl });
  }

  async getObjectBuffer(bucket: string, key: string, maxBytes = 16 * 1024 * 1024): Promise<Buffer> {
    const stored = this.buckets.get(bucket)?.get(key);
    if (!stored) throw Object.assign(new Error('R2 object not found'), { $metadata: { httpStatusCode: 404 } });
    if (stored.body.byteLength > maxBytes) throw new Error('R2 object too large');
    return Buffer.from(stored.body);
  }

  async headObject(bucket: string, key: string) {
    const stored = this.buckets.get(bucket)?.get(key);
    return stored
      ? { ContentLength: stored.body.byteLength, ContentType: stored.contentType, CacheControl: stored.cacheControl }
      : null;
  }

  async deleteObject(bucket: string, key: string): Promise<void> {
    this.buckets.get(bucket)?.delete(key);
  }

  async copyObject(fromBucket: string, fromKey: string, toBucket: string, toKey: string): Promise<void> {
    const stored = this.buckets.get(fromBucket)?.get(fromKey);
    if (!stored) throw Object.assign(new Error('R2 object not found'), { $metadata: { httpStatusCode: 404 } });
    this.bucket(toBucket).set(toKey, { ...stored, body: Buffer.from(stored.body) });
  }

  async checkBucket(): Promise<void> {
    // In-memory buckets always exist.
  }

  signReadUrl(_bucket: string, key: string, _expiresIn = 300): Promise<string> {
    return Promise.resolve(this.publicUrl(key));
  }

  publicUrl(key: string): string {
    return `${this.baseUrl}/${key.split('/').map(encodeURIComponent).join('/')}`;
  }

  has(bucket: string, key: string): boolean {
    return this.buckets.get(bucket)?.has(key) ?? false;
  }

  keys(bucket: string): string[] {
    return [...(this.buckets.get(bucket)?.keys() ?? [])];
  }
}

export function testConfig(databaseUrl: string): Config {
  return loadConfig({
    // Config 构造需要该字段，但发布服务不使用它；真实连接只来自已守卫的 TEST_DATABASE_URL。
    DATABASE_URL: databaseUrl,
    DB_POOL_MAX: '4',
    DB_IDLE_TIMEOUT_S: '10',
    DB_MAX_LIFETIME_S: '60',
    R2_ACCOUNT_ID: '0'.repeat(32),
    R2_ACCESS_KEY_ID: 'integration-access-key',
    R2_SECRET_ACCESS_KEY: 'integration-secret-key',
    R2_PUBLIC_BASE_URL: 'https://media.dafeiyu.test',
    CF_ZONE_ID: '1'.repeat(32),
    CF_API_TOKEN: 'integration-cloudflare-token',
    INDEXNOW_KEY: 'integration-indexnow-key',
    SESSION_SECRET: 'integration-session-secret-0123456789',
    SITE_PUBLIC_URL: 'https://site.dafeiyu.test',
  });
}

export function createTestContext(
  db: Database,
  config: Config,
  r2 = new MemoryR2(config.R2_PUBLIC_BASE_URL),
): TestContext {
  const external: ExternalCall[] = [];
  const request = recordingFetch(external);
  const cloudflare = createCloudflare(config, request);
  const indexnow = createIndexNow(config, request);
  const feishu = createFeishu(db, config, request);
  const service = r2 as unknown as R2Service;
  const deps: PublishDeps = { db, config, r2: service, cloudflare, feishu, indexnow };
  return { config, r2, external, deps, publisher: createPublisher(deps) };
}

export async function waitForCloudflare(context: TestContext, minimum: number, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (context.external.filter((call) => call.url.startsWith('https://api.cloudflare.com/')).length < minimum) {
    if (Date.now() > deadline) throw new Error('等待后台缓存刷新超时');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  // Give the paired prefix purge and IndexNow submission a tick to finish.
  await new Promise((resolve) => setTimeout(resolve, 25));
}

export function assertOnlyIsolatedExternalCalls(context: TestContext): void {
  for (const call of context.external) {
    const allowed =
      call.url.startsWith('https://api.cloudflare.com/client/v4/zones/') ||
      call.url === 'https://api.indexnow.org/indexnow';
    if (!allowed) throw new Error(`集成测试出现未隔离的外部请求：${call.url}`);
  }
  if (context.external.some((call) => call.url.startsWith('https://open.feishu.cn/'))) {
    throw new Error('飞书通知必须保持关闭');
  }
}

let imageSequence = 0;

export async function sampleImage(label: string): Promise<Buffer> {
  imageSequence += 1;
  const digest = createHash('sha256').update(`${label}:${imageSequence}`).digest();
  return sharp({
    create: {
      width: 120 + (digest[0]! % 40),
      height: 80 + (digest[1]! % 30),
      channels: 3,
      background: { r: digest[2]!, g: digest[3]!, b: digest[4]! },
    },
  })
    .png()
    .toBuffer();
}

export function completeFields(name: string, characterIds: string[], categoryId = 'illustration'): JsonObject {
  return {
    name,
    description: 'Integration sample stored in an isolated PostgreSQL schema.',
    primaryCharacterId: characterIds[0],
    characterIds,
    categoryId,
    tags: ['integration', 'database'],
    i18n: {
      en: { name, description: 'Integration sample stored in an isolated PostgreSQL schema.' },
      ja: { name: `${name} 日本語`, description: '隔離された PostgreSQL スキーマに保存された試験用の画像です。' },
    },
    origin: { type: 'manual', sourceUrl: 'https://example.test/source' },
    license: { type: 'unknown' },
    submitter: { credit: 'anonymous' },
  };
}
