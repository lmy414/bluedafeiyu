#!/usr/bin/env node
/**
 * 蓝色大肥鱼公网只读验收。
 *
 * 只读取生产主域和公开媒体域，不写入、不登录、不跟随站外重定向。
 * 期望标识优先取命令行或 --expect 文件，其次取 OpenAPI 单件；页面和站点地图
 * 再与期望交叉核对，因此 HTTP 200 的旧缓存会因内容或条目不符而失败。
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve as resolvePath } from 'node:path';
import { pathToFileURL } from 'node:url';

const PRODUCTION_ORIGIN = 'https://xn--pssy23gqgbz2d718b.com';
const PRODUCTION_MEDIA_ORIGIN = 'https://img.xn--pssy23gqgbz2d718b.com';
const LOCALES = ['zh', 'zh-hant', 'en', 'ja'];
const HTML_LANG = { zh: 'zh-CN', 'zh-hant': 'zh-Hant', en: 'en', ja: 'ja' };
const DEFAULTS = { timeoutMs: 10_000, maxRequests: 24 };
const LIMITS = { html: 4 * 1024 * 1024, xml: 32 * 1024 * 1024, json: 8 * 1024 * 1024, image: 64 * 1024 * 1024 };
const USER_AGENT = 'dafeiyu-production-verify/1.0 (read-only; +https://github.com/lmy414/bluedafeiyu)';

class UsageError extends Error {}

function fail(message, request) {
  const error = new Error(message);
  if (request) error.request = request;
  return error;
}

function integerInRange(value, minimum, maximum, label) {
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isSafeInteger(number) || number < minimum || number > maximum) {
    throw new UsageError(`${label}须为 ${minimum} 到 ${maximum} 的整数`);
  }
  return number;
}

function isLoopback(hostname) {
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]' || hostname === '::1';
}

/** 只允许生产站点 / 生产媒体域，或测试用的回环地址。 */
export function validateOrigin(value, kind) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new UsageError(`地址无效：${value}`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new UsageError(`只允许 HTTP(S) 地址：${value}`);
  if (url.username || url.password) throw new UsageError('地址中不允许携带凭证');
  if (url.search || url.hash) throw new UsageError('地址中不允许查询串或片段');
  if (url.pathname !== '/' && url.pathname !== '') throw new UsageError('地址只能是源站根地址');
  const loopback = isLoopback(url.hostname);
  if (loopback) {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new UsageError('回环地址协议无效');
    return url.origin;
  }
  const expected = kind === 'media' ? PRODUCTION_MEDIA_ORIGIN : PRODUCTION_ORIGIN;
  if (url.origin !== expected) {
    throw new UsageError(
      kind === 'media'
        ? `媒体地址只允许 ${PRODUCTION_MEDIA_ORIGIN} 或回环地址`
        : `站点地址只允许 ${PRODUCTION_ORIGIN} 或回环地址`,
    );
  }
  return url.origin;
}

/** 作品、角色、slug 只接受无路径含义的安全片段。 */
export function validateIdentifier(value, label) {
  const text = String(value ?? '').trim();
  if (!text || text.length > 120 || !/^[A-Za-z0-9][A-Za-z0-9._~-]*$/.test(text) || text.includes('..')) {
    throw new UsageError(`${label}无效：${value ?? ''}`);
  }
  return text;
}

function normalizeSha(value) {
  const text = String(value ?? '')
    .trim()
    .toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(text)) throw new UsageError('原图摘要须为 64 位十六进制 SHA-256');
  return text;
}

function normalizeMediaUrl(value, base, label) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new UsageError(`${label}地址无效`);
  }
  if (url.origin !== base) throw new UsageError(`${label}未指向允许的媒体域`);
  if (url.username || url.password || url.search || url.hash) throw new UsageError(`${label}地址包含不允许的部分`);
  return url.href;
}

function normalizeNames(value, label) {
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new UsageError(`${label}须为对象`);
  const names = {};
  for (const locale of LOCALES) {
    const name = value[locale];
    if (name === undefined) continue;
    if (typeof name !== 'string' || !name.trim() || name.length > 200) throw new UsageError(`${label}.${locale} 无效`);
    names[locale] = name.trim();
  }
  return names;
}

/** 命令行参数解析，未知参数直接拒绝，避免误连其他环境。 */
export function parseArguments(argv) {
  const options = { timeoutMs: DEFAULTS.timeoutMs, maxRequests: DEFAULTS.maxRequests, json: false, help: false };
  const fields = new Map([
    ['--base', 'base'],
    ['--media-base', 'mediaBase'],
    ['--work-id', 'workId'],
    ['--slug', 'slug'],
    ['--character', 'characterId'],
    ['--author', 'author'],
    ['--sha256', 'sha256'],
    ['--expect', 'expectPath'],
    ['--timeout', 'timeoutMs'],
    ['--max-requests', 'maxRequests'],
  ]);
  for (let index = 0; index < argv.length; index++) {
    const raw = argv[index];
    if (raw === '--help' || raw === '-h') {
      options.help = true;
      continue;
    }
    if (raw === '--json') {
      options.json = true;
      continue;
    }
    let key = raw;
    let value;
    const equals = raw.startsWith('--') ? raw.indexOf('=') : -1;
    if (equals > 0) {
      key = raw.slice(0, equals);
      value = raw.slice(equals + 1);
    }
    const field = fields.get(key);
    if (!field) throw new UsageError(`未知参数：${raw}`);
    if (value === undefined) {
      value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) throw new UsageError(`${key} 缺少值`);
      index++;
    }
    options[field] = value;
  }
  if (!options.help) Object.assign(options, normalizeOptions(options));
  return options;
}

