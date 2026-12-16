import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { readdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { DATABASE_QUERY, probe } from '../../ops/health/collect.mjs';
import { parseArgs } from '../../ops/health/check.mjs';
import { demoSnapshot } from '../../ops/health/demo.mjs';
import {
  SCHEMA,
  TIMERS,
  evaluate,
  formatReport,
  microsToDate,
  parseAccessTime,
  parseNginxAccess,
  parseSlowRequests,
  parseSystemctlShow,
} from '../../ops/health/lib.mjs';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const checkScript = join(repoRoot, 'ops', 'health', 'check.mjs');
const now = new Date('2026-12-13T04:00:00.000Z');

function healthy() {
  return demoSnapshot('healthy', now);
}

test('systemctl --timestamp=unix uses both UTC calendar strings and epoch seconds on the same host', () => {
  const fields = parseSystemctlShow(
    'NextElapseUSecRealtime=Sun 2026-12-13 19:30:00 UTC\nLastTriggerUSec=Sat 2026-12-12 19:30:00 UTC\nExecMainExitTimestamp=@1797103811\n',
  );
  assert.equal(microsToDate(fields.NextElapseUSecRealtime).toISOString(), '2026-12-13T19:30:00.000Z');
  assert.equal(microsToDate(fields.LastTriggerUSec).toISOString(), '2026-12-12T19:30:00.000Z');
  assert.equal(microsToDate(fields.ExecMainExitTimestamp).toISOString(), '2026-12-12T19:30:11.000Z');
  assert.equal(microsToDate('n/a'), null);
});

function checkOf(report, id) {
  const check = report.checks.find((item) => item.id === id);
  assert.ok(check, `missing check ${id}`);
  return check;
}

test('healthy demo snapshot passes every check', () => {
  const report = evaluate(healthy(), { now });

  assert.equal(report.schema, SCHEMA);
  assert.equal(report.overall.status, 'ok');
  assert.equal(report.overall.exitCode, 0);
  assert.equal(report.checks.length, 8);
  for (const check of report.checks) assert.equal(check.status, 'ok', check.id);
  assert.equal(report.coverage.latency.kind, 'sampled');
  assert.equal(report.coverage.latency.fullDistribution, false);
  assert.equal(report.coverage.http5xx.complete, true);
  assert.equal(report.coverage.backup.verified, true);
});

test('missing systemd observations become unknown, never pass', () => {
  const snapshot = healthy();
  snapshot.systemd = { available: false, services: {}, timers: {}, jobs: {} };
  const report = evaluate(snapshot, { now });

  for (const id of ['services', 'timers', 'jobs']) assert.equal(checkOf(report, id).status, 'unknown');
  assert.equal(report.overall.status, 'unknown');
  assert.equal(report.overall.exitCode, 3);
});

test('a failed or unstable service fails the service check', () => {
  const snapshot = healthy();
  const web = snapshot.systemd.services['dafeiyu-v2-web.service'];
  web.ActiveState = 'failed';
  web.SubState = 'failed';
  web.NRestarts = '5';

  const report = evaluate(snapshot, { now });
  assert.equal(checkOf(report, 'services').status, 'fail');
  assert.equal(report.overall.status, 'fail');
  assert.equal(report.overall.exitCode, 2);
});

test('an inactive or overdue timer fails the timer check', () => {
  const snapshot = healthy();
  const timer = snapshot.systemd.timers['dafeiyu-v2-video-sync.timer'];
  timer.ActiveState = 'inactive';
  timer.NextElapseUSecRealtime = '';

  const report = evaluate(snapshot, { now });
  const check = checkOf(report, 'timers');
  assert.equal(check.status, 'fail');
  assert.ok(check.items.find((item) => item.unit === 'dafeiyu-v2-video-sync.timer').reasons.includes('timer_inactive'));
});

test('external review replaces only the local audit pair and requires a recent scheduled check', () => {
  const snapshot = healthy();
  const { timers, jobs } = snapshot.systemd;
  const seconds = now.valueOf() / 1000;
  const run = (at) => evaluate(snapshot, { now, externalReviewAt: at });
  const absent = { LoadState: 'not-found', ActiveState: 'inactive' };
  timers['dafeiyu-v2-editorial.timer'] = absent;
  jobs['dafeiyu-v2-editorial.service'] = absent;
  assert.equal(run().overall.status, 'fail');
  for (const arg of ['--external-review-at', '--external-review-at=0', '--external-review-at=invalid']) {
    assert.throws(() => parseArgs([arg]), /external-review-at/);
  }
  const proof = parseArgs([`--external-review-at=${seconds - 300}`]);
  const report = evaluate(snapshot, { now, ...proof });
  assert.equal(report.overall.status, 'ok');
  assert.equal(checkOf(report, 'timers').metrics.total, 5);
  assert.equal(checkOf(report, 'jobs').metrics.total, 5);
  assert.equal(checkOf(report, 'review').metrics.ageSeconds, 300);
  for (const at of [seconds - 1801, seconds + 1, null, 0]) assert.equal(run(at).overall.status, 'fail');
  timers['dafeiyu-v2-video-sync.timer'].ActiveState = 'inactive';
  assert.equal(run(seconds).overall.status, 'fail');
});

test('external review fails closed on conflicting or unobserved local scheduling', () => {
  const snapshot = healthy();
  const { timers, jobs } = snapshot.systemd;
  const check = () => checkOf(evaluate(snapshot, { now, externalReviewAt: now.valueOf() / 1000 }), 'review');
  const stopped = { LoadState: 'loaded', ActiveState: 'inactive', UnitFileState: 'disabled' };
  const name = 'dafeiyu-v2-editorial';
  jobs[`${name}.service`] = { ...stopped, UnitFileState: 'static' };
  assert.equal(check().status, 'fail');
  timers[`${name}.timer`] = { ...stopped, UnitFileState: 'enabled' };
  assert.equal(check().status, 'fail');
  timers[`${name}.timer`] = stopped;
  assert.equal(check().status, 'ok');
  jobs[`${name}.service`] = { ...stopped, ActiveState: 'activating' };
  assert.equal(check().status, 'fail');
  jobs[`${name}.service`] = { error: true };
  assert.equal(check().status, 'unknown');
});

test('a running timer may wait for its oneshot to finish, but stale or unscheduled timers still fail', () => {
  const snapshot = healthy();
  const timer = snapshot.systemd.timers['dafeiyu-v2-editorial.timer'];
  timer.SubState = 'running';
  timer.NextElapseUSecRealtime = '';
  timer.LastTriggerUSec = String((now.valueOf() - 5000) * 1000);
  const status = () => checkOf(evaluate(snapshot, { now }), 'timers').status;
  assert.equal(status(), 'ok');
  timer.SubState = 'waiting';
  assert.equal(status(), 'fail');
  timer.SubState = 'running';
  timer.LastTriggerUSec = String((now.valueOf() - 3_600_000) * 1000);
  assert.equal(status(), 'fail');
  timer.LastTriggerUSec = '';
  assert.equal(status(), 'fail');
});

test('a recent job failure warns while a stale job fails', () => {
  const warning = healthy();
  warning.systemd.jobs['dafeiyu-v2-issue-reconcile.service'].Result = 'exit-code';
  const warningReport = evaluate(warning, { now });
  assert.equal(checkOf(warningReport, 'jobs').status, 'warn');
  assert.equal(warningReport.overall.exitCode, 1);

  const stale = healthy();
  stale.systemd.jobs['dafeiyu-v2-publication-retry.service'].Result = 'success';
  stale.systemd.jobs['dafeiyu-v2-publication-retry.service'].ExecMainExitTimestamp = String(
    Math.round((now.valueOf() - 3_600_000) * 1000),
  );
  const staleReport = evaluate(stale, { now });
  assert.equal(checkOf(staleReport, 'jobs').status, 'fail');
});

test('real loopback probes distinguish healthy, non-200, invalid payload, timeout and connection failure', async (t) => {
  const server = createServer((req, res) => {
    if (req.url === '/hang') return;
    res.writeHead(req.url === '/error' ? 503 : 200);
    res.end(req.url === '/invalid' ? '{}' : '{"ok":true}');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = (path, timeout = 2000) => probe({ id: 'api', label: 'API', url: base + path, json: true }, timeout);
  assert.equal((await request('/ok')).bodyOk, true);
  assert.equal((await request('/error')).httpStatus, 503);
  assert.equal((await request('/invalid')).bodyOk, false);
  assert.equal((await request('/hang', 100)).error, 'timeout');
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  assert.equal((await request('/offline')).error, 'network');
});

test('a failed loopback probe fails the HTTP check', () => {
  const snapshot = healthy();
  snapshot.http.checks[0] = { id: 'api', label: 'API', error: 'timeout' };
  const report = evaluate(snapshot, { now });
  assert.equal(checkOf(report, 'http').status, 'fail');
});

test('5xx thresholds and partial log coverage are reported', () => {
  const burst = healthy();
  burst.accessLog.requests = 1000;
  burst.accessLog.serverErrors = 50;
  const burstReport = evaluate(burst, { now });
  assert.equal(checkOf(burstReport, 'traffic').status, 'fail');
  assert.equal(checkOf(burstReport, 'traffic').metrics.ratio, 0.05);

  const partial = healthy();
  partial.accessLog.firstAt = new Date(now.valueOf() - 2 * 3_600_000).toISOString();
  partial.accessLog.availableFrom = partial.accessLog.firstAt;
  const partialReport = evaluate(partial, { now });
  const partialCheck = checkOf(partialReport, 'traffic');
  assert.equal(partialCheck.status, 'warn');
  assert.equal(partialCheck.metrics.coverage.complete, false);

  // 窗口开始后一段时间才有请求，不代表日志覆盖不完整。
  const quietStart = healthy();
  quietStart.accessLog.firstAt = new Date(now.valueOf() - 2 * 3_600_000).toISOString();
  const quietReport = evaluate(quietStart, { now });
  assert.equal(checkOf(quietReport, 'traffic').status, 'ok');
  assert.equal(checkOf(quietReport, 'traffic').metrics.coverage.complete, true);

  const empty = healthy();
  empty.accessLog.requests = 0;
  empty.accessLog.serverErrors = 0;
  assert.equal(checkOf(evaluate(empty, { now }), 'traffic').status, 'unknown');
});

test('slow-request samples are warnings and failures, and truncated logs are unknown', () => {
  const warnings = healthy();
  warnings.slowLog.samples = 8;
  warnings.slowLog.maxDurationMs = 12_000;
  assert.equal(checkOf(evaluate(warnings, { now }), 'latency').status, 'warn');

  const failures = healthy();
  failures.slowLog.samples = 20;
  failures.slowLog.maxDurationMs = 20_000;
  assert.equal(checkOf(evaluate(failures, { now }), 'latency').status, 'fail');

  const truncated = healthy();
  truncated.slowLog.samples = 1;
  truncated.slowLog.truncated = true;
  assert.equal(checkOf(evaluate(truncated, { now }), 'latency').status, 'unknown');

  const shortJournal = healthy();
  shortJournal.slowLog.samples = 0;
  shortJournal.slowLog.coversWindow = false;
  const shortReport = evaluate(shortJournal, { now });
  assert.equal(checkOf(shortReport, 'latency').status, 'unknown');
  assert.equal(shortReport.coverage.latency.coversWindow, false);
});

test('blocked publications warn and escalate, and missing database data is unknown', () => {
  const blocked = healthy();
  blocked.database.submissionsBlocked = 1;
  assert.equal(checkOf(evaluate(blocked, { now }), 'publications').status, 'warn');

  const overloaded = healthy();
  overloaded.database.submissionsBlocked = 12;
  overloaded.database.oldestBlockedHours = 30;
  assert.equal(checkOf(evaluate(overloaded, { now }), 'publications').status, 'fail');

  const missing = healthy();
  missing.database = { status: 'missing', reason: 'database_url_missing' };
  const missingReport = evaluate(missing, { now });
  assert.equal(checkOf(missingReport, 'publications').status, 'unknown');
  assert.equal(missingReport.overall.exitCode, 3);

  const failed = healthy();
  failed.database = { status: 'error', reason: 'database_query_failed' };
  assert.equal(checkOf(evaluate(failed, { now }), 'publications').status, 'fail');
});

test('backup freshness uses R2 first, falls back to a successful job run, and never fakes a pass', () => {
  const stale = healthy();
  stale.backup.newestAt = new Date(now.valueOf() - 55 * 3_600_000).toISOString();
  stale.backup.lastAttempt.at = stale.backup.newestAt;
  assert.equal(checkOf(evaluate(stale, { now }), 'backup').status, 'fail');

  const fallback = healthy();
  fallback.backup = {
    status: 'missing',
    reason: 'r2_env_missing',
    lastAttempt: { at: new Date(now.valueOf() - 2 * 3_600_000).toISOString(), result: 'success', active: false },
  };
  const fallbackCheck = checkOf(evaluate(fallback, { now }), 'backup');
  assert.equal(fallbackCheck.status, 'warn');
  assert.equal(fallbackCheck.metrics.verified, false);

  const noEvidence = healthy();
  noEvidence.backup = {
    status: 'missing',
    reason: 'r2_env_missing',
    lastAttempt: { at: new Date(now.valueOf() - 90 * 60_000).toISOString(), result: 'exit-code', active: false },
  };
  assert.equal(checkOf(evaluate(noEvidence, { now }), 'backup').status, 'fail');

  const emptyBucket = healthy();
  emptyBucket.backup.newestAt = null;
  assert.equal(checkOf(evaluate(emptyBucket, { now }), 'backup').status, 'fail');

  const failedJob = healthy();
  failedJob.backup.lastAttempt = {
    at: new Date(now.valueOf() - 60 * 60_000).toISOString(),
    result: 'exit-code',
    active: false,
  };
  assert.equal(checkOf(evaluate(failedJob, { now }), 'backup').status, 'warn');
});

test('systemctl show parsing keeps dotted property values intact', () => {
  const properties = parseSystemctlShow(
    ['ActiveState=active', 'SubState=running', 'ExecMainExitTimestamp=', 'Result=success', 'Description=a=b', ''].join(
      '\n',
    ),
  );
  assert.deepEqual(properties, {
    ActiveState: 'active',
    SubState: 'running',
    ExecMainExitTimestamp: '',
    Result: 'success',
    Description: 'a=b',
  });
});

test('nginx access parsing counts 5xx and drops IPs and query strings', () => {
  const text = [
    '198.51.100.7 - - [11/Dec/2026:20:00:00 +0800] "GET /older.html HTTP/1.1" 200 10 "-" "UA"',
    '198.51.100.7 - - [12/Dec/2026:20:00:00 +0800] "GET /works/example.html?q=token-secret HTTP/1.1" 200 10 "-" "UA"',
    '198.51.100.7 - - [12/Dec/2026:20:01:00 +0800] "GET /api/v1/works?q=token-secret HTTP/1.1" 503 10 "-" "UA"',
    '198.51.100.7 - - [12/Dec/2026:20:02:00 +0800] "POST /submit HTTP/1.1" 500 10 "-" "UA"',
    '198.51.100.7 - - [12/Dec/2026:20:03:00 +0800] "GET /missing HTTP/1.1" 404 10 "-" "UA"',
  ].join('\n');

  const parsed = parseNginxAccess(text, {
    since: new Date(now.valueOf() - 24 * 3_600_000),
    until: now,
  });

  assert.equal(parsed.requests, 4);
  assert.equal(parsed.serverErrors, 2);
  assert.equal(parsed.clientErrors, 1);
  assert.equal(parsed.firstAt, '2026-12-12T12:00:00.000Z');
  assert.equal(parsed.availableFrom, '2026-12-11T12:00:00.000Z');
  assert.equal(parsed.availableTo, '2026-12-12T12:03:00.000Z');
  assert.deepEqual(new Set(parsed.topServerErrorPaths.map((item) => item.path)), new Set(['/api/v1/works', '/submit']));
  const serialized = JSON.stringify(parsed);
  assert.doesNotMatch(serialized, /198\.51\.100\.7/);
  assert.doesNotMatch(serialized, /token-secret/);
  assert.doesNotMatch(serialized, /q=/);
  assert.equal(parseAccessTime('12/Dec/2026:20:00:00 +0800').toISOString(), '2026-12-12T12:00:00.000Z');
});

test('slow-request journal parsing keeps only aggregates and paths', () => {
  const inside = String((now.valueOf() - 3_600_000) * 1000);
  const outside = String((now.valueOf() - 48 * 3_600_000) * 1000);
  const lines = [
    JSON.stringify({
      __REALTIME_TIMESTAMP: inside,
      MESSAGE:
        'API slow request {"method":"GET","path":"/api/v1/works","status":200,"duration_ms":2500,"q":"token-secret"}',
    }),
    JSON.stringify({
      __REALTIME_TIMESTAMP: outside,
      MESSAGE: 'API slow request {"method":"GET","path":"/api/v1/old","status":200,"duration_ms":9000}',
    }),
    JSON.stringify({ __REALTIME_TIMESTAMP: inside, MESSAGE: 'another log line' }),
    'not json',
  ].join('\n');

  const parsed = parseSlowRequests(lines, {
    since: new Date(now.valueOf() - 24 * 3_600_000),
    until: now,
  });

  assert.equal(parsed.samples, 1);
  assert.equal(parsed.maxDurationMs, 2500);
  assert.deepEqual(parsed.topPaths, [{ path: '/api/v1/works', count: 1 }]);
  const serialized = JSON.stringify(parsed);
  assert.doesNotMatch(serialized, /token-secret/);
  assert.doesNotMatch(serialized, /q=/);
});

test('slow samples separate cache outcomes and status without copying identifiers or queries', () => {
  const samples = [
    { path: '/open-api/v1/works/secret.json', status: 304, cache: 'hit' },
    { path: '/open-api/v1/works/hidden.json', status: 304, cache: 'hit' },
    { path: '/open-api/v1/works/secret.json', status: 200, cache: 'cold' },
    { path: '/api/v1/works', status: 'secret', cache: 'secret', q: 'secret' },
  ];
  const parsed = parseSlowRequests(
    samples
      .map((sample) =>
        JSON.stringify({
          MESSAGE: `API slow request ${JSON.stringify({ ...sample, duration_ms: 2300 })}`,
        }),
      )
      .join('\n'),
  );
  assert.equal(parsed.samples, 4);
  assert.equal(parsed.topGroups.length, 3);
  assert.deepEqual(parsed.topGroups[0], {
    path: '/open-api/v1/works/:id.json',
    status: 304,
    cache: 'hit',
    search: false,
    count: 2,
    maxDurationMs: 2300,
  });
  assert.equal(parsed.topGroups.find((group) => group.search).cache, null);
  assert.doesNotMatch(JSON.stringify(parsed), /secret|hidden/);
});

test('text and JSON output stay machine-readable without undefined values', () => {
  const report = evaluate(healthy(), { now });
  const text = formatReport(report);
  assert.match(text, /结论: ok/);
  assert.doesNotMatch(text, /undefined/);

  const degraded = evaluate(demoSnapshot('degraded', now), { now });
  assert.equal(degraded.overall.status, 'fail');
  assert.match(formatReport(degraded), /\[fail\]/);
  assert.doesNotMatch(JSON.stringify(degraded), /undefined/);
});

test('CLI demo runs offline and returns documented exit codes', () => {
  const healthyRun = spawnSync(process.execPath, [checkScript, '--demo', '--json'], { encoding: 'utf8' });
  assert.equal(healthyRun.status, 0, healthyRun.stderr);
  const healthyReport = JSON.parse(healthyRun.stdout);
  assert.equal(healthyReport.overall.status, 'ok');

  const degradedRun = spawnSync(process.execPath, [checkScript, '--demo=degraded', '--json'], { encoding: 'utf8' });
  assert.equal(degradedRun.status, 2, degradedRun.stderr);
  assert.equal(JSON.parse(degradedRun.stdout).overall.status, 'fail');

  const helpRun = spawnSync(process.execPath, [checkScript, '--help'], { encoding: 'utf8' });
  assert.equal(helpRun.status, 0, helpRun.stderr);
  assert.match(helpRun.stdout, /退出码/);

  const invalidRun = spawnSync(process.execPath, [checkScript, '--unknown'], { encoding: 'utf8' });
  assert.equal(invalidRun.status, 64);
  assert.match(invalidRun.stderr, /未知参数/);
});

test('health scripts only read: no file writes, service changes or write SQL', async () => {
  const collector = await readFile(join(repoRoot, 'ops', 'health', 'collect.mjs'), 'utf8');
  const cli = await readFile(checkScript, 'utf8');

  assert.match(collector, /'systemctl',\s*\[\s*'show'/);
  assert.doesNotMatch(collector, /systemctl[^\n]*(restart|start|stop|enable|disable|reload|kill)/i);
  assert.doesNotMatch(`${collector}\n${cli}`, /\b(writeFile|appendFile|unlink|rename|mkdir|rmdir)\b/);
  assert.match(collector, /default_transaction_read_only=on/);
  assert.match(DATABASE_QUERY, /^SELECT\b/i);
  assert.doesNotMatch(DATABASE_QUERY, /\b(INSERT|UPDATE|DELETE|ALTER|DROP|TRUNCATE|CREATE|GRANT)\b/);
});

test('configured timers match the units shipped in ops/systemd', async () => {
  const units = new Set(await readdir(join(repoRoot, 'ops', 'systemd')));
  for (const timer of TIMERS) {
    assert.ok(units.has(timer.unit), `missing ${timer.unit}`);
    assert.ok(units.has(timer.service), `missing ${timer.service}`);
  }
});
