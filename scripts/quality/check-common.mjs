import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const DEFAULT_EXCLUDES = ['node_modules', 'dist', '.astro', '.build', '.cache', 'coverage'];

const DEFAULT_PREFIX_EXCLUDES = ['apps/web/public/', 'tests/quality/fixtures/'];

export const LINT_EXTENSIONS = ['.js', '.cjs', '.mjs', '.ts', '.cts', '.mts', '.tsx', '.jsx', '.astro'];
export const FORMAT_EXTENSIONS = [
  '.js',
  '.cjs',
  '.mjs',
  '.ts',
  '.cts',
  '.mts',
  '.tsx',
  '.jsx',
  '.astro',
  '.css',
  '.json',
  '.yaml',
  '.yml',
];
export function isMain(moduleUrl) {
  if (!process.argv[1]) return false;
  return resolve(process.argv[1]) === fileURLToPath(moduleUrl);
}

export function toPosix(value) {
  return value.split(sep).join('/');
}

const ANSI_PATTERN = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, 'g');

export function stripAnsi(value) {
  return value.replace(ANSI_PATTERN, '');
}

export function parseArgs(argv) {
  const options = {
    all: false,
    base: undefined,
    updateBaseline: false,
    write: false,
    help: false,
    quiet: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--all') options.all = true;
    else if (argument === '--update-baseline') options.updateBaseline = true;
    else if (argument === '--write') options.write = true;
    else if (argument === '--check') options.write = false;
    else if (argument === '--quiet') options.quiet = true;
    else if (argument === '--help' || argument === '-h') options.help = true;
    else if (argument === '--base') {
      const value = argv[index + 1];
      if (!value) throw new Error('--base 需要一个 Git 提交或分支名。');
      options.base = value;
      index += 1;
    } else if (argument.startsWith('--base=')) {
      const value = argument.slice('--base='.length);
      if (!value) throw new Error('--base 需要一个 Git 提交或分支名。');
      options.base = value;
    } else {
      throw new Error(`未知参数：${argument}`);
    }
  }
  return options;
}

export function run(command, args, { cwd = root, env, allowFailure = false, timeout = 600_000, stdio = 'pipe' } = {}) {
  const result = spawnSync(command, args, {
    cwd,
    env: env ? { ...process.env, ...env } : process.env,
    encoding: stdio === 'pipe' ? 'utf8' : undefined,
    maxBuffer: 64 * 1024 * 1024,
    timeout,
    shell: false,
    stdio,
  });
  if (result.error) throw new Error(`无法执行 ${command}：${result.error.message}`);
  if (result.status !== 0 && !allowFailure) {
    const detail = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();
    throw new Error(`${command} ${args.join(' ')} 执行失败（退出码 ${result.status}）。${detail ? `\n${detail}` : ''}`);
  }
  return result;
}

export function git(args, { cwd = root, allowFailure = false } = {}) {
  return run('git', ['-c', 'core.quotepath=false', ...args], { cwd, allowFailure });
}

function gitZ(args) {
  const result = git(args);
  return (result.stdout ?? '')
    .split('\u0000')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function verifyCommit(ref) {
  const result = git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { allowFailure: true });
  return result.status === 0 ? (result.stdout ?? '').trim() : undefined;
}

export function resolveBase(explicitBase) {
  const requested =
    explicitBase || process.env.QUALITY_BASE_SHA || process.env.QUALITY_BASE_REF || process.env.GITHUB_BASE_SHA;
  if (requested) {
    const commit = verifyCommit(requested);
    if (!commit) throw new Error(`无法解析质量检查基线：${requested}`);
    return { ref: requested, commit, explicit: true, label: requested };
  }
  if (process.env.CI) {
    throw new Error('CI 环境必须用 QUALITY_BASE_SHA 或 --base 指定本次变更的基线提交，避免只检查干净检出中的空差异。');
  }
  for (const candidate of ['origin/main', 'main']) {
    const commit = verifyCommit(candidate);
    if (commit) return { ref: candidate, commit, explicit: false, label: candidate };
  }
  const commit = verifyCommit('HEAD');
  return { ref: 'HEAD', commit, explicit: false, label: 'HEAD（仅工作树）' };
}