function normalizeOptions(input = {}) {
  const base = validateOrigin(input.base ?? PRODUCTION_ORIGIN, 'site');
  const mediaBase = validateOrigin(input.mediaBase ?? PRODUCTION_MEDIA_ORIGIN, 'media');
  const workId = input.workId === undefined ? undefined : validateIdentifier(input.workId, '作品 ID');
  const slug = input.slug === undefined ? undefined : validateIdentifier(input.slug, 'slug');
  const characterId = input.characterId === undefined ? undefined : validateIdentifier(input.characterId, '角色 ID');
  const author = input.author === undefined ? undefined : String(input.author).trim();
  if (author !== undefined && (!author || author.length > 200)) throw new UsageError('作者名无效');
  const sha256 = input.sha256 === undefined ? undefined : normalizeSha(input.sha256);
  const expectations = input.expectations ?? {};
  if (!expectations || typeof expectations !== 'object' || Array.isArray(expectations))
    throw new UsageError('期望文件内容须为对象');
  return {
    base,
    mediaBase,
    workId,
    slug,
    characterId,
    author,
    sha256,
    expectations,
    timeoutMs: integerInRange(input.timeoutMs ?? DEFAULTS.timeoutMs, 1_000, 30_000, '超时'),
    maxRequests: integerInRange(input.maxRequests ?? DEFAULTS.maxRequests, 1, 60, '请求上限'),
  };
}

/** 独立期望文件，只读且限制大小。 */
export async function loadExpectations(path) {
  const filename = resolvePath(String(path));
  const raw = await readFile(filename, 'utf8');
  if (raw.length > 64 * 1024) throw new UsageError('期望文件超过 64 KiB');
  let value;
  try {
    value = JSON.parse(raw);
  } catch (error) {
    throw new UsageError(`期望文件不是有效 JSON：${error.message}`);
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new UsageError('期望文件内容须为对象');
  return value;
}

function cacheHeaders(response) {
  const age = response.headers.get('age')?.trim() ?? null;
  const ray = response.headers.get('cf-ray');
  return {
    cacheStatus: response.headers.get('cf-cache-status'),
    ageSeconds: age !== null && /^\d+$/.test(age) ? Number(age) : null,
    colo: (ray && /-([A-Z]{3})$/.exec(ray)?.[1]) || null,
    server: response.headers.get('server'),
    lastModified: response.headers.get('last-modified'),
  };
}

function createClient({ base, mediaBase, timeoutMs, maxRequests }) {
  const requests = [];
  const allowed = new Set([base, mediaBase]);

  async function send(check, target, method = 'GET') {
    const url = target instanceof URL ? target : new URL(target);
    if (!allowed.has(url.origin)) throw fail(`拒绝访问未授权来源 ${url.origin}`);
    if (requests.length >= maxRequests) throw fail(`请求上限 ${maxRequests} 已到，停止抓取`);
    const entry = {
      check,
      method,
      path: url.pathname,
      status: null,
      cacheStatus: null,
      ageSeconds: null,
      colo: null,
      server: null,
      durationMs: null,
    };
    requests.push(entry);
    const started = performance.now();
    try {
      const response = await fetch(url, {
        method,
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
        headers: { accept: '*/*', 'user-agent': USER_AGENT },
      });
      entry.status = response.status;
      Object.assign(entry, cacheHeaders(response));
      return { response, entry, started };
    } catch (error) {
      entry.durationMs = Math.round(performance.now() - started);
      entry.error = error?.name === 'TimeoutError' ? '请求超时' : (error?.message ?? String(error));
      throw fail(entry.error, entry);
    }
  }

  async function readBody(response, entry, started, limit) {
    try {
      const reader = response.body.getReader();
      const chunks = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > limit) throw fail(`响应超过 ${limit} 字节上限`, entry);
        chunks.push(value);
      }
      entry.durationMs = Math.round(performance.now() - started);
      return Buffer.concat(chunks);
    } catch (error) {
      if (!entry.durationMs) entry.durationMs = Math.round(performance.now() - started);
      throw error.request ? error : fail(error.message, entry);
    }
  }

  async function text(check, target, { limit = LIMITS.html, contentType } = {}) {
    const { response, entry, started } = await send(check, target);
    if (!response.ok) throw fail(`HTTP ${response.status}`, entry);
    if (contentType) {
      const actual = response.headers.get('content-type') ?? '';
      if (!contentType.test(actual)) throw fail(`Content-Type ${actual || '缺失'}`, entry);
    }
    const bytes = await readBody(response, entry, started, limit);
    return { text: new TextDecoder().decode(bytes), entry, response };
  }

  async function json(check, target) {
    const result = await text(check, target, { limit: LIMITS.json, contentType: /\bjson\b/i });
    let value;
    try {
      value = JSON.parse(result.text);
    } catch (error) {
      throw fail(`JSON 解析失败：${error.message}`, result.entry);
    }
    return { value, entry: result.entry, response: result.response };
  }

  async function head(check, target) {
    const { response, entry, started } = await send(check, target, 'HEAD');
    entry.durationMs = Math.round(performance.now() - started);
    return { response, entry };
  }

  async function hash(check, target, limit = LIMITS.image) {
    const { response, entry, started } = await send(check, target);
    if (!response.ok) throw fail(`HTTP ${response.status}`, entry);
    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.toLowerCase().startsWith('image/'))
      throw fail(`返回了非图片内容：${contentType || '缺少 Content-Type'}`, entry);
    const digest = createHash('sha256');
    const reader = response.body.getReader();
    let bytes = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > limit) throw fail(`图片超过 ${limit} 字节上限`, entry);
        digest.update(value);
      }
    } catch (error) {
      if (!entry.durationMs) entry.durationMs = Math.round(performance.now() - started);
      throw error.request ? error : fail(error.message, entry);
    }
    entry.durationMs = Math.round(performance.now() - started);
    return { sha256: digest.digest('hex'), bytes, contentType, entry };
  }

  return { base, mediaBase, requests, text, json, head, hash };
}

function requestSummary(entry) {
  if (!entry) return null;
  return {
    status: entry.status,
    cacheStatus: entry.cacheStatus,
    ageSeconds: entry.ageSeconds,
    colo: entry.colo,
    server: entry.server,
    durationMs: entry.durationMs,
  };
}

