import { join } from 'node:path';

import { isMain, parseArgs, root, run } from './check-common.mjs';

const HELP = `用法：node scripts/quality/check.mjs [--all] [--base <提交>]

依次运行 ESLint、Prettier 格式检查、架构边界、组件隔离、SEO 结构、Astro 模板诊断和质量测试。
默认按 Git 基线做增量检查；--all 让 ESLint 与 Prettier 扫描全部源码。`;

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(HELP);
    return;
  }
  if (options.updateBaseline) throw new Error('日常检查不能写基线；请使用 pnpm baseline:update。');

  const forwarded = [];
  if (options.all) forwarded.push('--all');
  if (options.base) forwarded.push('--base', options.base);

  const steps = [
    ['lint.mjs', forwarded],
    ['format.mjs', forwarded],
    ['check-architecture.mjs', []],
    ['check-ui.mjs', []],
    ['check-seo.mjs', []],
    ['astro-check.mjs', []],
    ['check-tests.mjs', []],
  ];
  for (const [script, args] of steps) {
    const result = run(process.execPath, [join(root, 'scripts', 'quality', script), ...args], {
      cwd: root,
      allowFailure: true,
      timeout: 900_000,
      stdio: 'inherit',
    });
    if (result.status !== 0) {
      process.exitCode = 1;
      return;
    }
  }
}

if (isMain(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`质量检查失败：${error.message}`);
    process.exitCode = 1;
  }
}
