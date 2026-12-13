import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  classifyChangedFiles,
  extractMarkdownLinks,
  isDocumentationPath,
  normalizeChangedPath,
} from '../../scripts/quality/ci-scope.mjs';

const script = fileURLToPath(new URL('../../scripts/quality/ci-scope.mjs', import.meta.url));
const workflowFile = fileURLToPath(new URL('../../.github/workflows/quality.yml', import.meta.url));
const zeroSha = '0'.repeat(40);

function git(repo, args) {
  return execFileSync('git', ['-c', 'core.quotepath=false', '-c', 'core.autocrlf=false', ...args], {
    cwd: repo,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function createRepo(t) {
  const repo = mkdtempSync(join(tmpdir(), 'dafeiyu-ci-scope-'));
  t.after(() => {
    try {
      rmSync(repo, { recursive: true, force: true });
    } catch {
      // Windows 上偶发的文件锁不应掩盖真正的断言失败。
    }
  });
  execFileSync('git', ['init', '--initial-branch=main'], { cwd: repo, stdio: 'ignore' });
  git(repo, ['config', 'user.name', 'CI Scope Test']);
  git(repo, ['config', 'user.email', 'ci-scope@example.invalid']);
  git(repo, ['config', 'commit.gpgsign', 'false']);
  return repo;
}

function writeRepoFile(repo, file, content) {
  const target = join(repo, file);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content, 'utf8');
}

function commitAll(repo, message) {
  git(repo, ['add', '--all']);
  git(repo, ['commit', '--no-verify', '--quiet', '-m', message]);
  return git(repo, ['rev-parse', 'HEAD']);
}

function runCli(repo, args, { env = {} } = {}) {
  const outputFile = join(repo, '.git', 'github-output');
  const envFile = join(repo, '.git', 'github-env');
  writeFileSync(outputFile, '', 'utf8');
  writeFileSync(envFile, '', 'utf8');

  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: repo,
    encoding: 'utf8',
    env: {
      ...process.env,
      GITHUB_ACTIONS: '',
      GITHUB_OUTPUT: outputFile,
      GITHUB_ENV: envFile,
      QUALITY_BASE_SHA: '',
      ...env,
    },
  });

  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    output: readFileSync(outputFile, 'utf8'),
    env: readFileSync(envFile, 'utf8'),
    error: result.error,
  };
}

function envValue(text, name) {
  const match = text.match(new RegExp(`^${name}=(.+)$`, 'm'));
  return match?.[1];
}

test('路径归一化和文档白名单只接受明确文档', () => {
  assert.equal(normalizeChangedPath('.\\docs\\guide.md'), 'docs/guide.md');

  for (const file of [
    'README.md',
    'README.en.md',
    'CHANGELOG.md',
    'CONTRIBUTING.md',
    'ENGINEERING.md',
    'design.md',
    'docs/engineering/测试与隔离环境.md',
    'ops/README.md',
  ]) {
    assert.equal(isDocumentationPath(file), true, file);
  }

  for (const file of [
    'AGENTS.md',
    '.github/workflows/quality.yml',
    '.github/pull_request_template.md',
    'scripts/quality/check.mjs',
    'package.json',
    'docs/diagram.png',
    'apps/web/README.md',
    'tests/contracts/ci-scope.test.mjs',
  ]) {
    assert.equal(isDocumentationPath(file), false, file);
  }
});

test('classifyChangedFiles：仅明确文档时降级为 docs', () => {
  const scope = classifyChangedFiles([
    'docs/engineering/测试与隔离环境.md',
    'README.md',
    'ops/README.md',
    'CHANGELOG.md',
  ]);

  assert.equal(scope.mode, 'docs');
  assert.deepEqual(scope.nonDocs, []);
  assert.deepEqual(scope.changedFiles, [
    'CHANGELOG.md',
    'README.md',
    'docs/engineering/测试与隔离环境.md',
    'ops/README.md',
  ]);
});