function assertion(name, ok, extra = {}) {
  return { name, ok, ...extra };
}

function equal(name, actual, expected, extra = {}) {
  return assertion(name, actual === expected, { expected, actual, ...extra });
}

function includes(name, actual, expected, extra = {}) {
  return assertion(name, typeof actual === 'string' && actual.includes(expected), {
    expected,
    actual: truncate(actual, 240),
    ...extra,
  });
}

function truthy(name, actual, detail) {
  return assertion(name, Boolean(actual), { detail });
}

function truncate(value, length = 160) {
  if (typeof value !== 'string') return value;
  return value.length > length ? `${value.slice(0, length)}…` : value;
}

function makeCheck(id, label, assertions, entry, extra = {}) {
  const list = assertions.filter(Boolean);
  return {
    id,
    label,
    ok: list.length > 0 && list.every((item) => item.ok),
    assertions: list,
    response: requestSummary(entry),
    ...extra,
  };
}

function failedCheck(id, label, message, entry, extra = {}) {
  return makeCheck(id, label, [assertion('request', false, { detail: message })], entry, extra);
}

function pathForLocale(locale, path) {
  return locale === 'zh' ? path : `/${locale}${path}`;
}

function absolute(base, path) {
  return new URL(path, base).href;
}

function decodeEntities(value) {
  return value.replace(/&(?:amp|lt|gt|quot|apos|#(\d+)|#x([0-9a-f]+));/gi, (match, decimal, hex) => {
    if (decimal) return String.fromCodePoint(Number(decimal));
    if (hex) return String.fromCodePoint(Number.parseInt(hex, 16));
    return { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" }[match.toLowerCase()] ?? match;
  });
}

function decodeXml(value) {
  return decodeEntities(value);
}

function normalizeSpace(value) {
  return value.replace(/\s+/g, ' ').trim();
}

function parseAttributes(source) {
  const attributes = {};
  for (const match of source.matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g)) {
    attributes[match[1].toLowerCase()] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return attributes;
}

function hasRel(link, rel) {
  return String(link.rel ?? '')
    .toLowerCase()
    .split(/\s+/)
    .includes(rel);
}

function parseHead(html) {
  const htmlTag = html.match(/<html\b[^>]*>/i)?.[0] ?? '';
  const titleMatch = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const links = [...html.matchAll(/<link\b([^>]*?)\/?>/gi)].map((match) => parseAttributes(match[1]));
  const metas = [...html.matchAll(/<meta\b([^>]*?)\/?>/gi)].map((match) => parseAttributes(match[1]));
  const alternates = {};
  let alternateCount = 0;
  for (const link of links) {
    if (!hasRel(link, 'alternate') || !link.hreflang) continue;
    alternateCount++;
    alternates[link.hreflang] = link.href ?? '';
  }
  const meta = (key, attribute = 'property') => metas.find((item) => item[attribute] === key)?.content ?? null;
  return {
    lang: parseAttributes(htmlTag).lang ?? null,
    title: titleMatch ? normalizeSpace(decodeEntities(titleMatch[1].replace(/<[^>]+>/g, ' '))) : null,
    description: meta('description', 'name'),
    canonical: links.find((link) => hasRel(link, 'canonical'))?.href ?? null,
    alternates,
    alternateCount,
    ogUrl: meta('og:url'),
    ogImage: meta('og:image'),
    robots: meta('robots', 'name'),
    jsonLd: parseJsonLd(html),
  };
}

function parseJsonLd(html) {
  const nodes = [];
  const errors = [];
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const attributes = parseAttributes(match[1]);
    if (String(attributes.type ?? '').toLowerCase() !== 'application/ld+json') continue;
    try {
      const data = JSON.parse(match[2]);
      const list = Array.isArray(data) ? data : Array.isArray(data?.['@graph']) ? data['@graph'] : [data];
      for (const node of list) if (node && typeof node === 'object') nodes.push(node);
    } catch (error) {
      errors.push(error.message);
    }
  }
  return { nodes, errors };
}

function hasType(node, type) {
  const value = node?.['@type'];
  return Array.isArray(value) ? value.includes(type) : value === type;
}

function textContent(html) {
  return normalizeSpace(
    decodeEntities(
      html
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' '),
    ),
  );
}

function expectedAlternates(base, path) {
  return {
    'zh-CN': absolute(base, pathForLocale('zh', path)),
    'zh-Hant': absolute(base, pathForLocale('zh-hant', path)),
    en: absolute(base, pathForLocale('en', path)),
    ja: absolute(base, pathForLocale('ja', path)),
    'x-default': absolute(base, pathForLocale('zh', path)),
  };
}

function compareAlternates(actual, expected) {
  const missing = Object.entries(expected)
    .filter(([key, value]) => actual[key] !== value)
    .map(([key]) => key);
  return {
    name: 'hreflang',
    ok: missing.length === 0,
    expected,
    actual,
    detail: missing.length ? `语言链接不符：${missing.join(', ')}` : undefined,
  };
}

function nameFor(names, locale) {
  return names?.[locale] || null;
}

function titleMatches(actual, expected) {
  if (typeof actual !== 'string' || !actual) return false;
  if (actual.includes(expected)) return true;
  // 标题会按字符数截断，截断处带省略号；允许省略号前的前缀匹配。
  for (const marker of ['…', '...']) {
    const index = actual.indexOf(marker);
    if (index <= 0) continue;
    const prefix = actual.slice(0, index).trim();
    if (prefix && expected.startsWith(prefix)) return true;
  }
  return false;
}

function titleAssertion(parsed, names, locale) {
  const expected = nameFor(names, locale);
  if (expected) {
    return assertion('title', titleMatches(parsed.title, expected), {
      expected,
      actual: truncate(parsed.title, 160),
      detail: `${locale} 标题应含期望名称`,
    });
  }
  return truthy('title', parsed.title, `${locale} 标题为空`);
}

