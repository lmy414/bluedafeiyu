// 内置离线样例。用于本机验证入口、演示告警和测试，不读取真实主机状态。

import { SERVICES, TIMERS } from './lib.mjs';

const MINUTE = 60_000;
const HOUR = 3_600_000;

function micros(date) {
  return String(Math.round(date.valueOf() * 1000));
}

function iso(date) {
  return date.toISOString();
}

export function demoSnapshot(mode = 'healthy', now = new Date()) {
  const degraded = mode === 'degraded';
  const until = now.valueOf();
  const since = until - 24 * HOUR;

  const services = {};
  for (const service of SERVICES) {
    const failed = degraded && service.unit === 'dafeiyu-v2-web.service';
    services[service.unit] = {
      Id: service.unit,
      LoadState: 'loaded',
      ActiveState: failed ? 'failed' : 'active',
      SubState: failed ? 'failed' : 'running',
      Result: failed ? 'exit-code' : 'success',
      NRestarts: failed ? '4' : '0',
      UnitFileState: 'enabled',
      ExecMainStatus: failed ? '1' : '0',
      ExecMainExitTimestamp: failed ? micros(new Date(until - 5 * MINUTE)) : '',
    };
  }

  const timers = {};
  const jobs = {};
  for (const timer of TIMERS) {
    const stalled = degraded && timer.unit === 'dafeiyu-v2-video-sync.timer';
    const daily = timer.unit === 'dafeiyu-v2-db-backup.timer';
    const next = daily ? until + 12 * HOUR : until + 30_000;
    const last = daily ? until - 8 * HOUR : until - 45_000;
    timers[timer.unit] = {
      Id: timer.unit,
      LoadState: 'loaded',
      ActiveState: stalled ? 'inactive' : 'active',
      SubState: stalled ? 'dead' : 'waiting',
      Result: 'success',
      UnitFileState: stalled ? 'disabled' : 'enabled',
      NextElapseUSecRealtime: stalled ? '' : micros(new Date(next)),
      LastTriggerUSec: stalled ? micros(new Date(until - 2 * HOUR)) : micros(new Date(last)),
    };

    const jobFailed = degraded && timer.unit === 'dafeiyu-v2-issue-reconcile.timer';
    const exit = daily ? until - 8 * HOUR : until - 60_000;
    jobs[timer.service] = {
      Id: timer.service,
      LoadState: 'loaded',
      ActiveState: 'inactive',
      SubState: 'dead',
      Result: jobFailed ? 'exit-code' : 'success',
      ExecMainStatus: jobFailed ? '1' : '0',
      ExecMainStartTimestamp: '',
      ExecMainExitTimestamp: micros(new Date(exit)),
    };
  }

  const backupNewest = until - (degraded ? 55 : 8) * HOUR;
  const backupKey = `postgres/${new Date(backupNewest).toISOString().replace(/:/g, '-')}.sql.zst`;

  return {
    generatedAt: iso(new Date(until)),
    window: { hours: 24, since: iso(new Date(since)), until: iso(new Date(until)) },
    systemd: { available: true, services, timers, jobs },
    http: {
      available: true,
      checks: [
        {
          id: 'api',
          label: 'API',
          httpStatus: degraded ? 502 : 200,
          durationMs: degraded ? 8200 : 18,
          bodyOk: !degraded,
          ...(degraded ? { error: 'network' } : {}),
        },
        { id: 'web', label: 'Web', httpStatus: 200, durationMs: 40 },
        { id: 'rsshub', label: 'RSSHub', httpStatus: 200, durationMs: 5 },
      ],
    },
    accessLog: {
      status: 'ok',
      requests: 1800,
      serverErrors: degraded ? 35 : 0,
      clientErrors: 32,
      firstAt: iso(new Date(since)),
      lastAt: iso(new Date(until)),
      availableFrom: iso(new Date(since - 6 * 3_600_000)),
      availableTo: iso(new Date(until)),
      topServerErrorPaths: degraded
        ? [
            { path: '/api/v1/works', count: 20 },
            { path: '/admin/', count: 15 },
          ]
        : [],
      sources: [{ path: 'demo://nginx-access.log', bytes: 1024 }],
    },
    slowLog: {
      status: 'ok',
      samples: degraded ? 8 : 0,
      maxDurationMs: degraded ? 12_000 : 0,
      skipped: 0,
      thresholdMs: 2000,
      topPaths: degraded ? [{ path: '/api/v1/works', count: 8 }] : [],
      truncated: false,
      coversWindow: true,
    },
    database: {
      status: 'ok',
      submissionsBlocked: degraded ? 2 : 0,
      submissionsPending: 3,
      bulkBlocked: degraded ? 1 : 0,
      bulkPending: 0,
      oldestBlockedHours: degraded ? 30 : 0,
    },
    backup: {
      status: 'ok',
      newestKey: backupKey,
      newestAt: iso(new Date(backupNewest)),
      count: 20,
      bytes: 20 * 1024 * 1024,
      lastAttempt: { at: iso(new Date(backupNewest)), result: 'success', active: false },
    },
  };
}
