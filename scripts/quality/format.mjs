import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { FORMAT_EXTENSIONS, isMain, listQualityFiles, parseArgs, root } from './check-common.mjs';
import prettier from 'prettier';

const HELP = `用法：node scripts/quality/format.mjs [--check|--write] [--all] [--base <提交>]

默认只检查相对基线变动的文件（基线取 --base、QUALITY_BASE_SHA，或 origin/main）。
--check  检查格式（默认）
--write  写入 Prettier 结果
--all    处理全部纳入版本管理的文件（历史文件可能尚未统一，谨慎使用）`;

const IGNORE_PATH = join(root, '.prettierignore');

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(HELP);
    return;
  }
  if (options.updateBaseline) {
    throw new Error('格式检查不使用基线；请用 --check 或 --write。');
  }

  const { files, mode } = listQualityFiles({
    all: options.all,
    base: options.base,
    extensions: FORMAT_EXTENSIONS,
  });
  const relevant = [];
  for (const file of files) {
    const info = await prettier.getFileInfo(join(root, file), {
      ignorePath: IGNORE_PATH,
      resolveConfig: false,
      withNodeModules: false,
    });
    if (!info.ignored) relevant.push(file);
  }

  if (relevant.length === 0) {
    console.log(`Prettier：${mode}，没有需要检查的文件。`);
    return;
  }

  const unformatted = [];
  const parseErrors = [];
  let written = 0;
  for (const file of relevant) {
    const absolute = join(root, file);
    const source = readFileSync(absolute, 'utf8');
    const config = (await prettier.resolveConfig(absolute)) ?? {};
    try {
      if (options.write) {
        const formatted = await prettier.format(source, { ...config, filepath: absolute });
        if (formatted !== source) {
          writeFileSync(absolute, formatted, 'utf8');
          written += 1;
          console.log(`已格式化 ${file}`);
        }
      } else if (!(await prettier.check(source, { ...config, filepath: absolute }))) {
        unformatted.push(file);
      }
    } catch (error) {
      parseErrors.push({ file, message: error.message });
    }
  }

  if (options.write) {
    console.log(`Prettier：${mode}，检查 ${relevant.length} 个文件，写入 ${written} 个。`);
    if (parseErrors.length > 0) {
      for (const error of parseErrors) console.error(`${error.file} 无法解析：${error.message}`);
      process.exitCode = 1;
    }
    return;
  }

  if (unformatted.length > 0) {
    console.error(`Prettier：${mode}，检查 ${relevant.length} 个文件，${unformatted.length} 个不符合格式：`);
    for (const file of unformatted) console.error(`  ${file}`);
    console.error('运行 pnpm format 格式化增量文件，或对单个文件执行 pnpm exec prettier --write <路径>。');
  } else {
    console.log(`Prettier：${mode}，检查 ${relevant.length} 个文件，格式一致。`);
  }
  if (parseErrors.length > 0) {
    for (const error of parseErrors) console.error(`${error.file} 无法解析：${error.message}`);
  }
  process.exitCode = unformatted.length > 0 || parseErrors.length > 0 ? 1 : 0;
}

if (isMain(import.meta.url)) {
  main().catch((error) => {
    console.error(`格式检查失败：${error.message}`);
    process.exitCode = 1;
  });
}