function jsonLdNameAssertion(node, names, locale, label) {
  const expected = nameFor(names, locale);
  if (expected) return includes(label, node?.name, expected);
  return truthy(label, typeof node?.name === 'string' && node.name.trim(), '结构化数据名称缺失');
}

function staleHint(entry) {
  if (!entry) return '';
  const status = entry.cacheStatus;
  if (
    status &&
    ['HIT', 'EXPIRED', 'REVALIDATED', 'STALE', 'UPDATING'].includes(status) &&
    (entry.ageSeconds ?? 0) > 0
  ) {
    return `；边缘缓存 ${status}，age=${entry.ageSeconds}s，可能是旧版本`;
  }
  return '';
}

function mediaUrlProblem(url, kind, sha) {
  if (!url) return `${kind} 地址缺失`;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return `${kind} 地址无效`;
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return `${kind} 地址包含不允许的部分`;
  const prefix = { original: '/originals/', thumbnail: '/thumbs/', display: '/display/' }[kind];
  if (!parsed.pathname.startsWith(prefix)) return `${kind} 地址不在 ${prefix} 前缀下`;
  if (sha && !parsed.pathname.toLowerCase().includes(sha)) return `${kind} 地址未包含期望摘要`;
  return null;
}

function digestInUrl(url) {
  if (!url) return null;
  const match = /([a-f0-9]{64})(?:\.[a-z0-9]+)?$/i.exec(new URL(url).pathname);
  return match ? match[1].toLowerCase() : null;
}

function expectationSummary(expectation) {
  return {
    sources: expectation.sources,
    work: expectation.work
      ? {
          id: expectation.work.id,
          slug: expectation.work.slug,
          author: expectation.work.author,
          sha256: expectation.work.sha256,
          names: expectation.work.names,
          media: expectation.work.media,
        }
      : null,
    character: expectation.character ? { id: expectation.character.id, names: expectation.character.names } : null,
  };
}

async function resolveExpectation(client, options) {
  const workExpect = options.expectations.work ?? {};
  const characterExpect = options.expectations.character ?? {};
  if (!workExpect || typeof workExpect !== 'object' || Array.isArray(workExpect))
    throw new UsageError('expectations.work 须为对象');
  if (!characterExpect || typeof characterExpect !== 'object' || Array.isArray(characterExpect))
    throw new UsageError('expectations.character 须为对象');
  const sources = {};
  let workId =
    options.workId ?? (workExpect.id === undefined ? null : validateIdentifier(workExpect.id, '期望作品 ID'));
  if (options.workId) sources.workId = 'cli';
  else if (workId) sources.workId = 'expect';
  const characterOnly = !workId && (options.characterId || characterExpect.id);
  let latest = null;

  if (!workId && !characterOnly) {
    const result = await client.json(
      'discover:work',
      absolute(options.base, '/api/v1/works?lang=zh&page=1&pageSize=1'),
    );
    latest = result.value?.items?.[0];
    if (!latest?.id) throw fail('公开作品列表为空，无法选择默认作品');
    workId = validateIdentifier(latest.id, '默认作品 ID');
    sources.workId = 'api:latest';
  }

  let openWork = null;
  let openPayload = null;
  let openEntry = null;
  let openError = null;
  if (workId) {
    try {
      const result = await client.json(
        'openapi:work',
        absolute(options.base, `/open-api/v1/works/${encodeURIComponent(workId)}.json`),
      );
      openPayload = result.value;
      openWork = result.value?.work;
      openEntry = result.entry;
      if (!openWork || typeof openWork !== 'object' || openWork.id !== workId)
        throw fail('OpenAPI 单件缺少匹配的 work', result.entry);
    } catch (error) {
      openError = error;
      openEntry = error.request ?? null;
    }
  }

  let slug =
    options.slug ??
    (workExpect.slug === undefined ? null : validateIdentifier(workExpect.slug, '期望 slug')) ??
    openWork?.slug ??
    latest?.slug ??
    null;
  if (options.slug) sources.slug = 'cli';
  else if (workExpect.slug !== undefined) sources.slug = 'expect';
  else if (openWork?.slug) sources.slug = 'openapi';
  else if (latest?.slug) sources.slug = 'api:latest';
  if (workId && !slug) throw fail('无法确定作品 slug，请提供 --slug 或 --expect');
  if (slug) slug = validateIdentifier(slug, 'slug');

  let author =
    options.author ??
    (workExpect.author === undefined ? null : String(workExpect.author).trim()) ??
    openWork?.author?.name ??
    openWork?.author ??
    latest?.author ??
    null;
  if (options.author) sources.author = 'cli';
  else if (workExpect.author !== undefined) sources.author = 'expect';
  else if (openWork) sources.author = 'openapi';
  if (author !== null && (typeof author !== 'string' || !author.trim())) author = null;

  let sha256 =
    options.sha256 ??
    (workExpect.sha256 === undefined ? null : normalizeSha(workExpect.sha256)) ??
    openWork?.image?.sha256 ??
    null;
  if (options.sha256) sources.sha256 = 'cli';
  else if (workExpect.sha256 !== undefined) sources.sha256 = 'expect';
  else if (openWork?.image?.sha256) sources.sha256 = 'openapi';
  if (sha256) sha256 = normalizeSha(sha256);

  const names = normalizeNames(workExpect.names, 'expectations.work.names');
  for (const locale of ['zh', 'en', 'ja']) {
    if (!names[locale]) {
      const value =
        locale === 'zh'
          ? (openWork?.name ?? latest?.name)
          : (openWork?.i18n?.[locale]?.name ?? latest?.i18n?.[locale]?.name);
      if (typeof value === 'string' && value.trim()) names[locale] = value.trim();
    }
  }
  sources.names = workId
    ? Object.keys(workExpect.names ?? {}).length
      ? 'expect'
      : openWork
        ? 'openapi'
        : latest
          ? 'api:latest'
          : null
    : undefined;

  const mediaExpect = workExpect.media ?? {};
  const media = {
    originalUrl: mediaExpect.originalUrl ?? openWork?.image?.originalUrl ?? latest?.image?.originalUrl ?? null,
    thumbnailUrl: mediaExpect.thumbnailUrl ?? openWork?.image?.thumbnailUrl ?? latest?.image?.thumbnailUrl ?? null,
    displayUrl: mediaExpect.displayUrl ?? openWork?.image?.displayUrl ?? latest?.image?.displayUrl ?? null,
  };
  for (const [key, label] of [
    ['originalUrl', '原图'],
    ['thumbnailUrl', '缩略图'],
    ['displayUrl', '展示图'],
  ]) {
    if (media[key]) media[key] = normalizeMediaUrl(media[key], options.mediaBase, label);
  }
  sources.media = workId
    ? Object.keys(mediaExpect).length
      ? 'expect'
      : openWork
        ? 'openapi'
        : latest
          ? 'api:latest'
          : null
    : undefined;

  const work = workId ? { id: workId, slug, author, sha256, names, media } : null;

  let characterId =
    options.characterId ??
    (characterExpect.id === undefined ? null : validateIdentifier(characterExpect.id, '期望角色 ID')) ??
    openWork?.characterId ??
    openWork?.characterIds?.[0] ??
    null;
  if (characterId) characterId = validateIdentifier(characterId, '角色 ID');
  const characterNames = normalizeNames(characterExpect.names, 'expectations.character.names');
  let characterApi = null;
  let characterApiEntry = null;
  let characterApiError = null;
  if (characterId) {
    try {
      const result = await client.json(
        'api:character',
        absolute(options.base, `/api/v1/characters/${encodeURIComponent(characterId)}?lang=zh`),
      );
      characterApi = result.value?.character ?? null;
      characterApiEntry = result.entry;
      if (!characterApi || characterApi.id !== characterId) throw fail('角色接口缺少匹配的 character', result.entry);
    } catch (error) {
      characterApiError = error;
      characterApiEntry = error.request ?? null;
    }
  }
  for (const locale of ['zh', 'en', 'ja']) {
    if (characterNames[locale]) continue;
    const value = locale === 'zh' ? characterApi?.name : characterApi?.i18n?.[locale]?.name;
    if (typeof value === 'string' && value.trim()) characterNames[locale] = value.trim();
  }
  if (characterId)
    sources.characterId = options.characterId ? 'cli' : characterExpect.id ? 'expect' : openWork ? 'openapi' : null;
  if (characterId)
    sources.characterNames = Object.keys(characterExpect.names ?? {}).length
      ? 'expect'
      : characterApi
        ? 'api:character'
        : null;

  return {
    sources,
    work,
    character: characterId ? { id: characterId, names: characterNames } : null,
    openapi: { payload: openPayload, work: openWork, entry: openEntry, error: openError },
    characterApi: { character: characterApi, entry: characterApiEntry, error: characterApiError },
    latest,
  };
}

