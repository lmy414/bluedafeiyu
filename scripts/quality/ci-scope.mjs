/**
 * CI 质量门禁的改动分级与文档检查。
 *
 * 基线由 QUALITY_BASE_SHA 指定：PR 使用 pull_request.base.sha，push 使用 push.before。
 * `scope` 只在全部改动都落在明确的文档路径时输出 mode=docs；AGENTS.md、工作流、依赖、
 * 检查配置、脚本和其它代码改动一律输出 mode=full，避免用文档规则跳过完整检查。
 *
 * `docs` 执行 `git diff --check`，并检查改动 Markdown 中指向仓库内的相对链接。检查不访问
 * 网络，不解析 #锚点，也不校验以 / 开头的站内绝对路径。
 *
 * 安全边界：只运行本地 git 和只读文件系统操作，不读取 secrets，不写构建产物。
 */

import { spawnSync } from 'node:child_process';
import { appendFileSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const ROOT_DOCUMENTS = new Set([
  'CHANGELOG.md',
  'CONTRIBUTING.md',
  'ENGINEERING.md',
  'README.en.md',
  'README.ja.md',
  'README.md',
  'design.md',
]);

const HELP = `用法：node scripts/quality/ci-scope.mjs <scope|docs> [--base <提交>] [--head <提交>]

scope  判定改动只涉及文档还是需要完整检查，并写入 GitHub Actions 输出。
docs   运行 git diff --check，并检查改动 Markdown 中的仓库内相对链接。

基线默认取 QUALITY_BASE_SHA，CI 必须设置；--base 用于本地核对。--head 默认为 HEAD。
只有 README、CHANGELOG、CONTRIBUTING、ENGINEERING、design.md、docs/ 和 ops/ 下的 Markdown
属于文档；AGENTS.md、.github/、scripts/、依赖和检查配置都会触发完整检查。`;

export function normalizeChangedPath(value) {
  return String(value ?? '')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '');
}

export function isDocumentationPath(value) {
  const file = normalizeChangedPath(value);
  if (!file) return false;
  if (ROOT_DOCUMENTS.has(file)) return true;
  return (file.startsWith('docs/') || file.startsWith('ops/')) && file.endsWith('.md');
}

function describeNonDocumentation(file) {
  if (file === 'AGENTS.md') return 'AGENTS.md（代理与检查约定）';
  if (file.startsWith('.github/')) return `${file}（工作流或仓库自动化）`;
  if (file.startsWith('scripts/')) return `${file}（检查或脚本）`;
  if (
    file === 'package.json' ||
    file === 'pnpm-lock.yaml' ||
    file === 'pnpm-workspace.yaml' ||
    file === 'eslint.config.js' ||
    file.startsWith('tsconfig') ||
    file.startsWith('.prettier')
  ) {
    return `${file}（依赖或检查配置）`;
  }
  return `${file}（非文档改动）`;
}

export function classifyChangedFiles(files) {
  const changedFiles = [...new Set((files ?? []).map(normalizeChangedPath).filter(Boolean))].sort();
  const docs = changedFiles.filter((file) => isDocumentationPath(file));
  const nonDocs = changedFiles.filter((file) => !isDocumentationPath(file));
  const reasons = nonDocs.map((file) => describeNonDocumentation(file));
  if (changedFiles.length === 0) reasons.push('没有读取到任何文件差异');

  return {
    changedFiles,
    docs,
    nonDocs,
    reasons,
    mode: changedFiles.length > 0 && nonDocs.length === 0 ? 'docs' : 'full',
  };
}

export function formatScope(scope) {
  const lines = [];
  if (scope.changedFiles.length === 0) {
    lines.push('范围：完整检查（没有文件差异，无法证明只改文档）。');
  } else if (scope.mode === 'docs') {
    lines.push(`范围：仅文档（${scope.docs.length} 个文件），运行文档检查与契约测试。`);
  } else {
    lines.push(`范围：完整检查（${scope.nonDocs.length} 个非文档文件，${scope.docs.length} 个文档文件）。`);
  }
  if (scope.fallback) lines.push(`基线回退：${scope.fallbackReason}；按完整检查处理。`);

  const list = (label, files) => {
    if (!files.length) return;
    lines.push(`${label}：`);
    for (const file of files.slice(0, 20)) lines.push(`  ${file}`);
    if (files.length > 20) lines.push(`  ...另有 ${files.length - 20} 个`);
  };

  if (scope.mode === 'docs') {
    list('文档改动', scope.docs);
  } else {
    list('非文档改动', scope.nonDocs);
    list('文档改动', scope.docs);
  }
  return lines;
}

/**
 * 去掉围栏代码、行内代码和 HTML 注释，保留行号供报告使用。
 */
