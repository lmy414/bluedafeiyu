import { z } from 'zod';
import { indexNowKeyPattern } from './services/indexnow.js';

const optional = z.preprocess(value => value === '' ? undefined : value, z.string().min(1).optional());
const maxTimerMs = 2_147_483_647;
const maxTimerSeconds = Math.floor(maxTimerMs / 1000);
const envInteger = (fallback: number, min: number, max: number) => z.string().trim().regex(/^\d+$/).transform(Number)
  .pipe(z.number().int().min(min).max(max)).catch(fallback);
const poolEnvSchema = z.object({
  DB_POOL_MAX: envInteger(10, 1, 100),
  DB_IDLE_TIMEOUT_S: envInteger(60, 1, maxTimerSeconds),
  DB_MAX_LIFETIME_S: envInteger(1800, 1, maxTimerSeconds),
});

export function poolOptions(env: NodeJS.ProcessEnv) {
  const { DB_POOL_MAX, DB_IDLE_TIMEOUT_S, DB_MAX_LIFETIME_S } = poolEnvSchema.parse(env);
  return { max: DB_POOL_MAX, connect_timeout: 10, idle_timeout: DB_IDLE_TIMEOUT_S, max_lifetime: DB_MAX_LIFETIME_S };
}
const origin = z.string().url().transform(value => new URL(value)).refine(
  url => ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash,
).transform(url => url.origin);
const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(4331),
  HOST: z.string().min(1).default('127.0.0.1'),
  DATABASE_URL: z.string().url().refine(value => /^postgres(?:ql)?:\/\//.test(value)),
  R2_ACCOUNT_ID: z.string().regex(/^[a-f\d]{32}$/i),
  R2_ACCESS_KEY_ID: z.string().min(1),
  R2_SECRET_ACCESS_KEY: z.string().min(1),
  R2_MEDIA_BUCKET: z.string().min(1).default('dafeiyu-media'),
  R2_STAGING_BUCKET: z.string().min(1).default('dafeiyu-staging'),
  R2_BACKUPS_BUCKET: z.string().min(1).default('dafeiyu-backups'),
  R2_PUBLIC_BASE_URL: origin.default('https://img.xn--pssy23gqgbz2d718b.com'),
  CF_ZONE_ID: optional,
  CF_API_TOKEN: optional,
  INDEXNOW_KEY: optional.refine(value => value === undefined || indexNowKeyPattern.test(value)),
  TURNSTILE_SECRET_KEY: optional,
  SESSION_SECRET: z.string().min(32),
  HERMES_REVIEW_TOKEN: optional,
  ADMIN_WORKER_TOKEN: optional,
  QQ_INBOUND_TOKEN: optional,
  FEISHU_NOTIFY_APP_ID: optional,
  FEISHU_NOTIFY_APP_SECRET: optional,
  FEISHU_NOTIFY_CHAT_ID: optional,
  SITE_PUBLIC_URL: origin.default('https://xn--pssy23gqgbz2d718b.com'),
  ADMIN_DIST_DIR: optional,
  // The Hermes client waits 75 seconds for the API.
  ADMIN_REQUEST_TIMEOUT_MS: z.string().trim().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(1).lt(75_000)).catch(60_000),
  ALLOWED_ORIGINS: z.string().optional().transform(value => value?.split(',').map(item => item.trim()).filter(Boolean) ?? []).pipe(z.array(origin)),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),
});

export type Config = z.output<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = envSchema.safeParse(env);
  if (!result.success) throw new Error(`Invalid environment variables: ${result.error.issues.map(issue => issue.path.join('.')).join(', ')}`);
  return result.data;
}