function checkOpenApiWork(expectation, checks) {
  const work = expectation.work;
  if (!work) return;
  const { openapi } = expectation;
  if (openapi.error) {
    checks.push(failedCheck('openapi:work', 'OpenAPI 单件', openapi.error.message, openapi.entry));
    return;
  }
  const payload = openapi.work;
  const assertions = [
    assertion('apiVersion', openapi.payload?.apiVersion === 1, { expected: 1, actual: openapi.payload?.apiVersion }),
    equal('id', payload.id, work.id),
    equal('slug', payload.slug, work.slug),
  ];
  if (work.author) assertions.push(equal('author', payload.author?.name ?? null, work.author));
  if (work.sha256) assertions.push(equal('sha256', payload.image?.sha256 ?? null, work.sha256));
  if (work.media.originalUrl)
    assertions.push(equal('originalUrl', payload.image?.originalUrl ?? null, work.media.originalUrl));
  if (work.media.thumbnailUrl)
    assertions.push(equal('thumbnailUrl', payload.image?.thumbnailUrl ?? null, work.media.thumbnailUrl));
  if (work.media.displayUrl)
    assertions.push(equal('displayUrl', payload.image?.displayUrl ?? null, work.media.displayUrl));
  for (const locale of ['zh', 'en', 'ja']) {
    const expected = work.names[locale];
    if (!expected) continue;
    const actual = locale === 'zh' ? payload.name : payload.i18n?.[locale]?.name;
    assertions.push(equal(`name:${locale}`, actual ?? null, expected));
  }
  checks.push(makeCheck('openapi:work', 'OpenAPI 单件', assertions, openapi.entry));
}

async function checkOpenApiCharacters(client, expectation, checks) {
  if (!expectation.character) return;
  let result;
  try {
    result = await client.json('openapi:characters', absolute(client.base, '/open-api/v1/characters.json'));
  } catch (error) {
    checks.push(failedCheck('openapi:characters', 'OpenAPI 角色清单', error.message, error.request));
    return;
  }
  const items = Array.isArray(result.value?.items) ? result.value.items : null;
  const match = items?.find((item) => item.id === expectation.character.id) ?? null;
  const assertions = [
    truthy('items', items, 'OpenAPI 角色清单缺少 items 数组'),
    truthy('character', match, `清单缺少角色 ${expectation.character.id}`),
  ];
  const expectedName = expectation.character.names.zh;
  if (expectedName) assertions.push(equal('name', match?.name ?? null, expectedName));
  checks.push(makeCheck('openapi:characters', 'OpenAPI 角色清单', assertions, result.entry));
}

async function checkCharacterApi(expectation, checks) {
  if (!expectation.character) return;
  const { characterApi } = expectation;
  if (characterApi.error) {
    checks.push(failedCheck('api:character', '角色公开接口', characterApi.error.message, characterApi.entry));
    return;
  }
  const character = characterApi.character;
  const assertions = [equal('id', character.id, expectation.character.id)];
  const expectedName = expectation.character.names.zh;
  if (expectedName) assertions.push(equal('name', character.name, expectedName));
  checks.push(makeCheck('api:character', '角色公开接口', assertions, characterApi.entry));
}

