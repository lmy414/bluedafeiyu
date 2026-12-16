// 只读采集器：systemd、journal、nginx 日志、回环探针、只读数据库查询和 R2 列表。
// 不启动、停止或重试任何服务；不写文件；不向外发送消息。

import { spawnSync } from 'node:child_process';
import { open, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULTS,
  SERVICES,
  TIMERS,
  evaluate,
  microsToDate,
  parseNginxAccess,
  parseSlowRequests,
  parseSystemctlShow,
} from './lib.mjs';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const HOUR = 3_600_000;
const BASE_ENV_KEYS = ['PATH', 'HOME', 'LANG', 'LC_ALL', 'LANGUAGE', 'TZ', 'TERM'];

// 子进程只拿到执行所需的变量，不继承 api.env 中的令牌或 R2 密钥。
function baseEnv() {
  const env = {};
  for (const key of BASE_ENV_KEYS) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  env.PATH ??= '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';
  return env;
}

export const DATABASE_QUERY = `
SELECT
  (SELECT count(*) FROM submissions
    WHERE state = 'auto_passed' AND agent_progress -> 'publication' ->> 'blocked' = 'true'),
  (SELECT count(*) FROM submissions
    WHERE state = 'auto_passed'
      AND jsonb_typeof(agent_progress -> 'publication') = 'object'
      AND coalesce(agent_progress -> 'publication' ->> 'blocked', 'false') <> 'true'),
  (SELECT count(*) FROM bulk_jobs
    WHERE status IN ('queued', 'running')
      AND progress -> 'pendingPublication' ->> 'blocked' = 'true'),
  (SELECT count(*) FROM bulk_jobs
    WHERE status IN ('queued', 'running')
      AND jsonb_typeof(progress -> 'pendingPublication') = 'object'
      AND coalesce(progress -> 'pendingPublication' ->> 'blocked', 'false') <> 'true'),
  coalesce(round((
    GREATEST(
      coalesce((SELECT max(extract(epoch FROM (now() - updated_at))) FROM submissions
        WHERE state = 'auto_passed' AND agent_progress -> 'publication' ->> 'blocked' = 'true'), 0),
      coalesce((SELECT max(extract(epoch FROM (now() - updated_at))) FROM bulk_jobs
        WHERE status IN ('queued', 'running')
          AND progress -> 'pendingPublication' ->> 'blocked' = 'true'), 0)
    ) / 3600.0
  )::numeric, 1), 0);
`.trim();

function runCommand(command, args, { timeout = 15_000, env = baseEnv(), maxBuffer = 64 * 1024 * 1024 } = {}) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    timeout,
    windowsHide: true,
    env,
    maxBuffer,
  });
  if (result.error) {
    return { status: null, stdout: '', stderr: '', error: result.error.code || result.error.name };
  }
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

function collectSystemd() {
  const manager = runCommand('systemctl', ['show', '--property=Version', '--value'], { timeout: 8000 });
  if (manager.error || manager.status !== 0) {
    return { available: false, reason: 'systemctl_unavailable', services: {}, timers: {}, jobs: {} };
  }

  // systemd can still render timer properties as calendar dates with --timestamp=unix.
  const env = { ...baseEnv(), LC_ALL: 'C', TZ: 'UTC' };
  const read = (unit, properties) => {
    const result = runCommand(
      'systemctl',
      ['show', '--no-pager', '--timestamp=unix', ...properties.flatMap((property) => ['-p', property]), '--', unit],
      { env },
    );
    if (result.error || result.status !== 0) return { error: true };
    return parseSystemctlShow(result.stdout);
  };

  const serviceProperties = [
    'Id',
    'LoadState',
    'ActiveState',
    'SubState',
    'Result',
    'NRestarts',
    'UnitFileState',
    'ExecMainStatus',
    'ExecMainExitTimestamp',
  ];
  const timerProperties = [
    'Id',
    'LoadState',
    'ActiveState',
    'SubState',
    'Result',
    'UnitFileState',
    'NextElapseUSecRealtime',
    'LastTriggerUSec',
  ];
  const jobProperties = [
    'Id',
    'LoadState',
    'ActiveState',
    'UnitFileState',
    'SubState',
    'Result',
    'ExecMainStatus',
    'ExecMainStartTimestamp',
    'ExecMainExitTimestamp',
  ];

  const services = {};
  for (const service of SERVICES) services[service.unit] = read(service.unit, serviceProperties);

  const timers = {};
  const jobs = {};
  for (const timer of TIMERS) {
    timers[timer.unit] = read(timer.unit, timerProperties);
    jobs[timer.service] = read(timer.service, jobProperties);
  }

  return { available: true, services, timers, jobs };
}

