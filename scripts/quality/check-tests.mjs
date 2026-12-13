import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { isMain, root, run } from './check-common.mjs';

export function listQualityTestFiles(rootDir = root) {
  const directory = join(rootDir, 'tests', 'quality');
  if (!existsSync(directory)) return [];
  return readdirSync(directory)
    .filter((file) => file.endsWith('.test.mjs'))
    .sort()
    .map((file) => join(directory, file));
}

function main() {
  const files = listQualityTestFiles();
  if (files.length === 0) throw new Error('没有找到 tests/quality/*.test.mjs。');
  const result = run(process.execPath, ['--test', ...files], {
    cwd: root,
    allowFailure: true,
    stdio: 'inherit',
  });
  process.exitCode = result.status ?? 1;
}

if (isMain(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`质量测试失败：${error.message}`);
    process.exitCode = 1;
  }
}
