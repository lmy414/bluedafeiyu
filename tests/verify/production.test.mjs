import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import {
  exitCodeFor,
  formatReport,
  parseArguments,
  validateOrigin,
  verifyProduction,
} from '../../scripts/verify/production.mjs';

const LOCALES = ['zh', 'zh-hant', 'en', 'ja'];
const HTML_LANG = { zh: 'zh-CN', 'zh-hant': 'zh-Hant', en: 'en', ja: 'ja' };
const REPO_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));

const names = { zh: '验收样例', en: 'Verification Sample', ja: '検証サンプル' };
const characterNames = { zh: '验收角色', en: 'Verification Role', ja: '検証ロール' };
const author = '样例作者';
const slug = 'verify-sample';
const characterId = 'verify-role';

const originalBytes = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('fixture-original')]);
const thumbBytes = Buffer.concat([Buffer.from('52494646', 'hex'), Buffer.from('fixture-thumb')]);
const displayBytes = Buffer.concat([Buffer.from('52494646', 'hex'), Buffer.from('fixture-display')]);
const sha256 = createHash('sha256').update(originalBytes).digest('hex');
const workId = `sticker_${sha256.slice(0, 24)}`;

function pathForLocale(locale, path) {
  return locale === 'zh' ? path : `/${locale}${path}`;
}

function listen(server) {
  return new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolvePromise();
    });
  });
}

async function closeServer(server) {
  server.closeAllConnections?.();
  await new Promise((resolvePromise) => server.close(resolvePromise));
}

function send(res, status, body, contentType = 'text/plain; charset=utf-8', method = 'GET') {
  const buffer = Buffer.from(body);
  res.writeHead(status, {
    'content-type': contentType,
    'content-length': String(buffer.length),
    'cache-control': 'public, max-age=60, s-maxage=300',
    'cf-cache-status': 'HIT',
    age: '37',
    'cf-ray': '8f00test-HKG',
    server: 'cloudflare',
  });
  res.end(method === 'HEAD' ? undefined : buffer);
}

function sendJson(res, value, method = 'GET') {
  send(res, 200, JSON.stringify(value), 'application/json; charset=utf-8', method);
}

function createData(mediaBase) {
  return {
    workId,
    slug,
    author,
    names,
    characterId,
    characterNames,
    sha256,
    categoryId: 'standing',
    media: {
      originalUrl: `${mediaBase}/originals/${sha256.slice(0, 2)}/${sha256}.png`,
      thumbnailUrl: `${mediaBase}/thumbs/${sha256.slice(0, 2)}/${sha256}.webp`,
      displayUrl: `${mediaBase}/display/${sha256.slice(0, 2)}/${sha256}.webp`,
    },
  };
}

function workPageHtml(base, media, locale, label = names[locale] ?? names.zh) {
  const canonical = `${base}${pathForLocale(locale, `/works/${slug}.html`)}`;
  const alternates = [
    ...LOCALES.map((lang) => [HTML_LANG[lang], `${base}${pathForLocale(lang, `/works/${slug}.html`)}`]),
    ['x-default', `${base}/works/${slug}.html`],
  ];
  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage',
        name: label,
        url: canonical,
        inLanguage: HTML_LANG[locale],
        primaryImageOfPage: { '@id': `${canonical}#image` },
      },
      { '@type': 'BreadcrumbList', itemListElement: [] },
      {
        '@type': 'ImageObject',
        '@id': `${canonical}#image`,
        name: label,
        url: canonical,
        contentUrl: media.originalUrl,
        thumbnailUrl: media.thumbnailUrl,
        creator: { '@type': 'Person', name: author },
        creditText: `${author}；蓝色大肥鱼（整理收录）`,
      },
    ],
  };
  return `<!doctype html><html lang="${HTML_LANG[locale]}"><head><meta charset="utf-8">
<title>${label} · 验收 | 蓝色大肥鱼</title><meta name="description" content="验收样例说明">
<link rel="canonical" href="${canonical}">
${alternates.map(([lang, href]) => `<link rel="alternate" hreflang="${lang}" href="${href}">`).join('\n')}
<meta property="og:url" content="${canonical}"><meta property="og:image" content="${media.displayUrl}">
<script type="application/ld+json">${JSON.stringify(jsonLd)}</script></head>
<body><h1>${label}</h1><p>来源作者 ${author}</p><a href="${canonical}">详情</a></body></html>`;
}