test('classifyChangedFiles：AGENTS、工作流、脚本和依赖触发完整检查', () => {
  const scope = classifyChangedFiles([
    'docs/a.md',
    'AGENTS.md',
    '.github/workflows/quality.yml',
    'scripts/quality/ci-scope.mjs',
    'package.json',
    'pnpm-lock.yaml',
  ]);

  assert.equal(scope.mode, 'full');
  assert.deepEqual(scope.docs, ['docs/a.md']);
  assert.deepEqual(scope.nonDocs, [
    '.github/workflows/quality.yml',
    'AGENTS.md',
    'package.json',
    'pnpm-lock.yaml',
    'scripts/quality/ci-scope.mjs',
  ]);
  assert.match(scope.reasons.join('\n'), /AGENTS\.md/);
  assert.match(scope.reasons.join('\n'), /工作流或仓库自动化/);
  assert.match(scope.reasons.join('\n'), /检查或脚本/);
  assert.match(scope.reasons.join('\n'), /依赖或检查配置/);
});

test('classifyChangedFiles：空改动保守升级为完整检查', () => {
  const scope = classifyChangedFiles([]);

  assert.equal(scope.mode, 'full');
  assert.match(scope.reasons.join('\n'), /没有读取到任何文件差异/);
});

test('extractMarkdownLinks：识别行内、图片和引用定义并跳过代码与注释', () => {
  const markdown = [
    '# 标题',
    '[普通](docs/a.md "标题")',
    '![图片](<docs/带 空格.png>)',
    '[引用]: ../CONTRIBUTING.md',
    '`[代码](ignored.md)`',
    '~~~',
    '[围栏](ignored.md)',
    '~~~',
    '<!-- [注释](ignored.md) -->',
    '[带括号](docs/a_(b).md)',
  ].join('\n');

  assert.deepEqual(
    extractMarkdownLinks(markdown).map(({ target, line }) => ({ target, line })),
    [
      { target: 'docs/a.md', line: 2 },
      { target: 'docs/带 空格.png', line: 3 },
      { target: '../CONTRIBUTING.md', line: 4 },
      { target: 'docs/a_(b).md', line: 10 },
    ],
  );
});

test('工作流契约：只读、固定动作、稳定 job 名和分级检查', () => {
  const workflow = readFileSync(workflowFile, 'utf8').replaceAll('\r\n', '\n');

  assert.match(workflow, /^name: Quality$/m);
  assert.match(
    workflow,
    /^on:\n {2}pull_request:\n {4}branches: \[main\]\n {4}types: \[opened, reopened, synchronize, ready_for_review\]\n {2}push:\n {4}branches: \[main\]$/m,
  );
  assert.match(workflow, /^permissions:\n {2}contents: read$/m);
  assert.equal((workflow.match(/^\s*permissions:/gm) ?? []).length, 1);
  assert.doesNotMatch(workflow, /contents:\s*write/);
  assert.doesNotMatch(workflow, /secrets\./);
  assert.doesNotMatch(workflow, /pull_request_target/);
  assert.doesNotMatch(workflow, /continue-on-error/);
  assert.doesNotMatch(workflow, /upload-artifact/);
  assert.doesNotMatch(workflow, /\bpermissions:\s*write\b/);

  assert.match(workflow, /^ {2}quality:\n {4}name: quality$/m);
  assert.match(workflow, /runs-on: ubuntu-latest/);
  assert.match(workflow, /timeout-minutes: 60/);
  assert.match(workflow, /fetch-depth: 0/);
  assert.match(workflow, /persist-credentials: false/);
  assert.match(
    workflow,
    /QUALITY_BASE_SHA: \$\{\{ github\.event\.pull_request\.base\.sha \|\| github\.event\.before \}\}/,
  );

  const job = workflow.split(/^jobs:\n/m)[1] ?? '';
  assert.doesNotMatch(job, /^ {4}if:/m);

  const actions = [
    'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
    'pnpm/action-setup@73e46992e05b19abd31f2f3c20e0e7370d762115',
    'actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce',
    'actions/setup-python@6d4fd22b20465ccc0f7354476588e8df7c9ca0e0',
  ];
  for (const action of actions) assert.ok(workflow.includes(`uses: ${action}`), action);

  const uses = [...workflow.matchAll(/^\s*uses:\s*(\S+)/gm)].map((match) => match[1]);
  assert.equal(uses.length, actions.length);
  for (const action of uses) assert.match(action, /@[0-9a-f]{40}$/);

  assert.match(workflow, /node-version: 22\.23\.2/);
  assert.match(workflow, /version: 11\.22\.0/);
  assert.match(workflow, /python-version: '3\.12'/);

  assert.match(workflow, /node scripts\/quality\/ci-scope\.mjs scope/);
  assert.match(workflow, /node scripts\/quality\/ci-scope\.mjs docs/);
  assert.match(workflow, /SCOPE_MODE: \$\{\{ steps\.scope\.outputs\.mode \}\}/);
  assert.match(workflow, /docs\|full\)/);
  assert.match(workflow, /if: steps\.scope\.outputs\.mode == 'docs'/);
  assert.match(workflow, /node --test tests\/contracts\/\*\.test\.mjs/);
  assert.match(workflow, /pnpm install --frozen-lockfile/);
  assert.match(workflow, /run: pnpm verify/);
  assert.match(workflow, /run: pnpm test:integration/);
  assert.match(workflow, /run: pnpm test:e2e/);
  assert.match(workflow, /python -m playwright install --with-deps chromium/);
  assert.match(workflow, /image: postgres:16/);
  assert.match(workflow, /TEST_DATABASE_URL: postgres:\/\/dafeiyu:[^@]+@127\.0\.0\.1:5432\/dafeiyu_test/);

  const fullConditions = workflow.match(/if: steps\.scope\.outputs\.mode == 'full'/g) ?? [];
  assert.equal(fullConditions.length, 6);
});

