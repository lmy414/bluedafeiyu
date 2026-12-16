// 只读运维巡检的纯解析与判定逻辑。
// 这里只处理已经采集到的数据：不读取凭证、不执行命令、不写文件。
// 输出只保留聚合指标和路径，不保留客户端 IP、原始查询串或日志正文。

export const SCHEMA = 'dafeiyu.ops.health.v1';

const MINUTE = 60_000;
const HOUR = 3_600_000;

export const DEFAULTS = Object.freeze({
  windowHours: 24,
  slowThresholdMs: 2000,
  restartsWarn: 3,
  probeWarnMs: 1500,
  probeFailMs: 5000,
  trafficFailCount: 20,
  trafficFailRatio: 0.01,
  slowWarnCount: 3,
  slowWarnMaxMs: 5000,
  slowFailCount: 20,
  slowFailMaxMs: 15_000,
  publicationFailCount: 10,
  publicationFailAgeHours: 48,
  backupWarnAgeHours: 26,
  backupFailAgeHours: 50,
  accessCoverageToleranceMs: 5 * MINUTE,
});

export const SERVICES = Object.freeze([
  { unit: 'dafeiyu-v2-api.service', label: 'API' },
  { unit: 'dafeiyu-v2-web.service', label: 'Web' },
  { unit: 'dafeiyu-rsshub.service', label: 'RSSHub' },
  { unit: 'nginx.service', label: 'Nginx' },
]);

export const TIMERS = Object.freeze([
  {
    unit: 'dafeiyu-v2-video-sync.timer',
    service: 'dafeiyu-v2-video-sync.service',
    label: '视频同步',
    maxNextSeconds: 300,
    maxLastRunSeconds: 900,
  },
  {
    unit: 'dafeiyu-v2-issue-reconcile.timer',
    service: 'dafeiyu-v2-issue-reconcile.service',
    label: 'Issue 对账',
    maxNextSeconds: 900,
    maxLastRunSeconds: 1800,
  },
  {
    unit: 'dafeiyu-v2-feishu-outbox.timer',
    service: 'dafeiyu-v2-feishu-outbox.service',
    label: '飞书外发箱',
    maxNextSeconds: 300,
    maxLastRunSeconds: 900,
  },
  {
    unit: 'dafeiyu-v2-publication-retry.timer',
    service: 'dafeiyu-v2-publication-retry.service',
    label: '发布重试',
    maxNextSeconds: 300,
    maxLastRunSeconds: 900,
  },
  {
    unit: 'dafeiyu-v2-editorial.timer',
    service: 'dafeiyu-v2-editorial.service',
    review: true,
    label: 'Hermes 审核',
    maxNextSeconds: 300,
    maxLastRunSeconds: 1800,
  },
  {
    unit: 'dafeiyu-v2-db-backup.timer',
    service: 'dafeiyu-v2-db-backup.service',
    label: '数据库备份',
    maxNextSeconds: 97_200,
    maxLastRunSeconds: 180_000,
  },
]);

const STATUS_RANK = Object.freeze({ ok: 0, warn: 1, unknown: 2, fail: 3 });
const EXIT_CODES = Object.freeze({ ok: 0, warn: 1, fail: 2, unknown: 3 });

export function worstStatus(statuses) {
  let worst = 'ok';
  for (const status of statuses) {
    if (STATUS_RANK[status] > STATUS_RANK[worst]) worst = status;
  }
  return worst;
}

export function parseSystemctlShow(text) {
  const properties = {};
  for (const line of String(text ?? '').split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue;
    const index = line.indexOf('=');
    if (index <= 0) continue;
    properties[line.slice(0, index)] = line.slice(index + 1);
  }
  return properties;
}

export function microsToDate(value) {
  if (value === undefined || value === null || value === '' || value === 'n/a') return null;
  const calendar = /^\w{3} (\d{4}-\d{2}-\d{2}) (\d\d:\d\d:\d\d) UTC$/.exec(value);
  if (calendar) {
    const date = new Date(`${calendar[1]}T${calendar[2]}Z`);
    return Number.isNaN(date.valueOf()) ? null : date;
  }
  if (/^@\d+(\.\d+)?$/.test(value)) value = Number(value.slice(1)) * 1_000_000;
  const micros = Number(value);
  if (!Number.isFinite(micros) || micros <= 0) return null;
  const date = new Date(Math.round(micros / 1000));
  return Number.isNaN(date.valueOf()) ? null : date;
}