function stripMarkdownCodeAndComments(markdown) {
  const input = String(markdown ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n');
  const output = [];
  let fence = null;
  let inComment = false;

  for (const rawLine of input) {
    if (fence) {
      const closing = rawLine.match(/^ {0,3}(`{3,}|~{3,})\s*$/);
      if (closing && closing[1][0] === fence.char && closing[1].length >= fence.length) fence = null;
      output.push('');
      continue;
    }

    let line = rawLine;
    if (inComment) {
      const end = line.indexOf('-->');
      if (end === -1) {
        output.push('');
        continue;
      }
      line = `${' '.repeat(end + 3)}${line.slice(end + 3)}`;
      inComment = false;
    }

    const opening = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (opening) {
      fence = { char: opening[1][0], length: opening[1].length };
      output.push('');
      continue;
    }

    // 行内代码先于注释处理，避免代码中的 <!-- 被当作注释开头。
    line = line.replace(/(`+)([\s\S]*?)\1/g, (match) => ' '.repeat(match.length));
    while (true) {
      const start = line.indexOf('<!--');
      if (start === -1) break;
      const end = line.indexOf('-->', start + 4);
      if (end === -1) {
        line = line.slice(0, start);
        inComment = true;
        break;
      }
      line = `${line.slice(0, start)}${' '.repeat(end + 3 - start)}${line.slice(end + 3)}`;
    }
    output.push(line);
  }

  return output;
}

function readInlineDestination(line, start) {
  let cursor = start;
  while (cursor < line.length && (line[cursor] === ' ' || line[cursor] === '\t')) cursor += 1;
  if (cursor >= line.length) return null;

  if (line[cursor] === '<') {
    const end = line.indexOf('>', cursor + 1);
    if (end === -1) return null;
    const close = line.indexOf(')', end + 1);
    return { target: line.slice(cursor + 1, end), next: close === -1 ? end + 1 : close + 1 };
  }

  let depth = 0;
  let end = cursor;
  for (; end < line.length; end += 1) {
    const char = line[end];
    if (char === '\\') {
      end += 1;
      continue;
    }
    if (char === '(') {
      depth += 1;
      continue;
    }
    if (char === ')') {
      if (depth === 0) break;
      depth -= 1;
      continue;
    }
    if ((char === ' ' || char === '\t') && depth === 0) break;
  }

  const target = line.slice(cursor, end);
  const close = line.indexOf(')', end);
  return { target, next: close === -1 ? end : close + 1 };
}

function readReferenceDestination(text) {
  const value = text.trim();
  if (!value) return null;
  if (value.startsWith('<')) {
    const end = value.indexOf('>');
    return end === -1 ? null : value.slice(1, end);
  }
  const match = value.match(/^(\S+)/);
  return match ? match[1] : null;
}

export function extractMarkdownLinks(markdown) {
  const lines = stripMarkdownCodeAndComments(markdown);
  const links = [];

  lines.forEach((line, index) => {
    const lineNumber = index + 1;
    const definition = line.match(/^ {0,3}\[([^\]]+)\]:\s*(.*)$/);
    if (definition) {
      const target = readReferenceDestination(definition[2]);
      if (target) links.push({ target, line: lineNumber, kind: 'reference' });
      return;
    }

    let cursor = 0;
    while (cursor < line.length) {
      const marker = line.indexOf('](', cursor);
      if (marker === -1) break;
      const parsed = readInlineDestination(line, marker + 2);
      if (!parsed || !parsed.target) {
        cursor = marker + 2;
        continue;
      }
      links.push({ target: parsed.target, line: lineNumber, kind: 'inline' });
      cursor = Math.max(parsed.next, marker + 2);
    }
  });

  return links;
}

export function isLocalLinkTarget(value) {
  const target = String(value ?? '').trim();
  if (!target) return false;
  if (target.startsWith('#')) return false;
  if (target.startsWith('//')) return false;
  if (target.startsWith('/')) return false;
  return !/^[a-z][a-z0-9+.-]*:/i.test(target);
}

function existsExact({ rootDir, relativePath }) {
  let current = rootDir;
  for (const segment of normalizeChangedPath(relativePath).split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') return false;
    let entries;
    try {
      entries = readdirSync(current);
    } catch {
      return false;
    }
    if (!entries.includes(segment)) return false;
    current = join(current, segment);
  }
  return true;
}

function inspectLocalTarget({ rootDir, sourceFile, target }) {
  const value = String(target).trim();
  const hash = value.indexOf('#');
  const withoutFragment = hash === -1 ? value : value.slice(0, hash);
  const query = withoutFragment.indexOf('?');
  const pathPart = query === -1 ? withoutFragment : withoutFragment.slice(0, query);
  if (!pathPart) return null;

  let decoded;
  try {
    decoded = decodeURIComponent(pathPart);
  } catch {
    return { reason: 'URL 编码无效' };
  }
  if (decoded.includes('\0')) return { reason: '路径包含空字符' };

  const targetPath = resolve(rootDir, dirname(sourceFile), decoded);
  const relativePath = relative(rootDir, targetPath);
  const normalizedRelative = normalizeChangedPath(relativePath);
  if (normalizedRelative === '..' || normalizedRelative.startsWith('../') || isAbsolute(relativePath)) {
    return { reason: '链接指向仓库外', resolved: normalizedRelative };
  }
  if (!existsExact({ rootDir, relativePath })) {
    return { reason: '目标不存在', resolved: normalizedRelative };
  }
  return null;
}

export function checkLocalLinks({ rootDir, files }) {
  const problems = [];
  const checkedFiles = [];
  let links = 0;
  let ignored = 0;

  for (const sourceFile of files) {
    const normalizedFile = normalizeChangedPath(sourceFile);
    let markdown;
    try {
      markdown = readFileSync(join(rootDir, normalizedFile), 'utf8');
    } catch {
      problems.push({ file: normalizedFile, line: 0, target: normalizedFile, reason: '无法读取文件' });
      continue;
    }

    checkedFiles.push(normalizedFile);
    for (const link of extractMarkdownLinks(markdown)) {
      if (!isLocalLinkTarget(link.target)) {
        ignored += 1;
        continue;
      }
      links += 1;
      const problem = inspectLocalTarget({ rootDir, sourceFile: normalizedFile, target: link.target });
      if (problem) {
        problems.push({ file: normalizedFile, line: link.line, target: link.target, ...problem });
      }
    }
  }

  return { files: checkedFiles, links, ignored, problems };
}

function runGit(cwd, args, { allowFailure = false } = {}) {
  const result = spawnSync('git', ['-c', 'core.quotepath=false', ...args], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    shell: false,
  });
  if (result.error) throw new Error(`无法执行 git：${result.error.message}`);
  if (result.status !== 0 && !allowFailure) {
    const detail = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();
    throw new Error(`git ${args.join(' ')} 失败（退出码 ${result.status}）${detail ? `：${detail}` : ''}`);
  }
  return result;
}