test('scope：文档改动通过 QUALITY_BASE_SHA 降级并写出基线', (t) => {
  const repo = createRepo(t);
  writeRepoFile(repo, 'README.md', '# 项目\n');
  writeRepoFile(repo, 'docs/guide.md', '# 指南\n');
  const base = commitAll(repo, 'base');

  writeRepoFile(repo, 'docs/guide.md', '# 指南\n\n更新。\n');
  writeRepoFile(repo, 'docs/new.md', '# 新文档\n');
  commitAll(repo, 'docs');

  const result = runCli(repo, ['scope'], { env: { QUALITY_BASE_SHA: base } });

  assert.equal(result.status, 0, result.stderr || result.error?.message);
  assert.equal(envValue(result.output, 'mode'), 'docs');
  assert.equal(envValue(result.output, 'base'), base);
  assert.equal(envValue(result.env, 'QUALITY_BASE_SHA'), base);
  assert.match(result.stdout, /仅文档/);
  assert.match(result.stdout, /docs\/new\.md/);
});

test('scope：AGENTS.md 改动触发完整检查', (t) => {
  const repo = createRepo(t);
  writeRepoFile(repo, 'AGENTS.md', '# 约定\n');
  const base = commitAll(repo, 'base');

  writeRepoFile(repo, 'AGENTS.md', '# 约定\n\n补充。\n');
  commitAll(repo, 'agents');

  const result = runCli(repo, ['scope', '--base', base]);

  assert.equal(result.status, 0, result.stderr || result.error?.message);
  assert.equal(envValue(result.output, 'mode'), 'full');
  assert.match(result.stdout, /完整检查/);
  assert.match(result.stdout, /AGENTS\.md/);
});

test('scope：全零基线回退到根提交并强制完整检查', (t) => {
  const repo = createRepo(t);
  writeRepoFile(repo, 'docs/guide.md', '# 指南\n');
  const base = commitAll(repo, 'base');

  writeRepoFile(repo, 'docs/guide.md', '# 指南\n\n第一次更新。\n');
  commitAll(repo, 'docs-1');
  writeRepoFile(repo, 'docs/guide.md', '# 指南\n\n第二次更新。\n');
  commitAll(repo, 'docs-2');

  const result = runCli(repo, ['scope', '--base', zeroSha]);

  assert.equal(result.status, 0, result.stderr || result.error?.message);
  assert.equal(envValue(result.output, 'mode'), 'full');
  assert.equal(envValue(result.output, 'base'), base);
  assert.match(result.stdout, /基线回退/);
  assert.match(result.stdout, /按完整检查处理/);
});

test('scope：缺少或无法解析基线时失败', (t) => {
  const repo = createRepo(t);
  writeRepoFile(repo, 'README.md', '# 项目\n');
  commitAll(repo, 'base');

  const missing = runCli(repo, ['scope']);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /QUALITY_BASE_SHA/);

  const invalid = runCli(repo, ['scope', '--base', 'f'.repeat(40)]);
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /无法解析质量基线/);
});