async function checkWorkPages(client, options, expectation, checks) {
  const { work } = expectation;
  const path = `/works/${encodeURIComponent(work.slug)}.html`;
  const pageImage = work.media.originalUrl || work.media.displayUrl || null;
  const pageThumb = work.media.thumbnailUrl || work.media.displayUrl || work.media.originalUrl || null;
  for (const locale of LOCALES) {
    const localePath = pathForLocale(locale, path);
    const canonical = absolute(options.base, localePath);
    const id = `work:page:${locale}`;
    let doc;
    try {
      doc = await client.text(id, new URL(localePath, options.base), {
        limit: LIMITS.html,
        contentType: /text\/html/i,
      });
    } catch (error) {
      checks.push(failedCheck(id, `作品页 ${locale}`, error.message, error.request));
      continue;
    }
    const parsed = parseHead(doc.text);
    const page = parsed.jsonLd.nodes.find((node) => hasType(node, 'WebPage'));
    const image = parsed.jsonLd.nodes.find((node) => hasType(node, 'ImageObject'));
    const creator = image?.creator?.name ?? null;
    const credit = typeof image?.creditText === 'string' ? image.creditText : '';
    const assertions = [
      equal('status', doc.entry.status, 200),
      equal('lang', String(parsed.lang ?? '').toLowerCase(), HTML_LANG[locale].toLowerCase()),
      titleAssertion(parsed, work.names, locale),
      equal('canonical', parsed.canonical, canonical),
      compareAlternates(parsed.alternates, expectedAlternates(options.base, path)),
      truthy('jsonld-json', parsed.jsonLd.errors.length === 0, `JSON-LD 解析失败：${parsed.jsonLd.errors.join('; ')}`),
      equal('jsonld-page-url', page?.url ?? null, canonical),
      equal('jsonld-inLanguage', page?.inLanguage ?? null, HTML_LANG[locale]),
      jsonLdNameAssertion(page, work.names, locale, 'jsonld-name'),
      pageImage
        ? equal('jsonld-image', image?.contentUrl ?? null, pageImage)
        : truthy('jsonld-image', image?.contentUrl, '缺少期望原图地址'),
      pageThumb
        ? equal('jsonld-thumb', image?.thumbnailUrl ?? null, pageThumb)
        : truthy('jsonld-thumb', image?.thumbnailUrl, '缺少期望缩略图地址'),
      equal('og:url', parsed.ogUrl, canonical),
    ];
    if (work.author) {
      const authorOk = creator ? creator.includes(work.author) : credit.includes(work.author);
      assertions.push(assertion('jsonld-author', authorOk, { expected: work.author, actual: creator ?? credit }));
      assertions.push(includes('body-author', textContent(doc.text), work.author));
    }
    const imageCandidates = [work.media.displayUrl, work.media.originalUrl].filter(Boolean);
    if (imageCandidates.length)
      assertions.push(
        assertion('og:image', imageCandidates.includes(parsed.ogImage), {
          expected: imageCandidates,
          actual: parsed.ogImage,
        }),
      );
    checks.push(makeCheck(id, `作品页 ${locale}`, assertions, doc.entry));
  }
}

async function checkCharacterPages(client, options, expectation, checks) {
  const { character } = expectation;
  const path = `/characters/${encodeURIComponent(character.id)}`;
  for (const locale of LOCALES) {
    const localePath = pathForLocale(locale, path);
    const canonical = absolute(options.base, localePath);
    const id = `character:page:${locale}`;
    let doc;
    try {
      doc = await client.text(id, new URL(localePath, options.base), {
        limit: LIMITS.html,
        contentType: /text\/html/i,
      });
    } catch (error) {
      checks.push(failedCheck(id, `角色页 ${locale}`, error.message, error.request));
      continue;
    }
    const parsed = parseHead(doc.text);
    const page = parsed.jsonLd.nodes.find((node) => hasType(node, 'CollectionPage') || hasType(node, 'ProfilePage'));
    const about = page?.about;
    const list = page?.mainEntity;
    const items = Array.isArray(list?.itemListElement) ? list.itemListElement : null;
    const assertions = [
      equal('status', doc.entry.status, 200),
      equal('lang', String(parsed.lang ?? '').toLowerCase(), HTML_LANG[locale].toLowerCase()),
      titleAssertion(parsed, character.names, locale),
      equal('canonical', parsed.canonical, canonical),
      compareAlternates(parsed.alternates, expectedAlternates(options.base, path)),
      truthy('jsonld-json', parsed.jsonLd.errors.length === 0, `JSON-LD 解析失败：${parsed.jsonLd.errors.join('; ')}`),
      equal('jsonld-page-url', page?.url ?? null, canonical),
      equal('jsonld-inLanguage', page?.inLanguage ?? null, HTML_LANG[locale]),
      equal('jsonld-about', about?.['@type'] ?? null, 'Thing'),
      equal('jsonld-list', list?.['@type'] ?? null, 'ItemList'),
      truthy('jsonld-items', items && items.length > 0, '角色页 ItemList 为空'),
    ];
    const expectedName = nameFor(character.names, locale);
    if (expectedName) {
      assertions.push(includes('jsonld-about-name', about?.name, expectedName));
      assertions.push(includes('body-name', textContent(doc.text), expectedName));
    }
    if (expectation.work && expectation.sources.workId === 'api:latest') {
      const workPath = `/works/${encodeURIComponent(expectation.work.slug)}.html`;
      const workUrl = absolute(options.base, pathForLocale(locale, workPath));
      const urls = Array.isArray(items) ? items.map((item) => item?.url).filter(Boolean) : [];
      assertions.push(
        assertion('jsonld-work', urls.includes(workUrl), {
          expected: workUrl,
          actual: urls.length ? `已列出 ${urls.length} 项` : '无作品项',
          detail: urls.includes(workUrl) ? undefined : '角色页未列出最新作品，可能是旧缓存',
        }),
      );
    }
    checks.push(makeCheck(id, `角色页 ${locale}`, assertions, doc.entry));
  }
}

