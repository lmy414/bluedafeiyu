import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import { scanArchitecture, extractImports } from '../../scripts/quality/architecture-lib.mjs';
import { parseAstroDiagnostics } from '../../scripts/quality/astro-check.mjs';
import { aggregateFindings, compareToBaseline, defaultKey, stripAnsi } from '../../scripts/quality/check-common.mjs';
import { collectUiFindings, matchExport } from '../../scripts/quality/check-ui.mjs';

const ESC = String.fromCharCode(27);

function writeFixtureFile(directory, relativePath, content) {
  const file = join(directory, relativePath);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
}

function writeFixtureJson(directory, relativePath, value) {
  writeFixtureFile(directory, relativePath, `${JSON.stringify(value, null, 2)}\n`);
}

function createWorkspaceFixture() {
  const directory = mkdtempSync(join(tmpdir(), 'dafeiyu-quality-'));
  writeFixtureJson(directory, 'tsconfig.base.json', {
    compilerOptions: { strict: true, noUncheckedIndexedAccess: true },
  });
  writeFixtureJson(directory, 'apps/app/package.json', {
    name: '@fixture/app',
    private: true,
    dependencies: { '@fixture/lib': 'workspace:*' },
  });
  writeFixtureJson(directory, 'apps/app/tsconfig.json', { extends: '../../tsconfig.base.json' });
  writeFixtureFile(
    directory,
    'apps/app/src/index.ts',
    [
      "import { value } from '@fixture/lib';",
      "import type { Kind } from '@fixture/lib';",
      "import '../../../packages/lib/src/index';",
      "import 'undeclared-package';",
      "import '@fixture/other';",
      'export const app: Kind | number = value;',
    ].join('\n'),
  );

  writeFixtureJson(directory, 'packages/lib/package.json', {
    name: '@fixture/lib',
    private: true,
    dependencies: { '@fixture/other': 'workspace:*' },
  });
  writeFixtureJson(directory, 'packages/lib/tsconfig.json', { extends: '../../tsconfig.base.json' });
  writeFixtureFile(
    directory,
    'packages/lib/src/index.ts',
    "import { cycle } from './cycle';\nexport const value = cycle;\n",
  );
  writeFixtureFile(
    directory,
    'packages/lib/src/cycle.ts',
    "import { value } from './index';\nexport const cycle = value;\n",
  );

  writeFixtureJson(directory, 'packages/other/package.json', {
    name: '@fixture/other',
    private: true,
    dependencies: { '@fixture/lib': 'workspace:*' },
  });
  writeFixtureJson(directory, 'packages/other/tsconfig.json', { extends: '../../tsconfig.base.json' });
  writeFixtureFile(directory, 'packages/other/src/index.ts', 'export const other = true;\n');

  writeFixtureJson(directory, 'packages/type-only/package.json', { name: '@fixture/type-only', private: true });
  writeFixtureJson(directory, 'packages/type-only/tsconfig.json', { extends: '../../tsconfig.base.json' });
  writeFixtureFile(directory, 'packages/type-only/src/a.ts', "import type { B } from './b';\nexport type A = B;\n");
  writeFixtureFile(directory, 'packages/type-only/src/b.ts', "import type { A } from './a';\nexport type B = A;\n");

  return directory;
}

test('Astro 诊断解析忽略 ANSI 和代码片段，并保留错误码', () => {
  const output = [
    `${ESC}[96msrc/pages/A.astro${ESC}[0m:${ESC}[93m12${ESC}[0m:${ESC}[93m3${ESC}[0m - ${ESC}[91merror${ESC}[0m ${ESC}[90mts(2322): ${ESC}[0mType 'x' is not assignable.`,
    '',
    ` ${ESC}[7m12${ESC}[0m    <div>`,
    `${ESC}[96msrc/scripts/a.ts${ESC}[0m:5:1 - ${ESC}[93mwarning${ESC}[0m ts(6387): deprecated`,
  ].join('\n');
  const diagnostics = parseAstroDiagnostics(output);
  assert.equal(diagnostics.length, 2);
  assert.deepEqual(
    diagnostics.map(({ file, severity, code }) => ({ file, severity, code })),
    [
      { file: 'src/pages/A.astro', severity: 'error', code: 'ts(2322)' },
      { file: 'src/scripts/a.ts', severity: 'warning', code: 'ts(6387)' },
    ],
  );
  assert.match(diagnostics[0].message, /Type 'x'/);
  assert.equal(stripAnsi(`${ESC}[31mred${ESC}[0m`), 'red');
});

