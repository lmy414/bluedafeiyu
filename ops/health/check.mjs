#!/usr/bin/env node
// 只读运维巡检入口。默认读取本机 systemd、journal、nginx 日志、数据库和 R2；
// 使用 --demo 时完全不接触本机，只用内置样例验证输出和退出码。

import { pathToFileURL } from 'node:url';
import { DEFAULTS, SCHEMA, evaluate, formatReport } from './lib.mjs';

const USAGE = `用法: node ops/health/check.mjs [选项]

  --json                 输出机器可读 JSON（适合巡检任务和监控）
  --demo[=healthy|degraded]
                         使用内置样例，不读取本机状态
  --window-hours=N       统计窗口小时数，默认 ${DEFAULTS.windowHours}，范围 1-168
  --external-review-at=N 外部审核调度最近一次成功预检的 Unix 秒数，同时检查本地审核已停用
  --nginx-log=PATH       覆盖 nginx 访问日志路径，可重复；默认读取 access.log 和 access.log.1
  --max-log-bytes=N      最多读取的日志字节数，默认 67108864
  --probe-timeout-ms=N   回环探针超时毫秒，默认 3000，范围 100-30000
  --help                 显示本帮助

退出码: 0 ok, 1 warn, 2 fail, 3 unknown, 64 参数错误
巡检只读，不启动、停止、重试或备份任何任务。`;

class UsageError extends Error {}

function readInteger(name, value, minimum, maximum) {
  if (value === undefined) throw new UsageError(`${name} 缺少值`);
  if (!/^\d+$/.test(value)) throw new UsageError(`${name} 必须是整数`);
  const number = Number(value);
  if (number < minimum || number > maximum) throw new UsageError(`${name} 必须在 ${minimum}-${maximum} 之间`);
  return number;
}

export function parseArgs(argv) {
  const options = {
    json: false,
    demo: null,
    windowHours: DEFAULTS.windowHours,
    nginxLogs: null,
    maxLogBytes: 64 * 1024 * 1024,
    probeTimeoutMs: 3000,
    help: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    const [name, attached] = argument.includes('=')
      ? [argument.slice(0, argument.indexOf('=')), argument.slice(argument.indexOf('=') + 1)]
      : [argument, undefined];

    if (name === '--help' || name === '-h') {
      options.help = true;
    } else if (name === '--json') {
      options.json = true;
    } else if (name === '--demo') {
      const mode = attached ?? 'healthy';
      if (!['healthy', 'degraded'].includes(mode)) throw new UsageError('--demo 只接受 healthy 或 degraded');
      options.demo = mode;
    } else if (name === '--window-hours') {
      const value = attached ?? argv[++index];
      options.windowHours = readInteger('--window-hours', value, 1, 168);
    } else if (name === '--external-review-at') {
      const value = attached ?? argv[++index];
      options.externalReviewAt = readInteger('--external-review-at', value, 1, 9_999_999_999);
    } else if (name === '--nginx-log') {
      const value = attached ?? argv[++index];
      if (!value) throw new UsageError('--nginx-log 缺少路径');
      options.nginxLogs ??= [];
      options.nginxLogs.push(value);
    } else if (name === '--max-log-bytes') {
      const value = attached ?? argv[++index];
      options.maxLogBytes = readInteger('--max-log-bytes', value, 1024, 1024 * 1024 * 1024);
    } else if (name === '--probe-timeout-ms') {
      const value = attached ?? argv[++index];
      options.probeTimeoutMs = readInteger('--probe-timeout-ms', value, 100, 30_000);
    } else {
      throw new UsageError(`未知参数: ${argument}`);
    }
  }

  return options;
}

export async function main(argv = process.argv.slice(2)) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error(`参数错误: ${error.message}`);
    console.error('');
    console.error(USAGE);
    return 64;
  }

  if (options.help) {
    console.log(USAGE);
    return 0;
  }

  try {
    let report;
    if (options.demo) {
      const now = new Date();
      const { demoSnapshot } = await import('./demo.mjs');
      report = evaluate(demoSnapshot(options.demo, now), { now, externalReviewAt: options.externalReviewAt });
    } else {
      const { collect } = await import('./collect.mjs');
      report = await collect(options);
    }
    const output = options.json ? JSON.stringify(report, null, 2) : formatReport(report);
    process.stdout.write(`${output}\n`);
    return report.overall.exitCode;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (options.json) {
      const failed = {
        schema: SCHEMA,
        generatedAt: new Date().toISOString(),
        overall: { status: 'fail', exitCode: 2 },
        error: 'internal_error',
        checks: [],
      };
      process.stdout.write(`${JSON.stringify(failed, null, 2)}\n`);
    }
    console.error(`运营巡检失败: ${message}`);
    return 2;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  process.exitCode = await main();
}