function parseSitemap(text) {
  const locs = [...text.matchAll(/<loc>([\s\S]*?)<\/loc>/g)].map((match) => decodeXml(match[1].trim()));
  const images = [...text.matchAll(/<image:image>([\s\S]*?)<\/image:image>/g)].map((match) => {
    const block = match[1];
    const loc = block.match(/<image:loc>([\s\S]*?)<\/image:loc>/)?.[1]?.trim();
    const title = block.match(/<image:title>([\s\S]*?)<\/image:title>/)?.[1]?.trim();
    return { loc: loc ? decodeXml(loc) : null, title: title ? decodeXml(normalizeSpace(title)) : null };
  });
  return { locs, images };
}

function sitemapUrlAssertion(name, locs, expected) {
  const missing = expected.filter((url) => !locs.includes(url));
  return assertion(name, missing.length === 0, {
    expected,
    actual: missing.length ? `缺少 ${missing.join(', ')}` : '已包含',
    detail: missing.length ? `缺少 ${missing.length} 个期望地址` : undefined,
  });
}

async function checkSitemaps(client, options, expectation, checks) {
  const { work, character } = expectation;
  const paths = {
    zh: '/sitemap-zh.xml',
    full: '/sitemap.xml',
  };
  for (const [kind, path] of Object.entries(paths)) {
    const id = `sitemap:${kind}`;
    const label = kind === 'zh' ? '中文站点地图' : '完整站点地图';
    let doc;
    try {
      doc = await client.text(id, new URL(path, options.base), {
        limit: LIMITS.xml,
        contentType: /(?:application|text)\/xml/i,
      });
    } catch (error) {
      checks.push(failedCheck(id, label, error.message, error.request));
      continue;
    }
    const { locs, images } = parseSitemap(doc.text);
    const assertions = [truthy('locs', locs.length > 0, '站点地图没有 <loc> 条目')];
    const hint = staleHint(doc.entry);
    if (work && work.slug) {
      const workPath = `/works/${encodeURIComponent(work.slug)}.html`;
      const expected =
        kind === 'zh'
          ? [absolute(options.base, pathForLocale('zh', workPath))]
          : LOCALES.map((locale) => absolute(options.base, pathForLocale(locale, workPath)));
      const item = sitemapUrlAssertion('work-urls', locs, expected);
      if (!item.ok) item.detail = `${item.detail}${hint}`;
      assertions.push(item);
    }
    if (character) {
      const characterPath = `/characters/${encodeURIComponent(character.id)}`;
      const expected =
        kind === 'zh'
          ? [absolute(options.base, pathForLocale('zh', characterPath))]
          : LOCALES.map((locale) => absolute(options.base, pathForLocale(locale, characterPath)));
      const item = sitemapUrlAssertion('character-urls', locs, expected);
      if (!item.ok) item.detail = `${item.detail}${hint}`;
      assertions.push(item);
    }
    if (kind === 'full' && work && (work.media.displayUrl || work.media.originalUrl)) {
      const expectedImage = work.media.displayUrl || work.media.originalUrl;
      const matches = images.filter((image) => image.loc === expectedImage);
      const imageItem = assertion('image-entry', matches.length > 0, {
        expected: expectedImage,
        actual: matches.length ? `命中 ${matches.length} 条` : '未找到',
        detail: matches.length ? undefined : `完整站点地图缺少图片条目${hint}`,
      });
      assertions.push(imageItem);
      const imageTitles = matches.map((image) => image.title ?? '').join(' | ');
      for (const locale of ['zh', 'en', 'ja', 'zh-hant']) {
        const expectedName = nameFor(work.names, locale);
        if (!expectedName) continue;
        assertions.push(
          assertion(
            `image-title:${locale}`,
            matches.some((image) => (image.title ?? '').includes(expectedName)),
            {
              expected: expectedName,
              actual: imageTitles,
            },
          ),
        );
      }
    } else if (kind === 'full' && work && !work.media.displayUrl) {
      assertions.push(assertion('image-entry', true, { detail: '媒体没有展示图，跳过图片条目' }));
    }
    checks.push(makeCheck(id, label, assertions, doc.entry));
  }
}

async function checkMedia(client, expectation, checks) {
  const { work } = expectation;
  if (!work) return;
  const original = work.media.originalUrl;
  const sha = work.sha256 || digestInUrl(original);
  if (!original) {
    checks.push(failedCheck('media:original', '原图与摘要', '缺少期望原图地址', null));
  } else {
    const problem = mediaUrlProblem(original, 'original', sha);
    if (problem) {
      checks.push(failedCheck('media:original', '原图与摘要', problem, null));
    } else {
      try {
        const result = await client.hash('media:original', original);
        const assertions = [
          assertion('content-type', result.contentType.toLowerCase().startsWith('image/'), {
            actual: result.contentType,
            expected: 'image/*',
          }),
          truthy('bytes', result.bytes > 0, '原图为空'),
        ];
        if (sha) assertions.push(equal('sha256', result.sha256, sha));
        else
          assertions.push(assertion('sha256', false, { detail: '缺少期望摘要，无法校验原图', actual: result.sha256 }));
        checks.push(
          makeCheck('media:original', '原图与摘要', assertions, result.entry, {
            observed: { sha256: result.sha256, bytes: result.bytes },
          }),
        );
      } catch (error) {
        checks.push(failedCheck('media:original', '原图与摘要', error.message, error.request));
      }
    }
  }
  for (const kind of ['thumbnail', 'display']) {
    const id = `media:${kind}`;
    const label = kind === 'thumbnail' ? '缩略图' : '展示图';
    const url = kind === 'thumbnail' ? work.media.thumbnailUrl : work.media.displayUrl;
    if (!url) {
      checks.push(makeCheck(id, label, [assertion('url', true, { detail: '未提供期望地址，跳过' })], null));
      continue;
    }
    const problem = mediaUrlProblem(url, kind, sha);
    if (problem) {
      checks.push(failedCheck(id, label, problem, null));
      continue;
    }
    try {
      const { response, entry } = await client.head(id, url);
      const contentType = response.headers.get('content-type') ?? '';
      const length = response.headers.get('content-length');
      const assertions = [
        equal('status', response.status, 200),
        assertion('content-type', contentType.toLowerCase().startsWith('image/'), {
          expected: 'image/*',
          actual: contentType || '缺失',
        }),
      ];
      if (length !== null)
        assertions.push(assertion('content-length', Number(length) > 0, { expected: '> 0', actual: length }));
      checks.push(makeCheck(id, label, assertions, entry));
    } catch (error) {
      checks.push(failedCheck(id, label, error.message, error.request));
    }
  }
}