function isExcluded(file, extraPrefixes) {
  const segments = file.split('/');
  if (DEFAULT_EXCLUDES.some((segment) => segments.includes(segment))) return true;
  if (DEFAULT_PREFIX_EXCLUDES.some((prefix) => file.startsWith(prefix))) return true;
  if (extraPrefixes.some((prefix) => file.startsWith(prefix))) return true;
  return file === 'pnpm-lock.yaml';
}

export function listTrackedFiles() {
  return new Set(gitZ(['ls-files', '-z']).map(toPosix));
}

export function listHistoricalFiles() {
  const historical = listTrackedFiles();
  const base = resolveBase();
  const mergeBase = git(['merge-base', base.commit, 'HEAD'], { allowFailure: true });
  const from = mergeBase.status === 0 && mergeBase.stdout.trim() ? mergeBase.stdout.trim() : base.commit;
  const changed = new Set(
    [
      ...gitZ(['diff', '--name-only', '-z', '--diff-filter=ACMRT', from, 'HEAD']),
      ...gitZ(['diff', '--name-only', '-z', '--diff-filter=ACMRT', 'HEAD']),
      ...gitZ(['ls-files', '--others', '--exclude-standard', '-z']),
    ].map(toPosix),
  );
  for (const file of changed) historical.delete(file);
  return historical;
}

export function listQualityFiles({ all = false, base, extensions, extraExcludePrefixes = [] } = {}) {
  let names;
  let mode;
  let baseInfo;
  if (all) {
    names = gitZ(['ls-files', '--cached', '--others', '--exclude-standard', '-z']);
    mode = '全量';
  } else {
    baseInfo = resolveBase(base);
    const mergeBase = git(['merge-base', baseInfo.commit, 'HEAD'], { allowFailure: true });
    const from = mergeBase.status === 0 && mergeBase.stdout.trim() ? mergeBase.stdout.trim() : baseInfo.commit;
    const committed = gitZ(['diff', '--name-only', '-z', '--diff-filter=ACMRT', from, 'HEAD']);
    const working = gitZ(['diff', '--name-only', '-z', '--diff-filter=ACMRT', 'HEAD']);
    const untracked = gitZ(['ls-files', '--others', '--exclude-standard', '-z']);
    names = [...new Set([...committed, ...working, ...untracked])];
    mode = `增量（${baseInfo.label}）`;
  }

  const allowed = new Set(extensions);
  const files = names
    .map(toPosix)
    .filter((file) => allowed.has(extname(file)))
    .filter((file) => !isExcluded(file, extraExcludePrefixes))
    .filter((file) => existsSync(join(root, file)))
    .sort();

  return { files, mode, base: baseInfo };
}