function characterPageHtml(base, media, locale, label = characterNames[locale] ?? characterNames.zh) {
  const canonical = `${base}${pathForLocale(locale, `/characters/${characterId}`)}`;
  const workUrl = `${base}${pathForLocale(locale, `/works/${slug}.html`)}`;
  const alternates = [
    ...LOCALES.map((lang) => [HTML_LANG[lang], `${base}${pathForLocale(lang, `/characters/${characterId}`)}`]),
    ['x-default', `${base}/characters/${characterId}`],
  ];
  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        name: label,
        url: canonical,
        inLanguage: HTML_LANG[locale],
        about: { '@type': 'Thing', name: label, image: media.displayUrl },
        mainEntity: {
          '@type': 'ItemList',
          itemListElement: [{ '@type': 'ListItem', position: 1, name: names[locale] ?? names.zh, url: workUrl }],
        },
      },
      { '@type': 'BreadcrumbList', itemListElement: [] },
    ],
  };
  return `<!doctype html><html lang="${HTML_LANG[locale]}"><head><meta charset="utf-8">
<title>${label} · 角色档案 | 蓝色大肥鱼</title><meta name="description" content="验收角色说明">
<link rel="canonical" href="${canonical}">
${alternates.map(([lang, href]) => `<link rel="alternate" hreflang="${lang}" href="${href}">`).join('\n')}
<meta property="og:url" content="${canonical}"><meta property="og:image" content="${media.displayUrl}">
<script type="application/ld+json">${JSON.stringify(jsonLd)}</script></head>
<body><h1>${label}</h1><p>${label} 的角色档案</p><a href="${workUrl}">${names[locale] ?? names.zh}</a></body></html>`;
}

function sitemapZh(base, data) {
  const urls = [
    `${base}/works/${data.slug}.html`,
    `${base}/characters/${data.characterId}`,
    `${base}/characters/${data.characterId}/${data.categoryId}`,
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((url) => `<url><loc>${url}</loc></url>`).join('\n')}
</urlset>`;
}

function sitemapFull(base, data) {
  const paths = [
    ...LOCALES.map((locale) => pathForLocale(locale, `/works/${data.slug}.html`)),
    ...LOCALES.map((locale) => pathForLocale(locale, `/characters/${data.characterId}`)),
    ...LOCALES.map((locale) => pathForLocale(locale, `/characters/${data.characterId}/${data.categoryId}`)),
  ];
  const images = LOCALES.map(
    (locale) =>
      `<image:image><image:loc>${data.media.displayUrl}</image:loc><image:title>${data.names[locale] ?? data.names.zh}</image:title></image:image>`,
  ).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${paths.map((path) => `<url><loc>${base}${path}</loc></url>`).join('\n')}
${images}
</urlset>`;
}

function openapiWork(data) {
  return {
    apiVersion: 1,
    work: {
      id: data.workId,
      slug: data.slug,
      name: data.names.zh,
      description: '验收样例说明',
      commentary: '',
      author: { name: data.author },
      attribution: { name: data.author, url: null, explicit: true },
      characterId: data.characterId,
      characterIds: [data.characterId],
      categoryIds: [data.categoryId],
      image: { ...data.media, sha256: data.sha256, width: 1, height: 1, bytes: originalBytes.length },
      i18n: { en: { name: data.names.en }, ja: { name: data.names.ja } },
      revision: 'a'.repeat(64),
    },
  };
}

function publicWork(data) {
  return {
    id: data.workId,
    slug: data.slug,
    name: data.names.zh,
    author: data.author,
    characterId: data.characterId,
    categoryId: data.categoryId,
    i18n: { en: { name: data.names.en }, ja: { name: data.names.ja } },
    image: { ...data.media, sha256: data.sha256 },
  };
}