/**
 * 执行只读验收。测试可传入回环 base 和自建 expectations。
 * @returns {Promise<object>} 报告；失败时 ok=false。
 */
export async function verifyProduction(input = {}) {
  const options = normalizeOptions(input);
  const client = createClient(options);
  const checks = [];
  const startedAt = new Date().toISOString();
  const started = performance.now();
  let expectation;
  try {
    expectation = await resolveExpectation(client, options);
  } catch (error) {
    checks.push(failedCheck('expectation', '期望标识', error.message, error.request));
    return finalize();
  }
  if (expectation.work) {
    checkOpenApiWork(expectation, checks);
    await checkWorkPages(client, options, expectation, checks);
    await checkMedia(client, expectation, checks);
  }
  if (expectation.character) {
    await checkCharacterApi(expectation, checks);
    await checkOpenApiCharacters(client, expectation, checks);
    await checkCharacterPages(client, options, expectation, checks);
  }
  await checkSitemaps(client, options, expectation, checks);
  return finalize();

  function finalize() {
    const passed = checks.filter((check) => check.ok).length;
    const durationMs = Math.round(performance.now() - started);
    return {
      ok: checks.length > 0 && passed === checks.length,
      startedAt,
      durationMs,
      origin: options.base,
      mediaOrigin: options.mediaBase,
      expectation: expectation ? expectationSummary(expectation) : null,
      requests: client.requests,
      checks,
      summary: {
        checks: checks.length,
        passed,
        failed: checks.length - passed,
        requests: client.requests.length,
        durationMs,
      },
    };
  }
}

export function exitCodeFor(report) {
  return report?.ok ? 0 : 1;
}

function formatValue(value) {
  if (value === undefined) return '未提供';
  if (typeof value === 'string') return value || '（空）';
  if (value === null) return 'null';
  if (Array.isArray(value)) return value.join(' | ');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function formatResponse(response) {
  if (!response) return '无响应';
  const parts = [response.status ?? '无状态'];
  if (response.cacheStatus) parts.push(response.cacheStatus);
  if (response.ageSeconds !== null && response.ageSeconds !== undefined) parts.push(`age=${response.ageSeconds}s`);
  if (response.colo) parts.push(response.colo);
  if (response.durationMs !== null && response.durationMs !== undefined) parts.push(`${response.durationMs}ms`);
  return parts.join(' · ');
}

export function formatReport(report) {
  const lines = [
    '蓝色大肥鱼公网只读验收',
    `站点 ${report.origin} · 媒体 ${report.mediaOrigin}`,
    `期望来源 ${
      Object.entries(report.expectation?.sources ?? {})
        .filter(([, value]) => value)
        .map(([key, value]) => `${key}=${value}`)
        .join(' ') || '无'
    }`,
  ];
  for (const check of report.checks) {
    lines.push(`${check.ok ? '✓' : '✗'} ${check.label}${check.response ? ` [${formatResponse(check.response)}]` : ''}`);
    if (!check.ok) {
      for (const item of check.assertions.filter((entry) => !entry.ok)) {
        if (item.detail) lines.push(`    - ${item.name}：${item.detail}`);
        else lines.push(`    - ${item.name}：期望 ${formatValue(item.expected)}，实际 ${formatValue(item.actual)}`);
      }
    }
  }
  const summary = report.summary;
  lines.push(
    `汇总：${summary.checks} 项检查，${summary.passed} 通过，${summary.failed} 失败；${summary.requests} 请求，${(summary.durationMs / 1000).toFixed(2)}s`,
  );
  lines.push(report.ok ? '结论：通过' : '结论：未通过');
  return lines.join('\n');
}

function printHelp() {
  console.log(`用法：node scripts/verify/production.mjs [选项]

只读验收生产站四语页面、OpenAPI 单件、R2 媒体和两份站点地图。
默认读取最新公开作品及其主角色。异常时以非零状态退出。

选项：
  --work-id ID       期望作品 ID（默认取 /api/v1/works 最新公开项）
  --slug SLUG        期望 slug
  --character ID     期望角色 ID（默认取作品主角色）
  --author NAME      期望作者名
  --sha256 HEX       期望原图 SHA-256
  --expect FILE      独立期望 JSON（works/character 的 id、slug、author、sha256、names、media）
  --base URL         仅生产主域或回环地址
  --media-base URL   仅生产图片域或回环地址
  --timeout MS       单请求超时，1000–30000，默认 10000
  --max-requests N   请求上限，1–60，默认 24
  --json             输出完整 JSON 报告
  -h, --help         显示本帮助

示例：
  node scripts/verify/production.mjs --work-id sticker_ae6f83b4a360d6b0f3660e4e --character newbing
  node scripts/verify/production.mjs --character newbing --json`);
}

async function main() {
  let options;
  try {
    options = parseArguments(process.argv.slice(2));
    if (options.expectPath) options.expectations = await loadExpectations(options.expectPath);
  } catch (error) {
    console.error(`参数错误：${error.message}`);
    process.exitCode = 2;
    return;
  }
  if (options.help) {
    printHelp();
    return;
  }
  try {
    const report = await verifyProduction(options);
    if (options.json) console.log(JSON.stringify(report, null, 2));
    else console.log(formatReport(report));
    process.exitCode = exitCodeFor(report);
  } catch (error) {
    console.error(`验收中止：${error.message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