export function hoursBetween(from, to) {
  return (to.valueOf() - from.valueOf()) / HOUR;
}

export function safeRequestPath(target) {
  if (typeof target !== 'string' || target === '') return null;
  if (target === '*') return '*';
  let pathname;
  try {
    pathname = new URL(target, 'http://nginx.invalid').pathname;
  } catch {
    return null;
  }
  if (!pathname.startsWith('/')) return null;
  let cleaned = '';
  for (const character of pathname) {
    const code = character.codePointAt(0);
    if (code >= 0x20 && code !== 0x7f) cleaned += character;
  }
  return cleaned.slice(0, 200);
}

const MONTHS = new Map([
  ['Jan', 0],
  ['Feb', 1],
  ['Mar', 2],
  ['Apr', 3],
  ['May', 4],
  ['Jun', 5],
  ['Jul', 6],
  ['Aug', 7],
  ['Sep', 8],
  ['Oct', 9],
  ['Nov', 10],
  ['Dec', 11],
]);

// nginx 默认 combined 日志时间，例如 13/Dec/2026:10:00:00 +0800。
export function parseAccessTime(value) {
  const match = /^(\d{2})\/([A-Za-z]{3})\/(\d{4}):(\d{2}):(\d{2}):(\d{2}) ([+-])(\d{2})(\d{2})$/.exec(value);
  if (!match) return null;
  const month = MONTHS.get(match[2]);
  if (month === undefined) return null;
  const offsetMinutes = (Number(match[8]) * 60 + Number(match[9])) * (match[7] === '-' ? -1 : 1);
  const utc = Date.UTC(Number(match[3]), month, Number(match[1]), Number(match[4]), Number(match[5]), Number(match[6]));
  const date = new Date(utc - offsetMinutes * MINUTE);
  return Number.isNaN(date.valueOf()) ? null : date;
}

function topEntries(counts, limit = 5) {
  return [...counts.entries()]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .slice(0, limit)
    .map(([path, count]) => ({ path, count }));
}

function boundsOf(since, until) {
  const lower = since === undefined || since === null ? -Infinity : new Date(since).valueOf();
  const upper = until === undefined || until === null ? Infinity : new Date(until).valueOf();
  return {
    lower: Number.isFinite(lower) ? lower : -Infinity,
    upper: Number.isFinite(upper) ? upper : Infinity,
  };
}

// 解析 nginx 访问日志。只保留状态码、时间和去掉查询串的路径。
export function parseNginxAccess(text, { since, until } = {}) {
  const { lower, upper } = boundsOf(since, until);
  let requests = 0;
  let serverErrors = 0;
  let clientErrors = 0;
  let firstAt = null;
  let lastAt = null;
  let availableFrom = null;
  let availableTo = null;
  const errorPaths = new Map();

  for (const line of String(text ?? '').split(/\r?\n/)) {
    const match = /^\S+ \S+ \S+ \[([^\]]+)\] "([^"]*)" (\d{3}) (\S+)/.exec(line);
    if (!match) continue;
    const at = parseAccessTime(match[1]);
    if (!at) continue;
    const timestamp = at.valueOf();
    // 日志覆盖从读到的最早一行开始，而不是窗口内第一条请求。
    if (availableFrom === null || timestamp < availableFrom) availableFrom = timestamp;
    if (availableTo === null || timestamp > availableTo) availableTo = timestamp;
    if (timestamp < lower || timestamp > upper) continue;

    requests += 1;
    if (firstAt === null || timestamp < firstAt) firstAt = timestamp;
    if (lastAt === null || timestamp > lastAt) lastAt = timestamp;

    const status = Number(match[3]);
    if (status >= 500) {
      serverErrors += 1;
      const request = /^[A-Z]+ (\S+)/.exec(match[2]);
      const path = request ? safeRequestPath(request[1]) : null;
      if (path) errorPaths.set(path, (errorPaths.get(path) ?? 0) + 1);
    } else if (status >= 400) {
      clientErrors += 1;
    }
  }

  return {
    requests,
    serverErrors,
    clientErrors,
    firstAt: firstAt === null ? null : new Date(firstAt).toISOString(),
    lastAt: lastAt === null ? null : new Date(lastAt).toISOString(),
    availableFrom: availableFrom === null ? null : new Date(availableFrom).toISOString(),
    availableTo: availableTo === null ? null : new Date(availableTo).toISOString(),
    topServerErrorPaths: topEntries(errorPaths),
  };
}

