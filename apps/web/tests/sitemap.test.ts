import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';
import { clearSeoCache, seoResponse } from '../src/lib/seo.js';

const site = 'https://xn--pssy23gqgbz2d718b.com';
const sitemapNamespace = 'http://www.sitemaps.org/schemas/sitemap/0.9';
// The Node test runner does not provide Astro's import.meta.env.
process.env.PUBLIC_SITE_URL = site;
process.env.API_BASE_URL = 'http://127.0.0.1:4331';

beforeEach(clearSeoCache);

test('the Chinese sitemap contains only canonical page locations and known lastmod dates', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async (input: URL) => {
    if (input.pathname === '/open-api/v1/index.json') return Response.json({ revision: 'catalog-v1' });
    assert.equal(input.searchParams.get('lang'), 'zh');
    const fixtures = {
      '/api/v1/works': [
        {
          id: '1',
          slug: '鱼&图',
          name: '测试',
          primaryCharacterId: 'mimo',
          characterIds: ['mimo', 'deepseek', 'inactive'],
          categoryId: 'meme',
          updatedAt: '2026-11-30T09:00:00.000Z',
          description: 'Example image caption',
          displayUrl: 'https://img.example/work.webp',
        },
        {
          id: '3',
          slug: 'later',
          name: 'Later',
          characterId: 'mimo',
          categoryIds: ['meme'],
          publishedAt: '2026-12-02T00:30:00.000Z',
        },
        {
          id: '4',
          slug: 'older',
          name: 'Older',
          characterId: 'mimo',
          categoryId: 'meme',
          updatedAt: '2026-11-29T11:00:00.000Z',
        },
        { id: '5', slug: 'invalid', name: 'Invalid category', characterId: 'mimo', categoryId: 'unknown' },
        {
          id: '6',
          slug: 'no-date',
          name: 'Undated work',
          characterId: 'mimo',
          categoryId: 'standing',
          updatedAt: 'invalid date',
        },
      ],
      '/api/v1/characters': [{ id: 'mimo' }, { id: 'deepseek' }],
      '/api/v1/topics':
        input.searchParams.get('serial') === 'true'
          ? [
              {
                id: 'serial',
                pages: [
                  {
                    pageNumber: 2,
                    work: {
                      id: '2',
                      slug: 'serial-page',
                      primaryCharacterId: 'mimo',
                      categoryId: 'comic',
                      publishedAt: '2026-11-29',
                    },
                  },
                ],
                updatedAt: '2026-11-29',
              },
            ]
          : [{ id: 'sample', updatedAt: 'invalid date' }],
      '/api/v1/creators': [{ id: 'bilibili-123' }],
      '/api/v1/events': [{ slug: 'festival' }],
    };
    assert.ok(input.pathname in fixtures, input.pathname);
    return Response.json({ items: fixtures[input.pathname as keyof typeof fixtures] });
  });

  const reply = await seoResponse('zh', '/sitemap-zh.xml', new URL(`${site}/sitemap-zh.xml`));
  assert.equal(reply?.status, 200);
  assert.equal(reply?.headers.get('content-type'), 'application/xml; charset=utf-8');
  const lines = (await reply!.text()).split('\n');
  assert.equal(lines.shift(), '<?xml version="1.0" encoding="UTF-8"?>');
  assert.equal(lines.shift(), `<urlset xmlns="${sitemapNamespace}">`);
  assert.equal(lines.pop(), '</urlset>');
  const locations = new Map(
    lines.map((line) => {
      const tags = /^<url><loc>([^<]+)<\/loc>(?:<lastmod>(\d{4}-\d{2}-\d{2})<\/lastmod>)?<\/url>$/.exec(line);
      assert.ok(tags, line);
      const url = new URL(tags[1]!);
      assert.equal(url.origin, site);
      assert.doesNotMatch(url.pathname, /^\/(?:zh-hant|en|ja)(?:\/|$)/);
      return [url.pathname, tags[2]];
    }),
  );
  assert.equal(locations.size, lines.length);
  assert.equal(locations.has('/submit'), false);
  for (const path of [
    '/',
    '/characters',
    '/characters/mimo',
    '/categories/meme',
    '/creators/bilibili-123',
    '/events/festival',
    '/topics/sample',
  ]) {
    assert.ok(locations.has(path), path);
    assert.equal(locations.get(path), undefined);
  }
  assert.equal(locations.get('/works/%E9%B1%BC%26%E5%9B%BE.html'), '2026-11-30');
  assert.equal(locations.get('/works/serial-page.html'), '2026-11-29');
  assert.equal(locations.get('/topics/serial/page/2'), '2026-11-29');
  assert.equal(locations.get('/characters/mimo/meme'), '2026-12-02');
  assert.equal(locations.get('/characters/deepseek/meme'), '2026-11-30');
  assert.ok(locations.has('/characters/mimo/standing'));
  assert.equal(locations.get('/characters/mimo/standing'), undefined);
  for (const path of [
    '/characters/mimo/comic',
    '/characters/mimo/unknown',
    '/characters/inactive/meme',
    '/characters/deepseek/standing',
  ]) {
    assert.equal(locations.has(path), false, path);
  }

  const multilingual = await seoResponse('zh', '/sitemap.xml', new URL(`${site}/sitemap.xml`));
  assert.equal(multilingual?.status, 200);
  const full = await multilingual!.text();
  assert.equal([...full.matchAll(/<url><loc>/g)].length, locations.size * 4);
  const alternates = [
    ['zh-CN', ''],
    ['zh-Hant', '/zh-hant'],
    ['en', '/en'],
    ['ja', '/ja'],
    ['x-default', ''],
  ]
    .map(
      ([lang, prefix]) =>
        `<xhtml:link rel="alternate" hreflang="${lang}" href="${site}${prefix}/characters/mimo/meme"/>`,
    )
    .join('');
  assert.equal(full.split(alternates).length - 1, 4);
  assert.match(full, /<image:caption>Example image caption<\/image:caption>/);
  for (const prefix of ['', '/zh-hant', '/en', '/ja']) {
    assert.equal(full.includes(`${site}${prefix}/submit`), false);
    assert.ok(full.includes(`<loc>${site}${prefix}/works/serial-page.html</loc>`));
    assert.ok(full.includes(`<loc>${site}${prefix}/characters/mimo/meme</loc><lastmod>2026-12-02</lastmod>`));
    assert.ok(full.includes(`<loc>${site}${prefix}/characters/deepseek/meme</loc><lastmod>2026-11-30</lastmod>`));
    assert.equal(full.includes(`${site}${prefix}/characters/mimo/comic`), false);
  }
  assert.equal(fetchMock.mock.callCount(), 14);
});

test('the Chinese sitemap returns a non-cacheable 503 if catalog data is unavailable', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }));
  const reply = await seoResponse('zh', '/sitemap-zh.xml', new URL(`${site}/sitemap-zh.xml`));
  assert.equal(reply?.status, 503);
  assert.equal(reply?.headers.get('cache-control'), 'no-store');
});