async function startFixture(mutate = {}) {
  const state = { base: '', requests: [], mutate, data: null };
  const mediaServer = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    state.requests.push(`media:${req.method}:${path}`);
    const defaults = path.startsWith('/originals/')
      ? { status: 200, body: originalBytes, contentType: 'image/png' }
      : { status: 200, body: path.startsWith('/thumbs/') ? thumbBytes : displayBytes, contentType: 'image/webp' };
    const result = mutate.media?.(path, defaults) ?? defaults;
    send(
      res,
      result.status ?? 200,
      result.body ?? defaults.body,
      result.contentType ?? defaults.contentType,
      req.method,
    );
  });
  await listen(mediaServer);
  const mediaBase = `http://127.0.0.1:${mediaServer.address().port}`;
  const data = createData(mediaBase);
  state.data = data;

  const siteServer = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const path = decodeURIComponent(url.pathname);
    state.requests.push(`${req.method}:${path}${url.search}`);
    if (path === '/api/v1/works') {
      sendJson(res, { items: [publicWork(data)], total: 1, page: 1, pageSize: 1, nextPage: null }, req.method);
      return;
    }
    if (path === `/api/v1/characters/${data.characterId}`) {
      sendJson(
        res,
        {
          character: {
            id: data.characterId,
            name: data.characterNames.zh,
            workCount: 1,
            i18n: { en: { name: data.characterNames.en }, ja: { name: data.characterNames.ja } },
          },
        },
        req.method,
      );
      return;
    }
    if (path === `/open-api/v1/works/${data.workId}.json`) {
      const payload = openapiWork(data);
      const result = state.mutate.openapiWork?.(payload) ?? payload;
      sendJson(res, result, req.method);
      return;
    }
    if (path === '/open-api/v1/characters.json') {
      sendJson(
        res,
        { total: 1, items: [{ id: data.characterId, name: data.characterNames.zh, count: 1 }] },
        req.method,
      );
      return;
    }
    if (path === '/sitemap-zh.xml') {
      const xml = sitemapZh(state.base, data);
      send(
        res,
        200,
        state.mutate.sitemapZh?.(xml, data, state.base) ?? xml,
        'application/xml; charset=utf-8',
        req.method,
      );
      return;
    }
    if (path === '/sitemap.xml') {
      const xml = sitemapFull(state.base, data);
      send(
        res,
        200,
        state.mutate.sitemapFull?.(xml, data, state.base) ?? xml,
        'application/xml; charset=utf-8',
        req.method,
      );
      return;
    }
    const defaultPage = path.includes('/characters/')
      ? characterPageHtml(
          state.base,
          data.media,
          LOCALES.find((locale) => pathForLocale(locale, `/characters/${data.characterId}`) === path) ?? 'zh',
        )
      : path.includes('/works/')
        ? workPageHtml(
            state.base,
            data.media,
            LOCALES.find((locale) => pathForLocale(locale, `/works/${data.slug}.html`) === path) ?? 'zh',
          )
        : null;
    if (defaultPage) {
      const result = state.mutate.page?.(path, defaultPage, { base: state.base, data });
      const body = typeof result === 'string' ? result : (result?.body ?? defaultPage);
      const status = typeof result === 'object' ? (result.status ?? 200) : 200;
      send(res, status, body, 'text/html; charset=utf-8', req.method);
      return;
    }
    send(res, 404, 'not found', 'text/plain; charset=utf-8', req.method);
  });
  await listen(siteServer);
  state.base = `http://127.0.0.1:${siteServer.address().port}`;
  return {
    base: state.base,
    mediaBase,
    workId,
    slug,
    author,
    names,
    characterId,
    characterNames,
    sha256,
    state,
    close: async () => {
      await closeServer(siteServer);
      await closeServer(mediaServer);
    },
  };
}

function baseOptions(fixture, extra = {}) {
  return {
    base: fixture.base,
    mediaBase: fixture.mediaBase,
    workId: fixture.workId,
    slug: fixture.slug,
    characterId: fixture.characterId,
    author: fixture.author,
    sha256: fixture.sha256,
    expectations: {
      work: { names: fixture.names },
      character: { names: fixture.characterNames },
    },
    ...extra,
  };
}

function failedChecks(report) {
  return report.checks.filter((check) => !check.ok);
}

function runCli(args) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, args, { cwd: REPO_ROOT, timeout: 30_000, windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', reject);
    child.on('close', (status) => resolvePromise({ status, stdout, stderr }));
  });
}

test('正例：四语页面、OpenAPI、站点地图和媒体全部通过并记录缓存与耗时', async (t) => {
  const fixture = await startFixture();
  t.after(fixture.close);
  const report = await verifyProduction(baseOptions(fixture));

  assert.equal(report.ok, true, formatReport(report));
  assert.equal(report.summary.checks, 16);
  assert.equal(report.summary.failed, 0);
  assert.ok(report.summary.requests <= 24);
  assert.equal(exitCodeFor(report), 0);
  for (const check of report.checks) {
    assert.equal(check.ok, true, `${check.label}: ${JSON.stringify(check.assertions)}`);
    assert.equal(check.response.cacheStatus, 'HIT');
    assert.equal(check.response.ageSeconds, 37);
    assert.equal(check.response.colo, 'HKG');
    assert.ok(check.response.durationMs >= 0);
  }
  assert.equal(report.requests.length, report.summary.requests);
  assert.ok(report.requests.every((entry) => entry.status === 200 && entry.durationMs !== null));
  assert.match(formatReport(report), /结论：通过/);
});