test('基线比较按指纹计数，只把超出基线的部分算作新增', () => {
  const findings = [
    { file: 'a.ts', rule: 'r', detail: 'd' },
    { file: 'a.ts', rule: 'r', detail: 'd' },
    { file: 'a.ts', rule: 'r', detail: 'd' },
    { file: 'b.ts', rule: 'r', detail: 'd' },
  ];
  const current = aggregateFindings(findings, defaultKey);
  const baseline = [
    { file: 'a.ts', rule: 'r', detail: 'd', count: 2 },
    { file: 'c.ts', rule: 'r', detail: 'd', count: 1 },
  ];
  const result = compareToBaseline(current, baseline, defaultKey);
  assert.equal(result.newFindings.length, 2);
  assert.equal(result.newFindings[0].count, 1);
  assert.equal(result.newFindings[1].count, 1);
  assert.equal(result.suppressed, 2);
  assert.equal(result.stale, 1);
  assert.equal(compareToBaseline(current, baseline, defaultKey, { partial: true }).stale, 0);
});

test('导入解析区分类型导入和运行时导入', () => {
  const imports = extractImports(
    [
      "import type { A } from './a';",
      "import { type B } from './b';",
      "export type { C } from './c';",
      "export { D } from './d';",
    ].join('\n'),
    'sample.ts',
  );
  const bySpecifier = new Map(imports.map((entry) => [entry.specifier, entry.typeOnly]));
  assert.equal(bySpecifier.get('./a'), true);
  assert.equal(bySpecifier.get('./b'), true);
  assert.equal(bySpecifier.get('./c'), true);
  assert.equal(bySpecifier.get('./d'), false);
});

test('架构扫描报告逃逸、未声明依赖、类型包环和模块环', () => {
  const directory = createWorkspaceFixture();
  try {
    const { findings } = scanArchitecture(directory);
    const rules = new Set(findings.map((finding) => finding.rule));
    assert.ok(rules.has('package-source-escape'));
    assert.ok(rules.has('dependency-undeclared'));
    assert.ok(rules.has('workspace-import-undeclared'));
    assert.ok(rules.has('package-cycle'));
    assert.ok(rules.has('module-cycle'));
    assert.ok(!findings.some((finding) => finding.detail.includes('type-only') && finding.rule === 'module-cycle'));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('UI 检查阻止应用层直接导入 coss 第三方包', () => {
  const directory = mkdtempSync(join(tmpdir(), 'dafeiyu-quality-ui-'));
  try {
    writeFixtureJson(directory, 'tsconfig.base.json', {
      compilerOptions: { strict: true, noUncheckedIndexedAccess: true },
    });
    writeFixtureJson(directory, 'apps/app/package.json', {
      name: '@fixture/app',
      private: true,
      dependencies: { '@dafeiyu/ui': 'workspace:*' },
    });
    writeFixtureJson(directory, 'apps/app/tsconfig.json', { extends: '../../tsconfig.base.json' });
    writeFixtureFile(
      directory,
      'apps/app/src/index.ts',
      "import { button } from '@dafeiyu/ui/button';\nimport { Search } from 'lucide-react';\nexport const value = button ?? Search;\n",
    );
    writeFixtureJson(directory, 'packages/ui/package.json', {
      name: '@dafeiyu/ui',
      private: true,
      exports: { './*': './src/*.tsx' },
    });
    writeFixtureJson(directory, 'packages/ui/tsconfig.json', { extends: '../../tsconfig.base.json' });
    writeFixtureFile(
      directory,
      'packages/ui/src/button.tsx',
      "import { Search } from 'lucide-react';\nexport const button = Search;\n",
    );

    const { findings } = collectUiFindings(directory);
    assert.deepEqual(
      findings.map(({ file, rule }) => ({ file, rule })),
      [{ file: 'apps/app/src/index.ts', rule: 'vendor-boundary' }],
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('UI 导出匹配支持精确导出和通配导出', () => {
  const exportsField = {
    '.': './src/index.ts',
    './styles': './src/styles.ts',
    './coss/*': './src/coss/*.tsx',
    './*': './src/*.tsx',
  };
  assert.equal(matchExport(exportsField, '').key, '.');
  assert.equal(matchExport(exportsField, '/styles').key, './styles');
  assert.deepEqual(matchExport(exportsField, '/coss/alert').target, ['./src/coss/alert.tsx']);
  assert.deepEqual(matchExport(exportsField, '/Choice').target, ['./src/Choice.tsx']);
});