function detectRepoRoot(cwd) {
  const result = runGit(cwd, ['rev-parse', '--show-toplevel'], { allowFailure: true });
  const rootDir = result.status === 0 ? result.stdout.trim() : '';
  if (!rootDir) throw new Error('当前目录不在 Git 仓库中，无法计算改动范围。');
  return resolve(rootDir);
}

function revParse(cwd, ref) {
  const result = runGit(cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { allowFailure: true });
  return result.status === 0 ? result.stdout.trim() : undefined;
}

export function resolveRange({ cwd, requestedBase, head = 'HEAD' }) {
  const headCommit = revParse(cwd, head);
  if (!headCommit) throw new Error(`无法解析本次提交 ${head}。`);
  if (!requestedBase) throw new Error('缺少基线提交：请设置 QUALITY_BASE_SHA 或传入 --base。');

  const requested = String(requestedBase).trim();
  if (/^0+$/.test(requested)) {
    const roots = runGit(cwd, ['rev-list', '--max-parents=0', headCommit], { allowFailure: true });
    const root = roots.status === 0 ? roots.stdout.trim().split('\n').filter(Boolean).pop() : undefined;
    return {
      base: root ?? headCommit,
      head: headCommit,
      fallback: true,
      fallbackReason: '基线为全零（新分支或强制推送），无法确认改动范围',
    };
  }

  const baseCommit = revParse(cwd, requested);
  if (!baseCommit) {
    throw new Error(`无法解析质量基线 ${requested}；请确认已检出完整历史（fetch-depth: 0）。`);
  }
  return { base: baseCommit, head: headCommit, fallback: false, fallbackReason: '' };
}

export function listChangedFiles({ cwd, base, head }) {
  const result = runGit(cwd, ['diff', '--name-only', '-z', '--no-renames', base, head]);
  return (result.stdout ?? '')
    .split('\0')
    .map((file) => normalizeChangedPath(file))
    .filter(Boolean)
    .sort();
}

export function runDocsCheck({ rootDir, base, head }) {
  const diff = runGit(rootDir, ['diff', '--check', base, head], { allowFailure: true });
  const changedFiles = listChangedFiles({ cwd: rootDir, base, head });
  const markdown = changedFiles.filter((file) => file.endsWith('.md') && existsExact({ rootDir, relativePath: file }));
  const links = checkLocalLinks({ rootDir, files: markdown });

  return {
    diffOk: diff.status === 0,
    diffOutput: `${diff.stdout ?? ''}${diff.stderr ?? ''}`.trim(),
    changedFiles,
    markdown,
    links,
  };
}