test('默认发现：读取最新公开作品和主角色，四语标题使用独立名称', async (t) => {
  const fixture = await startFixture();
  t.after(fixture.close);
  const report = await verifyProduction({ base: fixture.base, mediaBase: fixture.mediaBase });

  assert.equal(report.ok, true, formatReport(report));
  assert.equal(report.expectation.sources.workId, 'api:latest');
  assert.equal(report.expectation.work.slug, slug);
  assert.equal(report.expectation.character.id, characterId);
  assert.equal(report.requests[0].path, '/api/v1/works');
});

test('SEO 标题被截断时仍按前缀通过，JSON-LD 保留全名', async (t) => {
  const fixture = await startFixture({
    page: (path, html) =>
      path === '/en/works/verify-sample.html'
        ? html.replace(/<title>[^<]+<\/title>/, '<title>Verification Sam… · 验收 | 蓝色大肥鱼</title>')
        : html,
  });
  t.after(fixture.close);
  const report = await verifyProduction(baseOptions(fixture));

  assert.equal(report.ok, true, formatReport(report));
});

test('反例：完整站点地图返回 200 旧缓存但缺少新作品条目', async (t) => {
  const fixture = await startFixture({
    sitemapFull: (xml, data) => xml.replaceAll(`/works/${data.slug}.html`, '/works/stale-sample.html'),
  });
  t.after(fixture.close);
  const report = await verifyProduction(baseOptions(fixture));

  assert.equal(report.ok, false);
  assert.equal(exitCodeFor(report), 1);
  const sitemap = failedChecks(report).find((check) => check.id === 'sitemap:full');
  assert.ok(sitemap, '应报告完整站点地图失败');
  assert.equal(sitemap.response.status, 200);
  assert.equal(sitemap.response.cacheStatus, 'HIT');
  const assertion = sitemap.assertions.find((item) => item.name === 'work-urls' && !item.ok);
  assert.ok(assertion);
  assert.match(assertion.detail, /旧版本/);
});

test('反例：中文站点地图缺少新角色条目', async (t) => {
  const fixture = await startFixture({
    sitemapZh: (xml, data) => xml.replaceAll(`/characters/${data.characterId}<`, '/characters/stale-role<'),
  });
  t.after(fixture.close);
  const report = await verifyProduction(baseOptions(fixture));

  assert.equal(report.ok, false);
  const sitemap = failedChecks(report).find((check) => check.id === 'sitemap:zh');
  assert.ok(sitemap);
  assert.ok(sitemap.assertions.some((item) => item.name === 'character-urls' && !item.ok));
});

test('反例：详情页 HTTP 200 但仍显示旧标题和旧作者', async (t) => {
  const fixture = await startFixture({
    page: (path, html) =>
      path === '/works/verify-sample.html'
        ? html.replaceAll('验收样例', '旧版样例').replaceAll('样例作者', '旧作者')
        : html,
  });
  t.after(fixture.close);
  const report = await verifyProduction(baseOptions(fixture));

  assert.equal(report.ok, false);
  const page = failedChecks(report).find((check) => check.id === 'work:page:zh');
  assert.ok(page);
  assert.ok(page.assertions.some((item) => item.name === 'title' && !item.ok));
  assert.ok(page.assertions.some((item) => item.name === 'body-author' && !item.ok));
});

test('反例：原图字节与期望摘要不符，缩略图 404', async (t) => {
  const fixture = await startFixture({
    media: (path, defaults) => {
      if (path.startsWith('/originals/')) return { ...defaults, body: Buffer.from('corrupted-original') };
      if (path.startsWith('/thumbs/')) return { ...defaults, status: 404 };
      return defaults;
    },
  });
  t.after(fixture.close);
  const report = await verifyProduction(baseOptions(fixture));

  assert.equal(report.ok, false);
  const original = failedChecks(report).find((check) => check.id === 'media:original');
  assert.ok(original);
  assert.ok(original.assertions.some((item) => item.name === 'sha256' && !item.ok));
  const thumbnail = failedChecks(report).find((check) => check.id === 'media:thumbnail');
  assert.ok(thumbnail);
});

