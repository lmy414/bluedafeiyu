import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import ts from 'typescript';

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.astro']);
const RESOLVE_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.astro', '.json'];
const SKIPPED_SCHEMES = ['astro:', 'virtual:', 'data:', 'http:', 'https:'];

function toPosix(value) {
  return value.split(sep).join('/');
}

function readText(file) {
  return readFileSync(file, 'utf8');
}

export function readJsonFile(file) {
  return JSON.parse(readText(file));
}

export function discoverPackages(rootDir) {
  const packages = [];
  for (const group of ['apps', 'packages']) {
    const groupDir = join(rootDir, group);
    if (!existsSync(groupDir)) continue;
    for (const entry of readdirSync(groupDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const absoluteDir = join(groupDir, entry.name);
      const manifestFile = join(absoluteDir, 'package.json');
      if (!existsSync(manifestFile)) continue;
      const manifest = readJsonFile(manifestFile);
      packages.push({
        kind: group === 'apps' ? 'app' : 'package',
        dir: toPosix(relative(rootDir, absoluteDir)),
        absoluteDir,
        manifestFile,
        name: manifest.name,
        manifest,
        dependencies: new Set([
          ...Object.keys(manifest.dependencies ?? {}),
          ...Object.keys(manifest.devDependencies ?? {}),
          ...Object.keys(manifest.peerDependencies ?? {}),
          ...Object.keys(manifest.optionalDependencies ?? {}),
        ]),
      });
    }
  }
  return packages.sort((left, right) => left.name.localeCompare(right.name));
}

function walkDirectory(directory, files) {
  if (!existsSync(directory)) return;
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.astro' || entry.name === '.build')
      continue;
    const absolute = join(directory, entry.name);
    if (entry.isDirectory()) walkDirectory(absolute, files);
    else if (SOURCE_EXTENSIONS.has(extname(entry.name))) files.push(absolute);
  }
}

export function walkSourceFiles(packages) {
  const files = [];
  for (const pkg of packages) {
    walkDirectory(join(pkg.absoluteDir, 'src'), files);
    walkDirectory(join(pkg.absoluteDir, 'tests'), files);
    walkDirectory(join(pkg.absoluteDir, 'test'), files);
  }
  return [...new Set(files)].sort();
}

export function findPackageForFile(file, packages) {
  return packages.find((pkg) => file === pkg.absoluteDir || file.startsWith(`${pkg.absoluteDir}${sep}`));
}

export function packageNameOf(specifier) {
  if (specifier.startsWith('@')) {
    const [scope, name] = specifier.split('/');
    return name ? `${scope}/${name}` : scope;
  }
  return specifier.split('/')[0];
}

export function isBuiltinSpecifier(specifier) {
  if (specifier.startsWith('node:')) return true;
  return builtinModules.includes(specifier) || builtinModules.includes(specifier.split('/')[0]);
}

export function isSkippedSpecifier(specifier) {
  return SKIPPED_SCHEMES.some((scheme) => specifier.startsWith(scheme));
}

export function resolveWorkspaceSpecifier(specifier, packages) {
  const match = [...packages]
    .sort((left, right) => right.name.length - left.name.length)
    .find((pkg) => specifier === pkg.name || specifier.startsWith(`${pkg.name}/`));
  if (!match) return undefined;
  return { pkg: match, subpath: specifier.slice(match.name.length) };
}

function astroScriptSources(source) {
  const chunks = [];
  const frontmatter = source.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (frontmatter) chunks.push(frontmatter[1]);
  const scriptPattern = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  for (const match of source.matchAll(scriptPattern)) chunks.push(match[1]);
  return chunks.join('\n');
}

