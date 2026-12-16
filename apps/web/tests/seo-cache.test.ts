import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';
import type { Locale } from '../src/lib/i18n.js';
import { clearSeoCache, seoResponse } from '../src/lib/seo.js';

const site = 'https://archive.example';
const cacheControl = 'public, max-age=300, s-maxage=900, stale-while-revalidate=3600';
// The Node test runner does not provide Astro's import.meta.env.
process.env.PUBLIC_SITE_URL = site;
process.env.API_BASE_URL = 'http://127.0.0.1:4331';

beforeEach(clearSeoCache);

async function request(path: string, locale: Locale = 'zh') {
  const response = await seoResponse(locale, path, new URL(path, site));
  assert.ok(response);
  return response;
}

function catalogResponse(url: URL, slug: string) {
  if (url.pathname === '/open-api/v1/index.json') return Response.json({ revision: 'catalog-v1' });
  return Response.json({ items: url.pathname === '/api/v1/works' ? [{ id: 'work', slug, name: slug }] : [] });
}

test('fresh SEO documents are reusable and all five public SEO documents send the shared cache policy', async (t) => {
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  const fetchMock = t.mock.method(globalThis, 'fetch', async (url: URL) => catalogResponse(url, 'first'));
  for (const path of ['/robots.txt', '/llms.txt']) {
    const response = await request(path);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), cacheControl);
  }
  assert.equal(fetchMock.mock.callCount(), 0);

  const paths = ['/sitemap.xml', '/sitemap-zh.xml', '/llms-full.txt'];
  const initial = await Promise.all(paths.map((path) => request(path)));
  const bodies = await Promise.all(initial.map((response) => response.text()));
  assert.equal(fetchMock.mock.callCount(), 17);

  now = 299_999;
  const hits = await Promise.all(paths.map((path) => request(path)));
  for (const response of [...initial, ...hits]) {
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), cacheControl);
  }
  assert.deepEqual(await Promise.all(hits.map((response) => response.text())), bodies);
  assert.equal(fetchMock.mock.callCount(), 18);
});

test('concurrent cold requests share a single sitemap upstream batch and each gets a readable body', async (t) => {
  const gate = Promise.withResolvers<void>();
  const fetchMock = t.mock.method(globalThis, 'fetch', async (url: URL) => {
    await gate.promise;
    return catalogResponse(url, 'shared');
  });
  const pending = Promise.all(Array.from({ length: 8 }, () => request('/sitemap.xml')));
  gate.resolve();
  const responses = await pending;
  assert.equal(fetchMock.mock.callCount(), 7);
  for (const response of responses) {
    assert.equal(response.status, 200);
    assert.match(await response.text(), /\/works\/shared\.html/);
  }
});

test('a 503 uses no-store and a subsequent successful response populates the cache', async (t) => {
  let healthy = false;
  const fetchMock = t.mock.method(globalThis, 'fetch', async (url: URL) =>
    healthy ? catalogResponse(url, 'recovered') : new Response(null, { status: 503 }),
  );
  const failure = await request('/sitemap-zh.xml');
  assert.equal(failure.status, 503);
  assert.equal(failure.headers.get('cache-control'), 'no-store');
  assert.equal(fetchMock.mock.callCount(), 7);

  healthy = true;
  const success = await request('/sitemap-zh.xml');
  assert.equal(success.status, 200);
  assert.equal(success.headers.get('cache-control'), cacheControl);
  assert.match(await success.text(), /\/works\/recovered\.html/);
  assert.equal(fetchMock.mock.callCount(), 14);
  assert.equal((await request('/sitemap-zh.xml')).status, 200);
  assert.equal(fetchMock.mock.callCount(), 15);
});