// 解析 journalctl -o json 中的 API 慢请求行。
// API 只在耗时超过 SLOW_REQUEST_LOG_MS 时写这一行，因此这是抽样而非全量延迟。
export function parseSlowRequests(text, { since, until } = {}) {
  const { lower, upper } = boundsOf(since, until);
  let samples = 0;
  let maxDurationMs = 0;
  let skipped = 0;
  let firstAt = null;
  let lastAt = null;
  const paths = new Map();
  const groups = new Map();

  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      skipped += 1;
      continue;
    }
    const message = typeof entry?.MESSAGE === 'string' ? entry.MESSAGE : '';
    const prefix = 'API slow request ';
    if (!message.startsWith(prefix)) {
      skipped += 1;
      continue;
    }
    let payload;
    try {
      payload = JSON.parse(message.slice(prefix.length));
    } catch {
      skipped += 1;
      continue;
    }
    const duration = Number(payload?.duration_ms);
    if (!Number.isFinite(duration) || duration < 0) {
      skipped += 1;
      continue;
    }
    const at = microsToDate(entry.__REALTIME_TIMESTAMP);
    if (lower !== -Infinity || upper !== Infinity) {
      if (!at) {
        skipped += 1;
        continue;
      }
      const timestamp = at.valueOf();
      if (timestamp < lower || timestamp > upper) continue;
    }

    samples += 1;
    maxDurationMs = Math.max(maxDurationMs, Math.round(duration));
    if (at) {
      if (firstAt === null || at.valueOf() < firstAt) firstAt = at.valueOf();
      if (lastAt === null || at.valueOf() > lastAt) lastAt = at.valueOf();
    }
    const path = safeRequestPath(payload.path)
      ?.replace(/^\/api\/v1\/works\/[^/]+$/, '/api/v1/works/:slugOrId')
      .replace(/^\/open-api\/v1\/works\/page\/[^/]+$/, '/open-api/v1/works/page/:page.json')
      .replace(
        /^\/open-api\/v1\/(works|tags|characters|categories|topics|creators)\/(?!page\/).+$/,
        '/open-api/v1/$1/:id.json',
      );
    if (!path) continue;
    paths.set(path, (paths.get(path) ?? 0) + 1);
    const status =
      Number.isInteger(payload.status) && payload.status >= 100 && payload.status < 600 ? payload.status : null;
    const cache = ['cold', 'hit', 'shared', 'revalidated', 'rebuild'].includes(payload.cache) ? payload.cache : null;
    const search = path === '/api/v1/works' && (payload.search === true || Boolean(payload.q));
    const key = JSON.stringify([path, status, cache, search]);
    const group = groups.get(key) ?? { path, status, cache, search, count: 0, maxDurationMs: 0 };
    group.count++;
    group.maxDurationMs = Math.max(group.maxDurationMs, Math.round(duration));
    groups.set(key, group);
  }

  return {
    samples,
    maxDurationMs,
    skipped,
    firstAt: firstAt === null ? null : new Date(firstAt).toISOString(),
    lastAt: lastAt === null ? null : new Date(lastAt).toISOString(),
    topPaths: topEntries(paths),
    topGroups: [...groups.values()].sort((a, b) => b.count - a.count || b.maxDurationMs - a.maxDurationMs).slice(0, 20),
  };
}

function toInteger(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : null;
}

function checkResult(id, title, status, summary, metrics = {}, items = []) {
  return {
    id,
    title,
    status,
    summary,
    metrics,
    ...(items.length ? { items } : {}),
  };
}