test('反例：OpenAPI 单件作者与独立期望不一致', async (t) => {
  const fixture = await startFixture({
    openapiWork: (payload) => ({ ...payload, work: { ...payload.work, author: { name: '旧作者' } } }),
  });
  t.after(fixture.close);
  const report = await verifyProduction(baseOptions(fixture));

  assert.equal(report.ok, false);
  const openapi = failedChecks(report).find((check) => check.id === 'openapi:work');
  assert.ok(openapi);
  assert.ok(openapi.assertions.some((item) => item.name === 'author' && !item.ok));
});

test('请求上限会阻止继续抓取并给出非零结论', async (t) => {
  const fixture = await startFixture();
  t.after(fixture.close);
  const report = await verifyProduction(baseOptions(fixture, { maxRequests: 3 }));

  assert.equal(report.ok, false);
  assert.ok(report.requests.length <= 3);
  assert.equal(report.summary.requests, report.requests.length);
  assert.ok(failedChecks(report).some((check) => check.assertions.some((item) => /请求上限/.test(item.detail ?? ''))));
});

test('只允许生产域或回环地址，拒绝凭证和任意远端', () => {
  assert.equal(validateOrigin('http://127.0.0.1:4321', 'site'), 'http://127.0.0.1:4321');
  assert.equal(validateOrigin('http://localhost:4321', 'media'), 'http://localhost:4321');
  assert.equal(validateOrigin('https://xn--pssy23gqgbz2d718b.com', 'site'), 'https://xn--pssy23gqgbz2d718b.com');
  assert.equal(
    validateOrigin('https://img.xn--pssy23gqgbz2d718b.com', 'media'),
    'https://img.xn--pssy23gqgbz2d718b.com',
  );
  assert.throws(() => validateOrigin('https://example.com', 'site'), /只允许/);
  assert.throws(() => validateOrigin('https://user:secret@xn--pssy23gqgbz2d718b.com', 'site'), /凭证/);
  assert.throws(() => validateOrigin('https://xn--pssy23gqgbz2d718b.com/path', 'site'), /根地址/);
});

test('参数解析拒绝未知参数、越界超时和非法标识', () => {
  const options = parseArguments(['--work-id', workId, '--timeout', '5000', '--max-requests=12', '--json']);
  assert.equal(options.workId, workId);
  assert.equal(options.timeoutMs, 5000);
  assert.equal(options.maxRequests, 12);
  assert.equal(options.json, true);
  assert.throws(() => parseArguments(['--timeout', '0']), /1000 到 30000/);
  assert.throws(() => parseArguments(['--max-requests', '61']), /1 到 60/);
  assert.throws(() => parseArguments(['--unknown']), /未知参数/);
  assert.throws(() => parseArguments(['--work-id', '../secret']), /作品 ID/);
  assert.throws(() => parseArguments(['--base', 'https://example.com']), /只允许/);
});

test('CLI 以 JSON 输出并通过，失败场景返回退出码 1', async (t) => {
  const fixture = await startFixture();
  t.after(fixture.close);
  const args = [
    'scripts/verify/production.mjs',
    '--base',
    fixture.base,
    '--media-base',
    fixture.mediaBase,
    '--work-id',
    fixture.workId,
    '--slug',
    fixture.slug,
    '--author',
    fixture.author,
    '--sha256',
    fixture.sha256,
    '--character',
    fixture.characterId,
    '--json',
  ];
  const success = await runCli(args);
  assert.equal(success.status, 0, `${success.stdout}\n${success.stderr}`);
  const report = JSON.parse(success.stdout);
  assert.equal(report.ok, true);

  const stale = await startFixture({
    sitemapFull: (xml, data) => xml.replaceAll(`/works/${data.slug}.html`, '/works/stale-sample.html'),
  });
  t.after(stale.close);
  const failure = await runCli([
    'scripts/verify/production.mjs',
    '--base',
    stale.base,
    '--media-base',
    stale.mediaBase,
    '--work-id',
    stale.workId,
    '--slug',
    stale.slug,
    '--author',
    stale.author,
    '--sha256',
    stale.sha256,
    '--character',
    stale.characterId,
    '--json',
  ]);
  assert.equal(failure.status, 1, `${failure.stdout}\n${failure.stderr}`);
  assert.equal(JSON.parse(failure.stdout).ok, false);
});