test(
  'stale requests return immediately during one refresh and stop serving stale after the window',
  { timeout: 2000 },
  async (t) => {
    let now = 0;
    let slug = 'before-refresh';
    const gate = Promise.withResolvers<void>();
    t.mock.method(Date, 'now', () => now);
    const fetchMock = t.mock.method(globalThis, 'fetch', async (url: URL) => {
      if (url.pathname === '/open-api/v1/index.json') return catalogResponse(url, slug);
      if (slug === 'after-refresh') await gate.promise;
      return catalogResponse(url, slug);
    });
    assert.match(await (await request('/sitemap-zh.xml')).text(), /before-refresh/);

    slug = 'after-refresh';
    now = 300_000;
    try {
      const replies = await Promise.all([request('/sitemap-zh.xml'), request('/sitemap-zh.xml')]);
      for (const response of replies) assert.match(await response.text(), /before-refresh/);
      assert.equal(fetchMock.mock.callCount(), 14);

      now = 1_200_000;
      const expired = request('/sitemap-zh.xml');
      gate.resolve();
      assert.match(await (await expired).text(), /after-refresh/);
      assert.match(await (await request('/sitemap-zh.xml')).text(), /after-refresh/);
      assert.equal(fetchMock.mock.callCount(), 16);
    } finally {
      gate.resolve();
    }
  },
);

test('both sitemaps follow publications, replacements and hidden works before the cache expires', async (t) => {
  let revision = 'original';
  let slug = 'first';
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    if (url.pathname === '/open-api/v1/index.json') {
      if (!revision) return new Response(null, { status: 503 });
      return Response.json({ revision, counts: { works: slug ? 1 : 0 } });
    }
    return slug ? catalogResponse(url, slug) : Response.json({ items: [] });
  });
  for (const [version, current] of [
    ['original', 'first'],
    ['changed', 'second'],
    ['hidden', ''],
    ['restored', 'second'],
    ['', 'third'],
    ['', 'fourth'],
  ] as const) {
    revision = version;
    slug = current;
    for (const path of ['/sitemap-zh.xml', '/sitemap.xml']) {
      const res = await request(path);
      assert.equal(res.status, 200);
      const body = await res.text();
      for (const candidate of ['first', 'second', 'third', 'fourth']) {
        assert.equal(body.includes(`/works/${candidate}.html`), candidate === current);
      }
      if (current && path === '/sitemap.xml')
        for (const prefix of ['', '/zh-hant', '/en', '/ja']) {
          assert.ok(body.includes(`<loc>${site}${prefix}/works/${current}.html</loc>`));
        }
    }
  }
});

test('a delayed sitemap render cannot replace a newer catalog revision', { timeout: 5000 }, async (t) => {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let revision = 'old';
  let renders = 0;
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    const snapshot = revision;
    if (url.pathname === '/open-api/v1/index.json') return Response.json({ revision: snapshot });
    if (url.pathname === '/api/v1/works') {
      renders++;
      if (snapshot === 'old') {
        started.resolve();
        await release.promise;
      }
    }
    return catalogResponse(url, snapshot);
  });
  const first = request('/sitemap-zh.xml');
  try {
    await started.promise;
    revision = 'current';
    assert.match(await (await request('/sitemap-zh.xml')).text(), /\/works\/current\.html/);
  } finally {
    release.resolve();
  }
  assert.match(await (await first).text(), /\/works\/current\.html/);
  assert.match(await (await request('/sitemap-zh.xml')).text(), /\/works\/current\.html/);
  assert.equal(renders, 2);
});

test('document cache entries are isolated by locale and canonical origin', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async (url: URL) =>
    catalogResponse(url, url.searchParams.get('lang')!),
  );
  assert.match(await (await request('/llms-full.txt')).text(), /archive\.example\/works\/zh\.html/);
  assert.match(await (await request('/llms-full.txt', 'en')).text(), /archive\.example\/en\/works\/en\.html/);
  assert.equal(fetchMock.mock.callCount(), 8);

  process.env.PUBLIC_SITE_URL = 'https://other.example';
  t.after(() => {
    process.env.PUBLIC_SITE_URL = site;
  });
  assert.match(await (await request('/llms-full.txt', 'en')).text(), /other\.example\/en\/works\/en\.html/);
  assert.equal(fetchMock.mock.callCount(), 12);
});