export async function probe(target, timeoutMs) {
  const started = performance.now();
  try {
    const response = await fetch(target.url, {
      method: 'GET',
      redirect: 'manual',
      headers: { 'user-agent': 'dafeiyu-v2-health/1' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    let bodyOk;
    if (response.status === 200 && target.json) {
      const text = await response.text();
      try {
        bodyOk = JSON.parse(text)?.ok === true;
      } catch {
        bodyOk = false;
      }
    } else {
      await response.body?.cancel().catch(() => {});
    }
    return {
      id: target.id,
      label: target.label,
      httpStatus: response.status,
      durationMs: Math.round(performance.now() - started),
      ...(bodyOk === undefined ? {} : { bodyOk }),
    };
  } catch (error) {
    return {
      id: target.id,
      label: target.label,
      error: error?.name === 'TimeoutError' ? 'timeout' : 'network',
    };
  }
}

async function collectHttp(options) {
  const timeoutMs = options.probeTimeoutMs ?? 3000;
  const targets = [
    { id: 'api', label: 'API', url: 'http://127.0.0.1:4331/api/v1/health', json: true },
    { id: 'web', label: 'Web', url: 'http://127.0.0.1:4330/' },
    { id: 'rsshub', label: 'RSSHub', url: 'http://127.0.0.1:1200/health' },
  ];
  const checks = await Promise.all(targets.map((target) => probe(target, timeoutMs)));
  return { available: true, checks };
}

async function readLogTail(path, maxBytes) {
  const info = await stat(path);
  if (!info.isFile() || info.size === 0) return { path, bytes: 0, text: '' };
  const length = Math.min(info.size, maxBytes);
  const start = info.size - length;
  const handle = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, start);
    let text = buffer.subarray(0, bytesRead).toString('utf8');
    if (start > 0) {
      const newline = text.indexOf('\n');
      text = newline >= 0 ? text.slice(newline + 1) : '';
    }
    return { path, bytes: length, truncated: start > 0, text };
  } finally {
    await handle.close();
  }
}

async function collectAccessLog({ since, until, logs, maxBytes }) {
  if (!Array.isArray(logs) || logs.length === 0) {
    return { status: 'missing', reason: 'access_log_missing', sources: [] };
  }

  let remaining = maxBytes;
  const sources = [];
  const chunks = [];
  for (const path of logs) {
    if (remaining <= 0) break;
    try {
      const source = await readLogTail(path, remaining);
      remaining -= source.bytes;
      sources.push({
        path: source.path,
        bytes: source.bytes,
        ...(source.truncated ? { truncated: true } : {}),
      });
      if (source.text) chunks.push(source.text);
    } catch (error) {
      sources.push({ path, error: error?.code || 'read_failed' });
    }
  }

  const readable = sources.filter((source) => !source.error);
  if (readable.length === 0) {
    const hasErrors = sources.some((source) => source.error);
    return {
      status: hasErrors ? 'error' : 'missing',
      reason: hasErrors ? 'access_log_unreadable' : 'access_log_missing',
      sources,
    };
  }

  const parsed = parseNginxAccess(chunks.join('\n'), { since, until });
  return { status: 'ok', ...parsed, sources };
}

function slowThresholdMs() {
  const configured = Number(process.env.SLOW_REQUEST_LOG_MS);
  return Number.isSafeInteger(configured) && configured > 0 ? configured : DEFAULTS.slowThresholdMs;
}

function collectSlowLog({ since, until }) {
  const maxLines = 20_000;
  const result = runCommand(
    'journalctl',
    [
      '--no-pager',
      '--since',
      `@${Math.floor(since.valueOf() / 1000)}`,
      '--unit',
      'dafeiyu-v2-api.service',
      '--unit',
      'dafeiyu-v2-standby-api.service',
      '--grep=^API slow request ',
      '--output=json',
      '--lines',
      String(maxLines),
    ],
    { timeout: 30_000 },
  );

  if (result.error) {
    return { status: 'missing', reason: 'journalctl_unavailable', thresholdMs: slowThresholdMs() };
  }
  // journalctl --grep returns 1 with empty stdout and stderr for no matches.
  const noMatches = result.status === 1 && !result.stdout.trim() && !result.stderr.trim();
  if (result.status !== 0 && !noMatches) {
    return { status: 'error', reason: 'journal_read_failed', thresholdMs: slowThresholdMs() };
  }

  // journal 可能只保留最近一段。先确认窗口起点之前已有日志，否则样本可能不完整。
  const boundary = runCommand(
    'journalctl',
    ['--no-pager', '--output=json', '--until', `@${Math.floor(since.valueOf() / 1000)}`, '--lines', '1'],
    { timeout: 10_000 },
  );
  let coversWindow = false;
  if (!boundary.error && boundary.status === 0) {
    const line = boundary.stdout.split(/\r?\n/).find(Boolean);
    if (line) {
      try {
        coversWindow = Boolean(microsToDate(JSON.parse(line).__REALTIME_TIMESTAMP));
      } catch {
        coversWindow = false;
      }
    }
  }

  const lines = result.stdout.split(/\r?\n/).filter(Boolean);
  const parsed = parseSlowRequests(result.stdout, { since, until });
  return {
    status: 'ok',
    ...parsed,
    truncated: lines.length >= maxLines,
    coversWindow,
    thresholdMs: slowThresholdMs(),
  };
}

function databaseEnv(connection) {
  const env = baseEnv();
  env.PGHOST = connection.hostname || '127.0.0.1';
  env.PGPORT = connection.port || '5432';
  env.PGUSER = decodeURIComponent(connection.username || '');
  env.PGDATABASE = decodeURIComponent(connection.pathname.replace(/^\//, ''));
  env.PGAPPNAME = 'dafeiyu-health';
  env.PGCONNECT_TIMEOUT = '10';
  if (connection.password) env.PGPASSWORD = decodeURIComponent(connection.password);
  const sslmode = connection.searchParams.get('sslmode');
  if (sslmode) env.PGSSLMODE = sslmode;
  env.PGOPTIONS = [env.PGOPTIONS, '-c default_transaction_read_only=on'].filter(Boolean).join(' ');
  return env;
}

function collectDatabase() {
  const url = process.env.DATABASE_URL;
  if (!url) return { status: 'missing', reason: 'database_url_missing' };

  let connection;
  try {
    connection = new URL(url);
  } catch {
    return { status: 'error', reason: 'database_url_invalid' };
  }
  if (!['postgres:', 'postgresql:'].includes(connection.protocol)) {
    return { status: 'error', reason: 'database_url_invalid' };
  }

  const result = runCommand(
    'psql',
    [
      '-X',
      '--no-psqlrc',
      '--no-password',
      '--quiet',
      '--no-align',
      '--tuples-only',
      '-F',
      '|',
      '--set=ON_ERROR_STOP=1',
      '--command',
      DATABASE_QUERY,
    ],
    { timeout: 20_000, env: databaseEnv(connection) },
  );

  if (result.error === 'ENOENT') return { status: 'missing', reason: 'psql_unavailable' };
  if (result.error || result.status !== 0) return { status: 'error', reason: 'database_query_failed' };

  const line = result.stdout.split(/\r?\n/).find((value) => value.trim() !== '');
  if (!line) return { status: 'error', reason: 'database_result_invalid' };
  const fields = line.split('|').map((value) => value.trim());
  if (fields.length !== 5) return { status: 'error', reason: 'database_result_invalid' };
  const [submissionsBlocked, submissionsPending, bulkBlocked, bulkPending, oldestBlockedHours] = fields.map(Number);
  if (![submissionsBlocked, submissionsPending, bulkBlocked, bulkPending, oldestBlockedHours].every(Number.isFinite)) {
    return { status: 'error', reason: 'database_result_invalid' };
  }

  return {
    status: 'ok',
    submissionsBlocked,
    submissionsPending,
    bulkBlocked,
    bulkPending,
    oldestBlockedHours,
  };
}

function backupAttempt(systemd) {
  const properties = systemd?.jobs?.['dafeiyu-v2-db-backup.service'];
  if (!properties || properties.error || properties.LoadState === 'not-found') return null;
  const at = microsToDate(properties.ExecMainExitTimestamp);
  return {
    at: at ? at.toISOString() : null,
    result: properties.Result || null,
    active: ['activating', 'active'].includes(properties.ActiveState),
  };
}

let backupSdk;
function loadBackupSdk() {
  if (backupSdk !== undefined) return backupSdk;
  try {
    const require = createRequire(join(repoRoot, 'apps', 'api', 'package.json'));
    backupSdk = require('@aws-sdk/client-s3');
  } catch {
    backupSdk = null;
  }
  return backupSdk;
}

async function collectBackup(systemd) {
  const lastAttempt = backupAttempt(systemd);
  const common = { lastAttempt };
  const account = process.env.R2_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  if (!account || !accessKeyId || !secretAccessKey) {
    return { status: 'missing', reason: 'r2_env_missing', ...common };
  }
  if (!/^[a-f\d]{32}$/i.test(account)) {
    return { status: 'error', reason: 'r2_account_invalid', ...common };
  }

  const sdk = loadBackupSdk();
  if (!sdk) return { status: 'missing', reason: 's3_module_unavailable', ...common };

  const bucket = process.env.R2_BACKUPS_BUCKET || 'dafeiyu-backups';
  const client = new sdk.S3Client({
    region: 'auto',
    endpoint: `https://${account}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId, secretAccessKey },
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });

  try {
    const objects = [];
    let token;
    let truncated = false;
    for (let page = 0; page < 10; page += 1) {
      const result = await client.send(
        new sdk.ListObjectsV2Command({
          Bucket: bucket,
          Prefix: 'postgres/',
          MaxKeys: 1000,
          ...(token ? { ContinuationToken: token } : {}),
        }),
        { abortSignal: AbortSignal.timeout(15_000) },
      );
      for (const item of result.Contents ?? []) {
        if (!item.Key || !/^postgres\/\d{4}-\d{2}-\d{2}T[\d.-]+Z\.sql\.zst$/.test(item.Key)) continue;
        if (!(item.LastModified instanceof Date) || Number.isNaN(item.LastModified.valueOf())) continue;
        objects.push({ key: item.Key, at: item.LastModified, bytes: Number(item.Size) || 0 });
      }
      token = result.IsTruncated ? result.NextContinuationToken : undefined;
      if (!token) break;
      if (page === 9) truncated = true;
    }
    if (truncated) return { status: 'error', reason: 'r2_listing_truncated', ...common };

    objects.sort((left, right) => right.at.valueOf() - left.at.valueOf());
    const newest = objects[0] ?? null;
    return {
      status: 'ok',
      newestKey: newest?.key ?? null,
      newestAt: newest?.at.toISOString() ?? null,
      count: objects.length,
      bytes: objects.reduce((sum, item) => sum + item.bytes, 0),
      ...common,
    };
  } catch {
    return { status: 'error', reason: 'r2_listing_failed', ...common };
  } finally {
    client.destroy?.();
  }
}

export async function collect(options = {}) {
  const windowHours = options.windowHours ?? DEFAULTS.windowHours;
  const until = new Date(options.now ?? Date.now());
  const since = new Date(until.valueOf() - windowHours * HOUR);
  const logs = options.nginxLogs ?? ['/var/log/nginx/access.log', '/var/log/nginx/access.log.1'];
  const maxBytes = options.maxLogBytes ?? 64 * 1024 * 1024;

  // Finish timed requests before spawnSync and access-log parsing block the event loop.
  const http = await collectHttp(options);
  const systemd = collectSystemd();
  const slowLog = collectSlowLog({ since, until });
  const database = collectDatabase();
  const accessLog = await collectAccessLog({ since, until, logs, maxBytes });
  const backup = await collectBackup(systemd);

  return evaluate(
    {
      generatedAt: until.toISOString(),
      window: { hours: windowHours, since: since.toISOString(), until: until.toISOString() },
      systemd,
      http,
      accessLog,
      slowLog,
      database,
      backup,
    },
    { now: until, externalReviewAt: options.externalReviewAt },
  );
}
