import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

import { exitFor, finishCheck, isMain, parseArgs, root } from './check-common.mjs';

const HELP = `用法：node scripts/quality/check-seo.mjs [--update-baseline]

检查公开页面的静态 SEO 结构：共享布局的 canonical、hreflang、Open Graph、JSON-LD，
页面是否统一使用布局，以及 sitemap、robots、llms 入口是否保留。`;

function toPosix(value) {
  return value.split(sep).join('/');
}

function read(file) {
  return readFileSync(file, 'utf8');
}

function listAstroFiles(directory) {
  if (!existsSync(directory)) return [];
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const absolute = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...listAstroFiles(absolute));
    else if (entry.name.endsWith('.astro')) files.push(absolute);
  }
  return files;
}

function collectPageImports(pageFile) {
  const source = read(pageFile);
  const imports = new Map();
  const pattern = /import\s+([A-Za-z_$][\w$]*)\s+from\s+['"]([^'"]+\.astro)['"]/g;
  for (const match of source.matchAll(pattern)) {
    imports.set(match[1], resolve(dirname(pageFile), match[2]));
  }
  return { source, imports };
}

export function collectSeoFindings(rootDir) {
  const webDir = join(rootDir, 'apps', 'web');
  const layoutFile = join(webDir, 'src', 'layouts', 'BaseLayout.astro');
  const pageFile = join(webDir, 'src', 'pages', '[...path].astro');
  const notFoundPage = join(webDir, 'src', 'pages', '404.astro');
  const errorPage = join(webDir, 'src', 'components', 'ErrorPage.astro');
  const seoFile = join(webDir, 'src', 'lib', 'seo.ts');
  const seoIndexFile = join(webDir, 'src', 'lib', 'seo-index.ts');
  const findings = [];
  const missingFiles = [layoutFile, pageFile, notFoundPage, errorPage, seoFile, seoIndexFile].filter(
    (file) => !existsSync(file),
  );
  for (const file of missingFiles) {
    findings.push({
      file: toPosix(relative(rootDir, file)),
      rule: 'seo-file',
      detail: 'SEO 关键文件缺失',
    });
  }
  if (missingFiles.length > 0) return findings;

  const layout = read(layoutFile);
  const layoutChecks = [
    ['seo-title', '<title>', '共享布局缺少 <title>'],
    ['seo-description', 'name="description"', '共享布局缺少 description'],
    ['seo-canonical', 'rel="canonical"', '共享布局缺少 canonical'],
    ['seo-hreflang', 'rel="alternate"', '共享布局缺少 hreflang alternate'],
    ['seo-hreflang', 'hreflang', '共享布局缺少 hreflang 属性'],
    ['seo-open-graph', 'property="og:title"', '共享布局缺少 og:title'],
    ['seo-open-graph', 'property="og:description"', '共享布局缺少 og:description'],
    ['seo-open-graph', 'property="og:url"', '共享布局缺少 og:url'],
    ['seo-json-ld', 'application/ld+json', '共享布局缺少 JSON-LD'],
    ['seo-html-lang', '<html lang=', '共享布局缺少 html lang'],
    ['seo-noindex', 'name="robots"', '共享布局缺少 noindex 输出'],
    ['seo-index-metadata', 'pageIndexMetadata', '共享布局未使用统一的索引元数据'],
  ];
  for (const [rule, needle, detail] of layoutChecks) {
    if (!layout.includes(needle)) {
      findings.push({ file: toPosix(relative(rootDir, layoutFile)), rule, detail });
    }
  }

  const { source: pageSource, imports } = collectPageImports(pageFile);
  const usedTags = new Set([...pageSource.matchAll(/<([A-Z][\w$]*)/g)].map((match) => match[1]));
  for (const [localName, file] of imports) {
    if (!usedTags.has(localName) || !existsSync(file)) continue;
    const source = read(file);
    if (!source.includes('BaseLayout.astro') || !source.includes('<BaseLayout')) {
      findings.push({
        file: toPosix(relative(rootDir, file)),
        rule: 'seo-page-layout',
        detail: `${localName} 被 [...path].astro 直接渲染，但没有统一使用 BaseLayout`,
      });
    }
  }

  const componentsDir = join(webDir, 'src', 'components');
  for (const file of listAstroFiles(componentsDir)) {
    if (!file.endsWith('Page.astro')) continue;
    const source = read(file);
    if (!source.includes('<BaseLayout')) {
      findings.push({
        file: toPosix(relative(rootDir, file)),
        rule: 'seo-page-layout',
        detail: '页面组件必须使用共享 BaseLayout 输出 SEO 元数据',
      });
    }
  }

  for (const file of listAstroFiles(join(webDir, 'src', 'pages'))) {
    if (read(file).includes('<html')) {
      findings.push({
        file: toPosix(relative(rootDir, file)),
        rule: 'seo-page-html',
        detail: '页面不得直接输出 <html>，请通过 BaseLayout',
      });
    }
  }

  if (!read(errorPage).includes('noindex')) {
    findings.push({
      file: toPosix(relative(rootDir, errorPage)),
      rule: 'seo-404-noindex',
      detail: '错误页必须通过 BaseLayout 设置 noindex',
    });
  }
  if (!read(notFoundPage).includes('<ErrorPage')) {
    findings.push({
      file: toPosix(relative(rootDir, notFoundPage)),
      rule: 'seo-404-layout',
      detail: '404 页必须使用 ErrorPage',
    });
  }

  const seoSource = read(seoFile);
  const seoMarkers = [
    ['seo-sitemap', '/sitemap.xml', '缺少 sitemap.xml 路由'],
    ['seo-robots', '/robots.txt', '缺少 robots.txt 路由'],
    ['seo-llms', '/llms.txt', '缺少 llms.txt 路由'],
    ['seo-robots', 'Sitemap:', 'robots.txt 未声明 Sitemap'],
  ];
  for (const [rule, needle, detail] of seoMarkers) {
    if (!seoSource.includes(needle)) {
      findings.push({ file: toPosix(relative(rootDir, seoFile)), rule, detail });
    }
  }

  const indexSource = read(seoIndexFile);
  const indexMarkers = [
    ['seo-alternates', 'canonical', '索引元数据缺少 canonical'],
    ['seo-alternates', 'alternates', '索引元数据缺少语言 alternate'],
    ['seo-alternates', 'hreflang', '索引元数据缺少 hreflang'],
    ['seo-alternates', 'x-default', '索引元数据缺少 x-default'],
  ];
  for (const [rule, needle, detail] of indexMarkers) {
    if (!indexSource.includes(needle)) {
      findings.push({ file: toPosix(relative(rootDir, seoIndexFile)), rule, detail });
    }
  }

  return findings;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(HELP);
    return;
  }
  const findings = collectSeoFindings(root);
  const pageCount = listAstroFiles(join(root, 'apps', 'web', 'src', 'pages')).length;
  const result = finishCheck({
    name: 'seo',
    label: 'SEO 结构',
    findings,
    updateBaseline: options.updateBaseline,
    checked: pageCount,
    mode: '全量',
  });
  exitFor(result);
}

if (isMain(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`SEO 检查失败：${error.message}`);
    process.exitCode = 1;
  }
}
