import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

import { exitFor, finishCheck, isMain, parseArgs, root, run, stripAnsi } from './check-common.mjs';

const HELP = `用法：node scripts/quality/astro-check.mjs [--update-baseline]

运行 apps/web 的 astro check，检查 .astro 模板诊断和 frontmatter 类型。
历史诊断由 scripts/quality/baseline.json 限定，只对新增诊断返回非零退出码。`;

const HEADER_PATTERN = /^(.+?):(\d+):(\d+) - (error|warning|hint)(?: ([^:]+))?: (.*)$/;

export function parseAstroDiagnostics(output) {
  const diagnostics = [];
  for (const line of stripAnsi(output).split(/\r?\n/)) {
    const match = line.match(HEADER_PATTERN);
    if (!match) continue;
    const [, file, lineNumber, columnNumber, severity, rawCode, message] = match;
    diagnostics.push({
      file: file.split('\\').join('/'),
      line: Number(lineNumber),
      column: Number(columnNumber),
      severity,
      code: (rawCode ?? 'unknown').trim(),
      message: message.trim(),
    });
  }
  return diagnostics;
}

export function astroKeyOf(finding) {
  return `${finding.file}\u0000${finding.rule}`;
}

function locateCheckBinary(webDir) {
  const require = createRequire(join(webDir, 'package.json'));
  let entry;
  try {
    entry = require.resolve('@astrojs/check');
  } catch {
    throw new Error('未安装 @astrojs/check，请先在工作区根目录执行 pnpm install。');
  }
  const binary = resolve(dirname(entry), '..', 'bin', 'astro-check.js');
  if (!existsSync(binary)) throw new Error(`找不到 astro-check 可执行文件：${binary}`);
  return binary;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(HELP);
    return;
  }

  const webDir = join(root, 'apps', 'web');
  const binary = locateCheckBinary(webDir);
  const result = run(process.execPath, [binary, '--root', webDir, '--minimumFailingSeverity', 'hint'], {
    cwd: webDir,
    allowFailure: true,
    timeout: 900_000,
  });
  const output = stripAnsi(`${result.stdout ?? ''}${result.stderr ?? ''}`);
  const diagnostics = parseAstroDiagnostics(output);
  if (diagnostics.length === 0 && result.status !== 0) {
    throw new Error(`astro check 异常退出（退出码 ${result.status}）：\n${output.trim().slice(-4000)}`);
  }

  const counted = output.match(/Result \((\d+) files?\)/);
  const checked = counted ? Number(counted[1]) : new Set(diagnostics.map((entry) => entry.file)).size;
  const findings = diagnostics.map((entry) => ({
    ...entry,
    rule: `astro:${entry.severity}:${entry.code}`,
    detail: entry.message,
  }));
  const checkResult = finishCheck({
    name: 'astro',
    label: 'Astro 模板',
    findings,
    keyOf: astroKeyOf,
    updateBaseline: options.updateBaseline,
    checked,
    mode: '全量',
    baselinePathOf: (finding) => `apps/web/${finding.file}`,
  });
  exitFor(checkResult);
}

if (isMain(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`Astro 模板检查失败：${error.message}`);
    process.exitCode = 1;
  }
}