export function formatDocsResult(result) {
  const lines = [];
  if (result.diffOk) {
    lines.push(`差异检查：通过（${result.changedFiles.length} 个文件）。`);
  } else {
    lines.push(`差异检查：失败。${result.diffOutput ? `\n${result.diffOutput}` : ''}`);
  }

  if (result.markdown.length === 0) {
    lines.push('文档链接：本次改动没有 Markdown 文件。');
  } else {
    lines.push(
      `文档链接：检查 ${result.markdown.length} 个 Markdown 文件、${result.links.links} 个本地链接，` +
        `忽略 ${result.links.ignored} 个外部、锚点或站内绝对链接。`,
    );
    for (const problem of result.links.problems) {
      const location = problem.line > 0 ? `${problem.file}:${problem.line}` : problem.file;
      const resolved = problem.resolved ? `（解析为 ${problem.resolved}）` : '';
      lines.push(`  ${location} ${problem.reason}：${problem.target}${resolved}`);
    }
  }

  if (!result.diffOk || result.links.problems.length > 0) lines.push('文档检查未通过。');
  return lines;
}

function parseOptions(argv) {
  const options = { base: undefined, head: 'HEAD', help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--help' || argument === '-h') {
      options.help = true;
    } else if (argument === '--base') {
      const value = argv[index + 1];
      if (!value) throw new Error('--base 需要一个提交或引用。');
      options.base = value;
      index += 1;
    } else if (argument.startsWith('--base=')) {
      options.base = argument.slice('--base='.length);
    } else if (argument === '--head') {
      const value = argv[index + 1];
      if (!value) throw new Error('--head 需要一个提交或引用。');
      options.head = value;
      index += 1;
    } else if (argument.startsWith('--head=')) {
      options.head = argument.slice('--head='.length);
    } else {
      throw new Error(`未知参数：${argument}`);
    }
  }
  return options;
}

function writeGitHubFile(variable, name, value) {
  const file = process.env[variable];
  if (!file) {
    if (variable === 'GITHUB_OUTPUT' && process.env.GITHUB_ACTIONS === 'true') {
      throw new Error('缺少 GITHUB_OUTPUT，无法向工作流传递改动分级。');
    }
    return;
  }
  appendFileSync(file, `${name}=${value}\n`, 'utf8');
}

function reportError(error) {
  const message = error instanceof Error ? error.message : String(error);
  const escaped = message.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  if (process.env.GITHUB_ACTIONS === 'true') {
    console.error(`::error title=quality-scope::${escaped}`);
  } else {
    console.error(`错误：${message}`);
  }
}

function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (!command || command === '--help' || command === '-h') {
    console.log(HELP);
    return;
  }

  const options = parseOptions(rest);
  if (options.help) {
    console.log(HELP);
    return;
  }
  if (command !== 'scope' && command !== 'docs') throw new Error(`未知命令：${command}\n\n${HELP}`);

  const rootDir = detectRepoRoot(process.cwd());
  const range = resolveRange({
    cwd: rootDir,
    requestedBase: options.base ?? process.env.QUALITY_BASE_SHA,
    head: options.head,
  });
  console.log(`比较：${range.base.slice(0, 7)}..${range.head.slice(0, 7)}`);

  if (command === 'scope') {
    const files = listChangedFiles({ cwd: rootDir, base: range.base, head: range.head });
    const classification = classifyChangedFiles(files);
    const scope = {
      ...classification,
      mode: range.fallback ? 'full' : classification.mode,
      fallback: range.fallback,
      fallbackReason: range.fallbackReason,
    };

    for (const line of formatScope(scope)) console.log(line);
    writeGitHubFile('GITHUB_OUTPUT', 'mode', scope.mode);
    writeGitHubFile('GITHUB_OUTPUT', 'base', range.base);
    writeGitHubFile('GITHUB_ENV', 'QUALITY_BASE_SHA', range.base);
    if (scope.mode === 'docs') {
      console.log('文档分级：运行差异、链接和契约测试；工作流、AGENTS.md、依赖、检查配置或脚本改动会触发完整检查。');
    }
    return;
  }

  const result = runDocsCheck({ rootDir, base: range.base, head: range.head });
  for (const line of formatDocsResult(result)) console.log(line);
  if (!result.diffOk || result.links.problems.length > 0) process.exitCode = 1;
}

const entry = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : '';
if (entry && import.meta.url === entry) {
  try {
    main();
  } catch (error) {
    reportError(error);
    process.exitCode = 1;
  }
}