function evaluateServices(systemd) {
  if (!systemd?.available) {
    return checkResult('services', '服务', 'unknown', 'systemctl 不可用，无法读取服务状态', {
      total: SERVICES.length,
      reason: 'systemctl_unavailable',
    });
  }

  const items = SERVICES.map(({ unit, label }) => {
    const properties = systemd.services?.[unit];
    if (!properties || properties.error) {
      return { unit, label, status: 'unknown', reason: 'unit_unreadable' };
    }
    if (properties.LoadState === 'not-found') {
      return { unit, label, status: 'fail', reason: 'unit_missing' };
    }
    const activeState = properties.ActiveState || 'unknown';
    const subState = properties.SubState || '';
    const restarts = toInteger(properties.NRestarts) ?? 0;
    let status = 'ok';
    let reason;
    if (activeState !== 'active') {
      status = ['failed', 'inactive', 'dead'].includes(activeState) ? 'fail' : 'warn';
      reason = status === 'fail' ? 'service_inactive' : 'service_transitioning';
    } else if (!['running', 'listening', 'active'].includes(subState)) {
      status = 'warn';
      reason = 'service_unstable';
    }
    if (restarts >= DEFAULTS.restartsWarn) {
      status = worstStatus([status, 'warn']);
      reason ??= 'restarts_high';
    }
    return { unit, label, status, activeState, subState, restarts, ...(reason ? { reason } : {}) };
  });

  const running = items.filter((item) => item.status === 'ok').length;
  const status = worstStatus(items.map((item) => item.status));
  const abnormal = items.filter((item) => item.status !== 'ok').map((item) => item.label);
  const summary =
    status === 'ok'
      ? `${running}/${items.length} 个服务运行中`
      : `${running}/${items.length} 个服务运行中，异常：${abnormal.join('、')}`;
  return checkResult('services', '服务', status, summary, { running, total: items.length }, items);
}

function evaluateExternalReview(systemd, now, timestamp) {
  const timer = TIMERS.find((entry) => entry.review);
  const ageSeconds = Math.floor(now.valueOf() / 1000) - timestamp;
  const checks = [systemd?.timers?.[timer.unit], systemd?.jobs?.[timer.service]];
  const result = (status, reason, summary) =>
    checkResult('review', '外部审核', status, summary, { reason, ageSeconds, maxAgeSeconds: timer.maxLastRunSeconds });
  if (!Number.isSafeInteger(timestamp) || timestamp <= 0 || ageSeconds < 0) {
    return result('fail', 'invalid_check_time', '外部审核预检时间无效');
  }
  if (ageSeconds > timer.maxLastRunSeconds) {
    return result('fail', 'review_stale', '外部审核最近一次成功预检已超时');
  }
  if (!systemd?.available || checks.some((unit) => !unit || unit.error || !unit.LoadState || !unit.ActiveState)) {
    return result('unknown', 'unit_unreadable', '无法核对本地审核单元');
  }
  const stopped = (unit) =>
    unit.ActiveState === 'inactive' &&
    (unit.LoadState === 'not-found' ||
      (['loaded', 'masked'].includes(unit.LoadState) &&
        ['disabled', 'static', 'masked', 'masked-runtime'].includes(unit.UnitFileState)));
  if (!checks.every(stopped)) return result('fail', 'review_conflict', '本地审核单元未完全停用');
  return result('ok', 'review_recent', `外部审核在 ${ageSeconds} 秒前预检成功，本地审核已停用`);
}