export function readJson(file, fallback) {
  if (!existsSync(file)) return fallback;
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function writeJson(file, value) {
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

export function readBaseline(rootDir = root) {
  const file = join(rootDir, 'scripts', 'quality', 'baseline.json');
  const content = readJson(file, { version: 1, sections: {} });
  if (!content.sections) content.sections = {};
  return content;
}

export function writeBaselineSection(name, aggregatedEntries, rootDir = root) {
  const file = join(rootDir, 'scripts', 'quality', 'baseline.json');
  const baseline = readBaseline(rootDir);
  baseline.version = 1;
  baseline.sections[name] = {
    updatedAt: new Date().toISOString(),
    entries: aggregatedEntries
      .map(({ file: entryFile, rule, detail, count }) => ({ file: entryFile, rule, detail, count }))
      .sort((left, right) => `${left.file}\u0000${left.rule}`.localeCompare(`${right.file}\u0000${right.rule}`)),
  };
  writeJson(file, baseline);
}

export function defaultKey(finding) {
  return `${finding.file}\u0000${finding.rule}\u0000${finding.detail}`;
}

export function aggregateFindings(findings, keyOf = defaultKey) {
  const aggregated = new Map();
  for (const finding of findings) {
    const key = keyOf(finding);
    const existing = aggregated.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      aggregated.set(key, {
        key,
        file: finding.file,
        rule: finding.rule,
        detail: finding.detail,
        line: finding.line,
        count: 1,
      });
    }
  }
  return [...aggregated.values()].sort((left, right) => left.key.localeCompare(right.key));
}

export function compareToBaseline(currentEntries, baselineEntries, keyOf = defaultKey, { partial = false } = {}) {
  const baselineCounts = new Map();
  for (const entry of baselineEntries) {
    const key = keyOf(entry);
    baselineCounts.set(key, (baselineCounts.get(key) ?? 0) + (entry.count ?? 1));
  }
  const currentCounts = new Map(currentEntries.map((entry) => [entry.key, entry.count]));
  const newFindings = [];
  let suppressed = 0;
  for (const entry of currentEntries) {
    const known = baselineCounts.get(entry.key) ?? 0;
    if (entry.count > known) {
      newFindings.push({ ...entry, count: entry.count - known });
      suppressed += known;
    } else {
      suppressed += entry.count;
    }
  }
  let stale = 0;
  if (!partial) {
    for (const [key, count] of baselineCounts) {
      stale += Math.max(0, count - (currentCounts.get(key) ?? 0));
    }
  }
  return { newFindings, suppressed, stale };
}

export function formatFinding(finding) {
  const location = finding.line ? `${finding.file}:${finding.line}` : finding.file;
  return `${location} [${finding.rule}] ${finding.detail}`;
}

export function finishCheck({
  name,
  label,
  findings,
  keyOf = defaultKey,
  updateBaseline = false,
  checked,
  mode,
  rootDir = root,
  baselinePathOf = (finding) => finding.file,
  partial = false,
}) {
  const aggregated = aggregateFindings(findings, keyOf);
  if (updateBaseline) {
    const historical = listHistoricalFiles();
    const existing = readBaseline(rootDir).sections[name]?.entries ?? [];
    const existingByKey = new Map(existing.map((entry) => [keyOf(entry), entry]));
    const committed = [];
    let skipped = 0;
    for (const entry of aggregated) {
      if (historical.has(baselinePathOf(entry))) {
        committed.push(entry);
        continue;
      }
      const previous = existingByKey.get(entry.key);
      if (previous) committed.push({ ...entry, count: previous.count });
      else skipped += 1;
    }
    if (skipped > 0) {
      console.warn(`基线更新跳过 ${skipped} 个新增或已修改文件的问题；修复后再提交，不要写入基线。`);
    }
    writeBaselineSection(name, committed, rootDir);
    const total = committed.reduce((sum, entry) => sum + entry.count, 0);
    console.log(`${label}：已写入 ${total} 条基线（${committed.length} 个指纹）。`);
    return { ok: true, total, newCount: 0, suppressed: total, stale: 0 };
  }

  const baselineEntries = readBaseline(rootDir).sections[name]?.entries ?? [];
  const comparison = compareToBaseline(aggregated, baselineEntries, keyOf, { partial });
  const total = aggregated.reduce((sum, entry) => sum + entry.count, 0);
  const newCount = comparison.newFindings.reduce((sum, entry) => sum + entry.count, 0);
  console.log(
    `${label}：${mode}，检查 ${checked} 个文件，问题 ${total} 个（基线内 ${comparison.suppressed}，新增 ${newCount}）。`,
  );

  if (newCount > 0) {
    console.error(`\n新增问题（不在基线内）：`);
    for (const finding of comparison.newFindings.slice(0, 50)) {
      console.error(`  ${formatFinding(finding)}${finding.count > 1 ? `（${finding.count} 次）` : ''}`);
    }
    if (comparison.newFindings.length > 50) {
      console.error(`  ...另有 ${comparison.newFindings.length - 50} 个指纹未展示。`);
    }
    console.error(`\n请修复新增问题；确认属于历史遗留时运行对应命令的 --update-baseline 并审查差异。`);
    return { ok: false, total, newCount, suppressed: comparison.suppressed, stale: comparison.stale };
  }

  if (comparison.stale > 0) {
    console.warn(`基线中有 ${comparison.stale} 个问题已不再出现，可用 --update-baseline 收缩。`);
  }
  return { ok: true, total, newCount, suppressed: comparison.suppressed, stale: comparison.stale };
}

export function exitFor(result) {
  process.exitCode = result.ok ? 0 : 1;
}