function scriptKindOf(file) {
  if (file.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (file.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (/\.(?:js|mjs|cjs)$/.test(file)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

function namedBindingsAreTypeOnly(bindings) {
  if (!bindings) return false;
  if (ts.isNamespaceImport(bindings)) return false;
  return bindings.elements.length > 0 && bindings.elements.every((element) => element.isTypeOnly);
}

function importIsTypeOnly(node) {
  if (node.importClause?.isTypeOnly) return true;
  const clause = node.importClause;
  if (!clause || clause.name) return false;
  return namedBindingsAreTypeOnly(clause.namedBindings);
}

function exportIsTypeOnly(node) {
  if (node.isTypeOnly) return true;
  return Boolean(
    node.exportClause &&
    ts.isNamedExports(node.exportClause) &&
    node.exportClause.elements.length > 0 &&
    node.exportClause.elements.every((element) => element.isTypeOnly),
  );
}

export function extractImports(source, file) {
  const text = file.endsWith('.astro') ? astroScriptSources(source) : source;
  const sourceFile = ts.createSourceFile(`${file}.ts`, text, ts.ScriptTarget.Latest, true, scriptKindOf(file));
  const imports = [];
  const seen = new Set();
  const add = (specifier, position, typeOnly) => {
    const key = `${specifier}\u0000${typeOnly ? 'type' : 'value'}`;
    if (seen.has(key)) return;
    seen.add(key);
    const line = sourceFile.getLineAndCharacterOfPosition(position).line + 1;
    imports.push({ specifier, line, typeOnly });
  };

  const visit = (node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      add(node.moduleSpecifier.text, node.getStart(sourceFile), importIsTypeOnly(node));
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      add(node.moduleSpecifier.text, node.getStart(sourceFile), exportIsTypeOnly(node));
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      const expression = node.moduleReference.expression;
      if (ts.isStringLiteral(expression)) add(expression.text, node.getStart(sourceFile), node.isTypeOnly);
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length === 1 &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      add(node.arguments[0].text, node.getStart(sourceFile), false);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return imports;
}

export function resolveRelativeImport(file, specifier) {
  const clean = specifier.split(/[?#]/)[0];
  const base = resolve(dirname(file), clean);
  const candidates = [base];
  if (extname(clean) === '.js') {
    candidates.push(base.replace(/\.js$/, '.ts'), base.replace(/\.js$/, '.tsx'));
  }
  if (extname(clean) === '.mjs') {
    candidates.push(base.replace(/\.mjs$/, '.mts'));
  }
  if (extname(clean) === '') {
    for (const extension of RESOLVE_EXTENSIONS) candidates.push(`${base}${extension}`);
    for (const extension of RESOLVE_EXTENSIONS) candidates.push(join(base, `index${extension}`));
  }
  return candidates.find((candidate) => existsSync(candidate) && statSync(candidate).isFile());
}

function isInside(candidate, directory) {
  return candidate === directory || candidate.startsWith(`${directory}${sep}`);
}

function detectCycles(graph) {
  const findings = [];
  const visited = new Set();
  const stack = [];
  const inStack = new Set();
  const seen = new Set();

  function visit(node) {
    visited.add(node);
    stack.push(node);
    inStack.add(node);
    for (const next of graph.get(node) ?? []) {
      if (!graph.has(next)) continue;
      if (inStack.has(next)) {
        const start = stack.indexOf(next);
        const cycle = stack.slice(start);
        const canonical = [...cycle].sort().join('\u0000');
        if (!seen.has(canonical)) {
          seen.add(canonical);
          findings.push(cycle);
        }
      } else if (!visited.has(next)) {
        visit(next);
      }
    }
    stack.pop();
    inStack.delete(node);
  }

  for (const node of graph.keys()) {
    if (!visited.has(node)) visit(node);
  }
  return findings;
}

function packageCycles(packages) {
  const names = new Set(packages.map((pkg) => pkg.name));
  const graph = new Map();
  for (const pkg of packages) {
    graph.set(
      pkg.name,
      [...pkg.dependencies].filter((dependency) => names.has(dependency)),
    );
  }
  return detectCycles(graph).map((cycle) => ({ cycle, pkg: packages.find((entry) => entry.name === cycle[0]) }));
}

function scanSourceImports(rootDir, packages, files) {
  const findings = [];
  const moduleGraph = new Map();

  for (const file of files) {
    const pkg = findPackageForFile(file, packages);
    if (!pkg) continue;
    const source = readText(file);
    const displayFile = toPosix(relative(rootDir, file));
    const imports = extractImports(source, file);
    for (const { specifier, line, typeOnly } of imports) {
      const finding = { file: displayFile, line };
      if (isSkippedSpecifier(specifier) || isBuiltinSpecifier(specifier)) continue;

      if (specifier.startsWith('.')) {
        const lexical = resolve(dirname(file), specifier.split(/[?#]/)[0]);
        if (!isInside(lexical, pkg.absoluteDir)) {
          findings.push({
            ...finding,
            rule: 'package-source-escape',
            detail: `相对导入越过包边界：${specifier}`,
          });
          continue;
        }
        const target = resolveRelativeImport(file, specifier);
        if (!target || !isInside(target, pkg.absoluteDir)) continue;
        if (!typeOnly) {
          if (!moduleGraph.has(file)) moduleGraph.set(file, new Set());
          moduleGraph.get(file).add(target);
        }
        continue;
      }

      const workspace = resolveWorkspaceSpecifier(specifier, packages);
      if (workspace) {
        if (workspace.pkg.name !== pkg.name && !pkg.dependencies.has(workspace.pkg.name)) {
          findings.push({
            ...finding,
            rule: 'workspace-import-undeclared',
            detail: `导入了未在 package.json 声明的 ${workspace.pkg.name}`,
          });
        }
        if (workspace.pkg.kind === 'app' && workspace.pkg.name !== pkg.name) {
          findings.push({
            ...finding,
            rule: 'cross-app-import',
            detail: `应用之间不得互相导入：${workspace.pkg.name}`,
          });
        }
        if (/(^|\/)(src|dist)(\/|$)/.test(workspace.subpath)) {
          findings.push({
            ...finding,
            rule: 'workspace-internal-path',
            detail: `必须使用包的公开导出，不能直接引用源码或构建产物：${specifier}`,
          });
        }
        continue;
      }

      const dependency = packageNameOf(specifier);
      if (!pkg.dependencies.has(dependency)) {
        findings.push({
          ...finding,
          rule: 'dependency-undeclared',
          detail: `导入了未在 package.json 声明的依赖 ${dependency}`,
        });
      }
    }
  }

  for (const cycle of detectCycles(moduleGraph)) {
    const first = toPosix(relative(rootDir, cycle[0]));
    const path = [...cycle, cycle[0]].map((file) => toPosix(relative(rootDir, file))).join(' -> ');
    findings.push({
      rule: 'module-cycle',
      file: first,
      detail: `相对导入形成环：${path}`,
    });
  }

  return findings;
}

function scanTsconfig(rootDir, packages) {
  const findings = [];
  const baseFile = join(rootDir, 'tsconfig.base.json');
  if (!existsSync(baseFile)) {
    findings.push({ file: 'tsconfig.base.json', rule: 'tsconfig-strict', detail: '缺少根 tsconfig.base.json' });
    return findings;
  }
  const base = readJsonFile(baseFile);
  if (base.compilerOptions?.strict !== true) {
    findings.push({
      file: 'tsconfig.base.json',
      rule: 'tsconfig-strict',
      detail: 'compilerOptions.strict 必须为 true',
    });
  }
  if (base.compilerOptions?.noUncheckedIndexedAccess !== true) {
    findings.push({
      file: 'tsconfig.base.json',
      rule: 'tsconfig-strict',
      detail: 'compilerOptions.noUncheckedIndexedAccess 必须为 true',
    });
  }
  for (const pkg of packages) {
    const file = join(pkg.absoluteDir, 'tsconfig.json');
    const displayFile = toPosix(relative(rootDir, file));
    if (!existsSync(file)) {
      findings.push({ file: displayFile, rule: 'tsconfig-extends', detail: '缺少 tsconfig.json' });
      continue;
    }
    const config = readJsonFile(file);
    if (typeof config.extends !== 'string') {
      findings.push({ file: displayFile, rule: 'tsconfig-extends', detail: 'tsconfig.json 必须继承共享严格配置' });
      continue;
    }
    const expected = pkg.name === '@dafeiyu/web' ? 'astro/tsconfigs/strict' : '../../tsconfig.base.json';
    if (config.extends !== expected) {
      findings.push({
        file: displayFile,
        rule: 'tsconfig-extends',
        detail: `tsconfig.json 应继承 ${expected}，当前为 ${config.extends}`,
      });
    }
  }
  return findings;
}

export function scanArchitecture(rootDir) {
  const packages = discoverPackages(rootDir);
  const findings = [];
  const seenNames = new Set();
  for (const pkg of packages) {
    if (!pkg.name) {
      findings.push({
        file: toPosix(relative(rootDir, pkg.manifestFile)),
        rule: 'package-name',
        detail: 'package.json 缺少 name',
      });
    } else if (seenNames.has(pkg.name)) {
      findings.push({
        file: toPosix(relative(rootDir, pkg.manifestFile)),
        rule: 'duplicate-package-name',
        detail: `重复的工作区包名：${pkg.name}`,
      });
    } else {
      seenNames.add(pkg.name);
    }
  }

  for (const { cycle, pkg } of packageCycles(packages)) {
    findings.push({
      file: pkg ? toPosix(relative(rootDir, pkg.manifestFile)) : 'package.json',
      rule: 'package-cycle',
      detail: `工作区包依赖成环：${cycle.join(' -> ')} -> ${cycle[0]}`,
    });
  }

  const files = walkSourceFiles(packages);
  findings.push(...scanSourceImports(rootDir, packages, files));
  findings.push(...scanTsconfig(rootDir, packages));
  return { findings, packages, files };
}