function evaluateTimers(systemd, now, timers) {
  if (!systemd?.available) {
    return checkResult('timers', '计时器', 'unknown', 'systemctl 不可用，无法读取计时器状态', {
      total: timers.length,
      reason: 'systemctl_unavailable',
    });
  }

  const items = timers.map((timer) => {
    const properties = systemd.timers?.[timer.unit];
    if (!properties || properties.error) {
      return { unit: timer.unit, label: timer.label, status: 'unknown', reason: 'unit_unreadable' };
    }
    if (properties.LoadState === 'not-found') {
      return { unit: timer.unit, label: timer.label, status: 'fail', reason: 'timer_missing' };
    }

    let status = 'ok';
    const reasons = [];
    if (properties.ActiveState !== 'active') {
      status = 'fail';
      reasons.push('timer_inactive');
    }
    if (properties.UnitFileState && properties.UnitFileState !== 'enabled') {
      status = worstStatus([status, 'warn']);
      reasons.push('timer_disabled');
    }

    const next = microsToDate(properties.NextElapseUSecRealtime);
    const last = microsToDate(properties.LastTriggerUSec);
    // A calendar timer can have no next elapse until the current oneshot exits.
    if (!next && properties.ActiveState === 'active' && properties.SubState === 'running' && last) {
      reasons.push('timer_running');
    } else if (!next) {
      status = worstStatus([status, 'fail']);
      reasons.push('timer_missing_next');
    } else if (next.valueOf() < now.valueOf() - MINUTE) {
      status = worstStatus([status, 'fail']);
      reasons.push('timer_overdue');
    } else if ((next.valueOf() - now.valueOf()) / 1000 > timer.maxNextSeconds) {
      status = worstStatus([status, 'fail']);
      reasons.push('timer_next_too_far');
    }

    if (!last) {
      status = worstStatus([status, 'unknown']);
      reasons.push('timer_never_triggered');
    } else if ((now.valueOf() - last.valueOf()) / 1000 > timer.maxLastRunSeconds) {
      status = worstStatus([status, 'fail']);
      reasons.push('timer_stale');
    }

    return {
      unit: timer.unit,
      label: timer.label,
      status,
      nextAt: next ? next.toISOString() : null,
      lastTriggerAt: last ? last.toISOString() : null,
      reasons,
    };
  });

  const scheduled = items.filter((item) => item.status === 'ok').length;
  const status = worstStatus(items.map((item) => item.status));
  const abnormal = items.filter((item) => item.status !== 'ok').map((item) => item.label);
  const summary =
    status === 'ok'
      ? `${scheduled}/${items.length} 个计时器已排期或正在执行`
      : `${scheduled}/${items.length} 个计时器正常，异常：${abnormal.join('、')}`;
  return checkResult('timers', '计时器', status, summary, { scheduled, total: items.length }, items);
}

function evaluateJobs(systemd, now, timers) {
  if (!systemd?.available) {
    return checkResult('jobs', '定时任务', 'unknown', 'systemctl 不可用，无法读取定时任务结果', {
      total: timers.length,
      reason: 'systemctl_unavailable',
    });
  }

  const items = timers.map((timer) => {
    const properties = systemd.jobs?.[timer.service];
    if (!properties || properties.error) {
      return { unit: timer.service, label: timer.label, status: 'unknown', reason: 'unit_unreadable' };
    }
    if (properties.LoadState === 'not-found') {
      return { unit: timer.service, label: timer.label, status: 'unknown', reason: 'unit_missing' };
    }

    const running = ['activating', 'active'].includes(properties.ActiveState);
    const result = properties.Result || null;
    const exited = microsToDate(properties.ExecMainExitTimestamp);
    let status = 'ok';
    const reasons = [];

    if (running) {
      reasons.push('job_running');
    } else if (!exited) {
      status = 'unknown';
      reasons.push('job_never_ran');
    } else {
      if (result && result !== 'success') {
        status = 'warn';
        reasons.push('job_failed');
      }
      if ((now.valueOf() - exited.valueOf()) / 1000 > timer.maxLastRunSeconds) {
        status = 'fail';
        reasons.push('job_stale');
      }
    }

    return {
      unit: timer.service,
      label: timer.label,
      status,
      result,
      running,
      lastExitAt: exited ? exited.toISOString() : null,
      reasons,
    };
  });

  const succeeded = items.filter((item) => item.status === 'ok').length;
  const status = worstStatus(items.map((item) => item.status));
  const abnormal = items.filter((item) => item.status !== 'ok').map((item) => item.label);
  const summary =
    status === 'ok'
      ? `${succeeded}/${items.length} 个任务最近一次成功`
      : `${succeeded}/${items.length} 个任务正常，异常：${abnormal.join('、')}`;
  return checkResult('jobs', '定时任务', status, summary, { succeeded, total: items.length }, items);
}

