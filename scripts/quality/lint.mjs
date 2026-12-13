import { relative } from 'node:path';

import { ESLint } from 'eslint';

import {
  LINT_EXTENSIONS,
  exitFor,
  finishCheck,
  isMain,
  listQualityFiles,
  parseArgs,
  root,
  toPosix,
} from './check-common.mjs';

const HELP = `用法：node scripts/quality/lint.mjs [--all] [--base <提交>] [--update-baseline]

默认只检查相对基线变动的文件（基线取 --base、QUALITY_BASE_SHA，或 origin/main）。
--all             检查全部纳入版本管理的源码
--base <提交>     指定增量基线
--update-baseline 用全量结果重写 ESLint 基线，需同时使用 --all`;

function keyOf(finding) {
  return `${finding.file}\u0000${finding.rule}`;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(HELP);
    return;
  }
  if (options.updateBaseline && !options.all) {
    throw new Error('--update-baseline 必须与 --all 一起使用，避免把未检查文件从基线中删掉。');
  }

  const { files, mode } = listQualityFiles({
    all: options.all,
    base: options.base,
    extensions: LINT_EXTENSIONS,
  });
  if (files.length === 0) {
    console.log(`ESLint：${mode}，没有需要检查的文件。`);
    return;
  }

  const eslint = new ESLint({ cwd: root, errorOnUnmatchedPattern: false, warnIgnored: false });
  const results = await eslint.lintFiles(files);
  const findings = [];
  for (const result of results) {
    const file = toPosix(relative(root, result.filePath));
    for (const message of result.messages) {
      findings.push({
        file,
        line: message.line,
        rule: message.ruleId ?? 'eslint:fatal',
        detail: message.message,
      });
    }
  }

  const result = finishCheck({
    name: 'lint',
    label: 'ESLint',
    findings,
    keyOf,
    updateBaseline: options.updateBaseline,
    checked: results.length,
    mode,
    partial: !options.all,
  });
  exitFor(result);
}

if (isMain(import.meta.url)) {
  main().catch((error) => {
    console.error(`ESLint 检查失败：${error.message}`);
    process.exitCode = 1;
  });
}
