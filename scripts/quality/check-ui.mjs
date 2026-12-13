import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

import {
  discoverPackages,
  extractImports,
  packageNameOf,
  resolveRelativeImport,
  walkSourceFiles,
} from './architecture-lib.mjs';
import { exitFor, finishCheck, isMain, parseArgs, root } from './check-common.mjs';

const HELP = `用法：node scripts/quality/check-ui.mjs [--update-baseline]

检查第三方 coss 源的隔离、coss 目录的自包含性，以及 @dafeiyu/ui 公开导出是否可解析。`;

const VENDOR_PACKAGES = new Set([
  '@base-ui/react',
  'lucide-react',
  'class-variance-authority',
  'tailwind-merge',
  'clsx',
  'tw-animate-css',
]);

function toPosix(value) {
  return value.split(sep).join('/');
}

function exportTargets(value) {
  if (typeof value === 'string') return [value];
  if (!value || typeof value !== 'object') return [];
  return Object.values(value).flatMap(exportTargets);
}

export function matchExport(exportsField, subpath) {
  const key = subpath === '' ? '.' : `.${subpath}`;
  if (Object.hasOwn(exportsField, key)) {
    return { key, target: exportTargets(exportsField[key]) };
  }
  const patterns = Object.keys(exportsField)
    .filter((entry) => entry.includes('*'))
    .sort((left, right) => right.indexOf('*') - left.indexOf('*'));
  for (const pattern of patterns) {
    const [prefix, suffix] = pattern.split('*');
    if (!key.startsWith(prefix) || !key.endsWith(suffix)) continue;
    const wildcard = key.slice(prefix.length, key.length - suffix.length);
    return {
      key: pattern,
      target: exportTargets(exportsField[pattern]).map((value) => value.replace('*', wildcard)),
    };
  }
  return undefined;
}

export function collectUiFindings(rootDir) {
  const packages = discoverPackages(rootDir);
  const uiPackage = packages.find((pkg) => pkg.name === '@dafeiyu/ui');
  if (!uiPackage) {
    return {
      files: [],
      findings: [{ file: 'packages/ui/package.json', rule: 'ui-package', detail: '找不到 @dafeiyu/ui 工作区包' }],
    };
  }

  const findings = [];
  const cossDir = join(uiPackage.absoluteDir, 'src', 'coss');
  const cossPrefix = `${toPosix(cossDir)}/`;
  const uiExports = uiPackage.manifest.exports ?? {};
  const files = walkSourceFiles(packages);

  for (const [key, value] of Object.entries(uiExports)) {
    if (key.includes('*')) continue;
    for (const target of exportTargets(value)) {
      if (!target.startsWith('./')) continue;
      if (!existsSync(join(uiPackage.absoluteDir, target))) {
        findings.push({
          file: 'packages/ui/package.json',
          rule: 'ui-export-target',
          detail: `exports["${key}"] 指向不存在的文件 ${target}`,
        });
      }
    }
  }

  for (const file of files) {
    const displayFile = toPosix(relative(rootDir, file));
    const posixFile = toPosix(file);
    const insideUi =
      posixFile === toPosix(uiPackage.absoluteDir) || posixFile.startsWith(`${toPosix(uiPackage.absoluteDir)}/`);
    const insideCoss = posixFile === toPosix(cossDir) || posixFile.startsWith(cossPrefix);
    const source = readFileSync(file, 'utf8');
    for (const { specifier, line } of extractImports(source, file)) {
      const dependency = packageNameOf(specifier);
      if (VENDOR_PACKAGES.has(dependency) && !insideUi) {
        findings.push({
          file: displayFile,
          line,
          rule: 'vendor-boundary',
          detail: `${dependency} 只能从 packages/ui 引入，应用层请使用 @dafeiyu/ui 公开导出`,
        });
      }

      if (insideCoss && specifier.startsWith('@dafeiyu/')) {
        findings.push({
          file: displayFile,
          line,
          rule: 'coss-self-contained',
          detail: `coss 目录必须自包含，不能引用工作区包：${specifier}`,
        });
      }

      if (insideCoss && specifier.startsWith('.')) {
        const lexical = resolve(dirname(file), specifier.split(/[?#]/)[0]);
        if (lexical !== cossDir && !lexical.startsWith(`${cossDir}${sep}`)) {
          findings.push({
            file: displayFile,
            line,
            rule: 'coss-self-contained',
            detail: `coss 目录必须自包含，不能引用目录外文件：${specifier}`,
          });
          continue;
        }
      }

      if (specifier.startsWith('.')) {
        const target = resolveRelativeImport(file, specifier);
        if (target && (target === cossDir || target.startsWith(`${cossDir}${sep}`)) && !insideUi) {
          findings.push({
            file: displayFile,
            line,
            rule: 'coss-relative-leak',
            detail: `不能跨包直接引用 coss 源码：${specifier}`,
          });
        }
        if (insideCoss && target && target !== cossDir && !target.startsWith(`${cossDir}${sep}`)) {
          findings.push({
            file: displayFile,
            line,
            rule: 'coss-self-contained',
            detail: `coss 目录必须自包含，不能引用目录外文件：${specifier}`,
          });
        }
      }

      if (specifier === '@dafeiyu/ui' || specifier.startsWith('@dafeiyu/ui/')) {
        const subpath = specifier.slice('@dafeiyu/ui'.length);
        const matched = matchExport(uiExports, subpath);
        if (!matched) {
          findings.push({
            file: displayFile,
            line,
            rule: 'ui-export-missing',
            detail: `@dafeiyu/ui 未导出 ${subpath || '根入口'}`,
          });
          continue;
        }
        const targets = Array.isArray(matched.target) ? matched.target : [matched.target];
        if (targets.some((target) => typeof target !== 'string' || !target.startsWith('./'))) {
          findings.push({
            file: displayFile,
            line,
            rule: 'ui-export-missing',
            detail: `@dafeiyu/ui 的 ${matched.key} 导出目标无效`,
          });
        } else if (targets.some((target) => !existsSync(join(uiPackage.absoluteDir, target)))) {
          findings.push({
            file: displayFile,
            line,
            rule: 'ui-export-target',
            detail: `@dafeiyu/ui 的 ${matched.key} 导出文件不存在：${targets.join(', ')}`,
          });
        }
      }
    }
  }

  return { findings, files };
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(HELP);
    return;
  }
  const { findings, files } = collectUiFindings(root);
  const result = finishCheck({
    name: 'ui',
    label: '组件与第三方隔离',
    findings,
    updateBaseline: options.updateBaseline,
    checked: files.length,
    mode: '全量',
  });
  exitFor(result);
}

if (isMain(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`组件检查失败：${error.message}`);
    process.exitCode = 1;
  }
}