function evaluateHttp(http) {
  if (!http?.available || !Array.isArray(http.checks) || http.checks.length === 0) {
    return checkResult('http', '回环探针', 'unknown', '回环探针不可用，未取得响应数据', {
      reason: 'probe_unavailable',
    });
  }

  const items = http.checks.map((probe) => {
    if (probe.error) {
      return { id: probe.id, label: probe.label, status: 'fail', error: probe.error };
    }
    let status = 'ok';
    let reason;
    if (probe.httpStatus !== 200 || probe.bodyOk === false) {
      status = 'fail';
      reason = 'probe_failed';
    } else if (probe.durationMs > DEFAULTS.probeFailMs) {
      status = 'fail';
      reason = 'probe_slow';
    } else if (probe.durationMs > DEFAULTS.probeWarnMs) {
      status = 'warn';
      reason = 'probe_slow';
    }
    return {
      id: probe.id,
      label: probe.label,
      status,
      httpStatus: probe.httpStatus,
      durationMs: probe.durationMs,
      ...(reason ? { reason } : {}),
    };
  });

  const status = worstStatus(items.map((item) => item.status));
  const summary = items
    .map((item) => (item.status === 'fail' ? `${item.label} 异常` : `${item.label} ${item.durationMs}ms`))
    .join('，');
  return checkResult('http', '回环探针', status, summary, { total: items.length }, items);
}

function evaluateTraffic(snapshot) {
  const log = snapshot.accessLog;
  if (!log || log.status !== 'ok') {
    const sources = log?.sources ?? [];
    return checkResult('traffic', '源站 5xx', 'unknown', 'nginx 访问日志不可用，未取得 5xx 数据', {
      reason: log?.reason ?? 'access_log_missing',
      sources,
      coverage: { complete: false, firstAt: null, lastAt: null, sources },
    });
  }
  if (!log.requests) {
    const sources = log.sources ?? [];
    return checkResult('traffic', '源站 5xx', 'unknown', '统计窗口内没有可用的访问日志记录', {
      reason: 'no_requests',
      sources,
      coverage: { complete: false, firstAt: null, lastAt: null, sources },
    });
  }

  const ratio = log.serverErrors / log.requests;
  let status = 'ok';
  let reason;
  if (log.serverErrors > 0) {
    status = log.serverErrors >= DEFAULTS.trafficFailCount || ratio >= DEFAULTS.trafficFailRatio ? 'fail' : 'warn';
    reason = 'server_errors';
  }

  const since = new Date(snapshot.window.since).valueOf();
  const availableFrom = log.availableFrom ?? log.firstAt;
  const first = availableFrom ? new Date(availableFrom).valueOf() : NaN;
  const complete = Number.isFinite(first) && first <= since + DEFAULTS.accessCoverageToleranceMs;
  if (!complete && status === 'ok') {
    status = 'warn';
    reason = 'coverage_partial';
  }

  const percent = (ratio * 100).toFixed(2);
  const summary = `源站 5xx ${log.serverErrors}/${log.requests}（${percent}%）${complete ? '' : '，日志覆盖不完整'}`;
  return checkResult('traffic', '源站 5xx', status, summary, {
    requests: log.requests,
    serverErrors: log.serverErrors,
    clientErrors: log.clientErrors,
    ratio,
    topServerErrorPaths: log.topServerErrorPaths ?? [],
    coverage: {
      complete,
      availableFrom: availableFrom ?? null,
      availableTo: log.availableTo ?? null,
      firstAt: log.firstAt ?? null,
      lastAt: log.lastAt ?? null,
      sources: log.sources ?? [],
    },
    ...(reason ? { reason } : {}),
  });
}

function evaluateLatency(snapshot) {
  const slow = snapshot.slowLog;
  if (!slow || slow.status !== 'ok') {
    return checkResult('latency', '慢请求抽样', 'unknown', 'API 慢请求日志不可用，未取得耗时样本', {
      reason: slow?.reason ?? 'slow_log_missing',
      thresholdMs: slow?.thresholdMs ?? DEFAULTS.slowThresholdMs,
    });
  }

  let status = 'ok';
  let reason;
  if (slow.samples >= DEFAULTS.slowFailCount || slow.maxDurationMs >= DEFAULTS.slowFailMaxMs) {
    status = 'fail';
    reason = 'slow_samples';
  } else if (slow.samples >= DEFAULTS.slowWarnCount || slow.maxDurationMs >= DEFAULTS.slowWarnMaxMs) {
    status = 'warn';
    reason = 'slow_samples';
  }
  if (slow.truncated) {
    status = worstStatus([status, 'unknown']);
    reason = 'slow_log_truncated';
  }
  if (slow.coversWindow === false) {
    status = worstStatus([status, 'unknown']);
    reason = 'slow_log_coverage_partial';
  }

  const threshold = slow.thresholdMs ?? DEFAULTS.slowThresholdMs;
  const summary = `慢请求样本 ${slow.samples} 条，最大 ${slow.maxDurationMs}ms（阈值 ${threshold}ms，非全量）`;
  return checkResult('latency', '慢请求抽样', status, summary, {
    samples: slow.samples,
    maxDurationMs: slow.maxDurationMs,
    skipped: slow.skipped ?? 0,
    thresholdMs: threshold,
    topPaths: slow.topPaths ?? [],
    topGroups: slow.topGroups ?? [],
    sampled: true,
    fullDistribution: false,
    coversWindow: slow.coversWindow ?? null,
    ...(reason ? { reason } : {}),
  });
}