test('scope：Actions 环境缺少 GITHUB_OUTPUT 时失败而不是静默跳过', (t) => {
  const repo = createRepo(t);
  writeRepoFile(repo, 'docs/guide.md', '# 指南\n');
  const base = commitAll(repo, 'base');
  writeRepoFile(repo, 'docs/guide.md', '# 指南\n\n更新。\n');
  commitAll(repo, 'docs');

  const result = runCli(repo, ['scope', '--base', base], {
    env: { GITHUB_ACTIONS: 'true', GITHUB_OUTPUT: '' },
  });

  assert.equal(result.status, 1);
  assert.match(result.stderr, /GITHUB_OUTPUT/);
});

test('docs：缺失的本地链接报告文件和行号', (t) => {
  const repo = createRepo(t);
  writeRepoFile(repo, 'docs/a.md', '# A\n');
  const base = commitAll(repo, 'base');

  writeRepoFile(repo, 'docs/a.md', '# A\n\n[缺失](missing.md)\n');
  commitAll(repo, 'docs');

  const result = runCli(repo, ['docs', '--base', base]);

  assert.equal(result.status, 1, result.stderr || result.error?.message);
  assert.match(result.stdout, /docs\/a\.md:3/);
  assert.match(result.stdout, /missing\.md/);
  assert.match(result.stdout, /文档检查未通过/);
});

test('docs：有效本地链接、锚点、外链和代码示例不失败', (t) => {
  const repo = createRepo(t);
  writeRepoFile(repo, 'docs/a.md', '# A\n');
  writeRepoFile(repo, 'docs/b.md', '# B\n');
  writeRepoFile(repo, 'docs/image.png', 'not-a-real-png');
  const base = commitAll(repo, 'base');

  writeRepoFile(
    repo,
    'docs/a.md',
    [
      '# A',
      '',
      '[有效](./b.md#不存在锚点)',
      '![图](image.png)',
      '[外链](https://example.com/a)',
      '[站内](/docs/a.md)',
      '`[代码](missing.md)`',
      '',
      '~~~text',
      '[围栏](missing.md)',
      '~~~',
      '',
      '<!-- [注释](missing.md) -->',
      '',
    ].join('\n'),
  );
  commitAll(repo, 'docs');

  const result = runCli(repo, ['docs', '--base', base]);

  assert.equal(result.status, 0, result.stderr || result.error?.message);
  assert.match(result.stdout, /检查 1 个 Markdown 文件、2 个本地链接/);
  assert.match(result.stdout, /忽略 2 个外部、锚点或站内绝对链接/);
});

test('docs：大小写不一致和仓库外链接失败', (t) => {
  const repo = createRepo(t);
  writeRepoFile(repo, 'docs/a.md', '# A\n');
  const base = commitAll(repo, 'base');

  writeRepoFile(repo, 'docs/a.md', '# A\n\n[大小写](A.md)\n[仓库外](../../outside.md)\n');
  commitAll(repo, 'docs');

  const result = runCli(repo, ['docs', '--base', base]);

  assert.equal(result.status, 1, result.stderr || result.error?.message);
  assert.match(result.stdout, /目标不存在/);
  assert.match(result.stdout, /链接指向仓库外/);
});

test('docs：git diff --check 捕获行尾空白', (t) => {
  const repo = createRepo(t);
  writeRepoFile(repo, 'docs/a.md', '# A\n');
  const base = commitAll(repo, 'base');

  writeRepoFile(repo, 'docs/a.md', '# A\ntrailing   \n');
  commitAll(repo, 'docs');

  const result = runCli(repo, ['docs', '--base', base]);

  assert.equal(result.status, 1, result.stderr || result.error?.message);
  assert.match(result.stdout, /差异检查：失败/);
  assert.match(result.stdout, /trailing whitespace/);
});

test('docs：没有 Markdown 改动时仍执行差异检查', (t) => {
  const repo = createRepo(t);
  writeRepoFile(repo, 'docs/data.json', '{}\n');
  const base = commitAll(repo, 'base');

  writeRepoFile(repo, 'docs/data.json', '{"updated":true}\n');
  commitAll(repo, 'data');

  const result = runCli(repo, ['docs', '--base', base]);

  assert.equal(result.status, 0, result.stderr || result.error?.message);
  assert.match(result.stdout, /差异检查：通过/);
  assert.match(result.stdout, /没有 Markdown 文件/);
});
