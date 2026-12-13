import { join } from 'node:path';

import { isMain, readBaseline, root, run } from './check-common.mjs';

const HELP = `用法：node scripts/quality/baseline.mjs <show|update>

show   汇总现有基线
update 全量重跑 ESLint、架构、组件、SEO 和 Astro 模板检查，并重写基线。
       更新后必须审查 scripts/quality/baseline.json 的差异。`;

function show() {
  const baseline = readBaseline(root);
  const sections = Object.entries(baseline.sections ?? {});
  if (sections.length === 0) {
    console.log('基线为空。');
    return;
  }
  let total = 0;
  for (const [name, section] of sections) {
    const count = (section.entries ?? []).reduce((sum, entry) => sum + (entry.count ?? 1), 0);
    total += count;
    console.log(
      `${name}: ${section.entries?.length ?? 0} 个指纹，${count} 个问题（更新于 ${section.updatedAt ?? '未知'}）`,
    );
  }
  console.log(`合计：${total} 个问题。`);
}

function update() {
  const steps = [
    ['lint.mjs', ['--all', '--update-baseline']],
    ['check-architecture.mjs', ['--update-baseline']],
    ['check-ui.mjs', ['--update-baseline']],
    ['check-seo.mjs', ['--update-baseline']],
    ['astro-check.mjs', ['--update-baseline']],
  ];
  for (const [script, args] of steps) {
    console.log(`\n更新 ${script} 基线...`);
    const result = run(process.execPath, [join(root, 'scripts', 'quality', script), ...args], {
      cwd: root,
      allowFailure: true,
      stdio: 'inherit',
      timeout: 900_000,
    });
    if (result.status !== 0) {
      throw new Error(`${script} 基线更新失败，请先修复工具错误。`);
    }
  }
  console.log('');
  show();
  console.log('请审查 git diff scripts/quality/baseline.json，确认只新增历史遗留项。');
}

function main() {
  const command = process.argv[2] ?? 'show';
  if (command === '--help' || command === '-h' || command === 'help') {
    console.log(HELP);
    return;
  }
  if (command === 'show') {
    show();
    return;
  }
  if (command === 'update') {
    update();
    return;
  }
  throw new Error(`未知命令：${command}`);
}

if (isMain(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`基线操作失败：${error.message}`);
    process.exitCode = 1;
  }
}