function evaluatePublications(snapshot) {
  const database = snapshot.database;
  if (!database || database.status !== 'ok') {
    const reason = database?.status === 'error' ? 'database_error' : 'database_missing';
    return checkResult(
      'publications',
      '发布阻塞',
      database?.status === 'error' ? 'fail' : 'unknown',
      database?.status === 'error' ? '数据库只读查询失败，无法确认发布阻塞' : 'DATABASE_URL 未配置，无法确认发布阻塞',
      {
        reason: database?.reason ?? reason,
      },
    );
  }

  const blocked = (database.submissionsBlocked ?? 0) + (database.bulkBlocked ?? 0);
  const pending = (database.submissionsPending ?? 0) + (database.bulkPending ?? 0);
  const oldest = Number.isFinite(database.oldestBlockedHours) ? Math.max(0, database.oldestBlockedHours) : 0;
  let status = 'ok';
  let reason;
  if (blocked > 0) {
    status = blocked >= DEFAULTS.publicationFailCount || oldest >= DEFAULTS.publicationFailAgeHours ? 'fail' : 'warn';
    reason = 'publication_blocked';
  }

  const summary = `发布阻塞 ${blocked} 条，待重试 ${pending} 条`;
  return checkResult('publications', '发布阻塞', status, summary, {
    blocked,
    pending,
    submissionsBlocked: database.submissionsBlocked ?? 0,
    bulkBlocked: database.bulkBlocked ?? 0,
    oldestBlockedHours: oldest,
    ...(reason ? { reason } : {}),
  });
}

function evaluateBackup(snapshot, now) {
  const backup = snapshot.backup;
  if (!backup) {
    return checkResult('backup', '数据库备份', 'unknown', '缺少备份观测数据', { reason: 'backup_missing' });
  }

  const attempt = backup.lastAttempt ?? null;
  const running = attempt?.active === true;
  const attemptFailed = !running && typeof attempt?.result === 'string' && attempt.result !== 'success';
  let newest = backup.newestAt ? new Date(backup.newestAt) : null;
  let verified = backup.status === 'ok';
  let status;
  let reason;

  if (backup.status === 'ok') {
    if (!newest || Number.isNaN(newest.valueOf())) {
      return checkResult('backup', '数据库备份', 'fail', 'R2 备份桶中没有可识别的数据库归档', {
        verified: true,
        count: backup.count ?? 0,
        reason: 'empty_bucket',
      });
    }
  } else if (newest && !Number.isNaN(newest.valueOf())) {
    verified = false;
  } else if (attempt?.at && attempt.result === 'success') {
    newest = new Date(attempt.at);
    verified = false;
    reason = 'r2_unverified';
  } else if (attemptFailed) {
    return checkResult('backup', '数据库备份', 'fail', '最近一次备份任务失败，且没有可核验的 R2 归档', {
      verified: false,
      lastAttempt: attempt,
      reason: 'backup_failed',
    });
  } else {
    return checkResult('backup', '数据库备份', 'unknown', '缺少 R2 与任务成功记录，无法确认备份新鲜度', {
      verified: false,
      lastAttempt: attempt,
      reason: backup.reason ?? 'backup_unobserved',
    });
  }

  const ageHours = Math.max(0, hoursBetween(newest, now));
  status = ageHours > DEFAULTS.backupFailAgeHours ? 'fail' : ageHours > DEFAULTS.backupWarnAgeHours ? 'warn' : 'ok';
  if (status === 'fail') reason = 'backup_stale';
  else if (status === 'warn') reason = 'backup_old';
  if (!verified) {
    status = worstStatus([status, 'warn']);
    reason ??= 'r2_unverified';
  }
  if (attemptFailed) {
    status = worstStatus([status, 'warn']);
    reason ??= 'backup_job_failed';
  }

  const source = verified ? 'R2 对象列表' : '任务成功时间（R2 未核验）';
  const summary = `最新归档 ${ageHours.toFixed(1)} 小时前（${source}）`;
  return checkResult('backup', '数据库备份', status, summary, {
    verified,
    ageHours,
    newestAt: newest.toISOString(),
    newestKey: backup.newestKey ?? null,
    count: backup.count ?? null,
    bytes: backup.bytes ?? null,
    lastAttempt: attempt,
    source,
    ...(reason ? { reason } : {}),
  });
}

export function evaluate(snapshot, options = {}) {
  const now = new Date(options.now ?? snapshot.generatedAt ?? Date.now());
  const window = snapshot.window ?? {
    hours: options.windowHours ?? DEFAULTS.windowHours,
    since: new Date(now.valueOf() - (options.windowHours ?? DEFAULTS.windowHours) * HOUR).toISOString(),
    until: now.toISOString(),
  };

  const external = options.externalReviewAt !== undefined;
  const timers = external ? TIMERS.filter((timer) => !timer.review) : TIMERS;
  const checks = [
    evaluateServices(snapshot.systemd),
    evaluateTimers(snapshot.systemd, now, timers),
    evaluateJobs(snapshot.systemd, now, timers),
    ...(external ? [evaluateExternalReview(snapshot.systemd, now, options.externalReviewAt)] : []),
    evaluateHttp(snapshot.http),
    evaluateTraffic({ ...snapshot, window }),
    evaluateLatency(snapshot),
    evaluatePublications(snapshot),
    evaluateBackup(snapshot, now),
  ];

  const overallStatus = worstStatus(checks.map((check) => check.status));
  const traffic = checks.find((check) => check.id === 'traffic');
  const latency = checks.find((check) => check.id === 'latency');
  const backup = checks.find((check) => check.id === 'backup');

  return {
    schema: SCHEMA,
    generatedAt: now.toISOString(),
    window,
    overall: {
      status: overallStatus,
      exitCode: EXIT_CODES[overallStatus],
    },
    checks,
    coverage: {
      http5xx: {
        source: 'nginx_access_log',
        complete: traffic.metrics.coverage?.complete ?? false,
        sources: traffic.metrics.coverage?.sources ?? [],
        note: '源站 nginx 访问日志；不包含 Cloudflare 边缘生成的错误，也不包含直连 R2 的媒体请求。',
      },
      latency: {
        source: 'api_slow_request_log',
        kind: 'sampled',
        fullDistribution: false,
        thresholdMs: latency.metrics.thresholdMs ?? DEFAULTS.slowThresholdMs,
        coversWindow: latency.metrics.coversWindow ?? null,
        note: '只记录超过 SLOW_REQUEST_LOG_MS 的请求，是抽样而非全量延迟；nginx 日志未配置 $request_time。',
      },
      backup: {
        source: backup.metrics.verified ? 'r2_listing' : 'systemd_last_success',
        verified: Boolean(backup.metrics.verified),
      },
    },
    notes: [
      '巡检只读：仅 systemctl show、journalctl、只读 SELECT、回环 GET 与 R2 ListObjectsV2。',
      '输出不包含客户端 IP、原始查询串、Cookie、日志正文或任何凭证。',
      '缺少观测数据时该项记为 unknown，不会当作通过。',
      '慢请求是超过阈值的抽样，不能替代全量耗时；5xx 只覆盖源站 nginx 日志。',
    ],
  };
}

export function formatReport(report) {
  const marks = { ok: 'ok', warn: 'warn', fail: 'fail', unknown: 'unknown' };
  const lines = [`运营巡检 ${report.generatedAt}（窗口 ${report.window.hours} 小时）`];
  for (const check of report.checks) {
    lines.push(`[${marks[check.status] ?? check.status}] ${check.title}: ${check.summary}`);
  }
  if (report.notes?.length) {
    lines.push('', '说明：');
    for (const note of report.notes) lines.push(`- ${note}`);
  }
  lines.push('', `结论: ${report.overall.status}（exit ${report.overall.exitCode}）`);
  return lines.join('\n');
}

export function exitCodeFor(status) {
  return EXIT_CODES[status] ?? 3;
}
