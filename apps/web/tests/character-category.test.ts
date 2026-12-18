import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { startDevServer } from './helpers/dev-server.js';

const site = 'https://xn--pssy23gqgbz2d718b.com';
const parent = '/characters/deepseek';
const category = `${parent}/meme`;
const character = {
  id: 'deepseek',
  name: 'DeepSeek娘',
  aliases: ['鲸鱼娘'],
  description: '社区创作的角色档案。',
  workCount: 3,
  portraitUrl: 'https://images.example/assets/portraits/deepseek.webp',
  portraitWidth: 600,
  portraitHeight: 900,
};
const categories = [
  { id: 'meme', name: '梗图' },
  { id: 'illustration', name: '插画' },
];
const works = ['meme', 'meme', 'illustration'].map((categoryId, index) => ({
  id: `work-${index}`,
  slug: `work-${index}`,
  name: `作品 ${index}`,
  characterId: character.id,
  categoryId,
}));

test('character category HTTP routes and rendered SEO', async (t) => {
  const countQueries: URLSearchParams[] = [];
  let listCalls = 0;
  const upstream = createServer((request, response) => {
    const url = new URL(request.url!, 'http://localhost');
    let body: unknown;
    switch (url.pathname) {
      case '/api/v1/characters':
        body = { items: [character] };
        break;
      case '/api/v1/characters/deepseek':
        body = { character };
        break;
      case '/api/v1/characters/no-art':
        body = { character: { id: 'no-art', name: '无图', portraitKey: 'quarantine/private.png' } };
        break;
      case '/api/v1/characters/other':
        body = { character: { ...character, id: 'other', name: '其他角色' } };
        break;
      case '/api/v1/categories':
        body = { items: categories };
        break;
      case '/api/v1/events':
        body = { items: [] };
        break;
      case '/api/v1/works/counts/categories':
      case '/api/v1/works': {
        const counts = url.pathname.endsWith('/counts/categories');
        if (counts) countQueries.push(url.searchParams);
        else listCalls++;
        if (counts && url.searchParams.get('q') === 'missing-counts') {
          response.writeHead(503).end();
          return;
        }
        if (url.searchParams.get('q') === 'offline') {
          response.writeHead(503).end();
          return;
        }
        const type = url.searchParams.get('category');
        const roles = url.searchParams.get('character')?.split(',');
        const listing =
          url.searchParams.has('tag') ||
          url.searchParams.has('q') ||
          url.searchParams.has('creation') ||
          roles?.some((role) => role !== character.id)
            ? []
            : works.filter((work) => roles?.includes(work.characterId) && (!type || work.categoryId === type));
        if (counts) {
          body = {
            items: categories
              .map(({ id }) => ({ id, total: listing.filter((work) => work.categoryId === id).length }))
              .filter((row) => row.total > 0),
          };
          break;
        }
        const page = Number(url.searchParams.get('page') ?? 1);
        const limit = Number(url.searchParams.get('pageSize') ?? 24);
        body = { items: listing.slice((page - 1) * limit, page * limit), total: listing.length };
        break;
      }
      default:
        response.writeHead(404).end();
        return;
    }
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
  });
  upstream.listen(0, '127.0.0.1');
  t.after(() => upstream[Symbol.asyncDispose]());
  await once(upstream, 'listening');
  const address = upstream.address();
  assert.ok(address && typeof address === 'object');
  process.env.API_BASE_URL = `http://127.0.0.1:${address.port}`;
  process.env.PUBLIC_SITE_URL = site;
  process.env.ASTRO_TELEMETRY_DISABLED = '1';

  const server = await startDevServer(t);
  const get = (path: string) => fetch(`http://127.0.0.1:${server.address.port}${path}`, { redirect: 'manual' });

  await t.test('only a character profile identifies its public portrait as the primary image', async () => {
    for (const [prefix, alt] of [
      ['', 'DeepSeek娘立绘'],
      ['/zh-hant', 'DeepSeek娘立繪'],
      ['/en', 'Character art of DeepSeek Chan'],
      ['/ja', 'DeepSeek Chanの立ち絵'],
    ]) {
      const html = await (await get(`${prefix}${parent}`)).text();
      const graph = JSON.parse(html.match(/<script[^>]+type="application\/ld\+json"[^>]*>([^<]+)<\/script>/)![1]!)[
        '@graph'
      ];
      const page = graph.find((node: { '@type': string }) => node['@type'] === 'CollectionPage');
      assert.equal(page.mainEntity['@type'], 'ItemList');
      assert.equal(page.about.image, character.portraitUrl);
      assert.deepEqual(page.primaryImageOfPage, {
        '@type': 'ImageObject',
        contentUrl: character.portraitUrl,
        name: alt,
        width: 600,
        height: 900,
      });
      assert.ok(html.includes(`src="${character.portraitUrl}" alt="${alt}"`));
      assert.ok(html.includes(`property="og:image" content="${character.portraitUrl}"`));
      assert.ok(html.includes(`property="og:image:alt" content="${alt}"`));
    }
    for (const path of [category, parent + '?tag=missing', '/characters/other']) {
      const response = await get(path);
      assert.equal(response.status, 200);
      assert.doesNotMatch(await response.text(), /primaryImageOfPage/);
    }
    for (const [path, status] of [
      ['/characters/no-art', 200],
      ['/characters/hidden', 404],
    ] as const) {
      const response = await get(path);
      assert.equal(response.status, status);
      const html = await response.text();
      assert.doesNotMatch(html, /primaryImageOfPage|og:image|private\.png|<figure[^>]*profile-portrait/);
    }
  });

  await t.test('legacy paths and category query URLs return direct 301 redirects', async () => {
    const cases = [
      [`${category}.html`, category],
      [`${category}/page/2`, `${category}?page=2`],
      [`/en${category}/page/2.html?sort=oldest&page=3`, `/en${category}?sort=oldest&page=2`],
      [`${parent}?category=meme`, category],
      [`/ja${parent}?tag=example&category=meme&sort=oldest`, `/ja${category}?tag=example&sort=oldest`],
    ];
    for (const [path, target] of cases) {
      const response = await get(path);
      assert.equal(response.status, 301, path);
      assert.equal(response.headers.get('location'), target, path);
      await response.body?.cancel();
    }
  });

  await t.test('a non-empty category has its own H1, breadcrumbs, description and alternate URLs', async () => {
    const [page, profile] = await Promise.all([get(category), get(parent)]);
    assert.equal(page.status, 200);
    assert.equal(profile.status, 200);
    const [html, parentHtml] = await Promise.all([page.text(), profile.text()]);
    assert.equal(html.match(/<h1\b[^>]*>([^<]+)<\/h1>/)?.[1]?.trim(), 'DeepSeek娘 · 梗图');
    assert.equal(parentHtml.match(/<h1\b[^>]*>([^<]+)<\/h1>/)?.[1]?.trim(), 'DeepSeek娘');
    assert.match(html.match(/<title\b[^>]*>([^<]+)<\/title>/)?.[1] ?? '', /^DeepSeek娘梗图合集/);
    const description = html.match(/<meta name="description" content="([^"]+)"/)?.[1];
    assert.ok(description);
    assert.notEqual(description, parentHtml.match(/<meta name="description" content="([^"]+)"/)?.[1]);
    assert.match(description, /DeepSeek娘「梗图」档案收录 2 件作品/);
    assert.ok(Array.from(description).length >= 55 && Array.from(description).length <= 120);
    const structured = JSON.parse(html.match(/<script[^>]+type="application\/ld\+json"[^>]*>([^<]+)<\/script>/)![1]!);
    const breadcrumbs = structured['@graph'].find((entry: { '@type': string }) => entry['@type'] === 'BreadcrumbList');
    assert.deepEqual(
      breadcrumbs.itemListElement.slice(-2).map(({ name, item }: { name: string; item: string }) => [name, item]),
      [
        ['DeepSeek娘', `${site}${parent}`],
        ['梗图', `${site}${category}`],
      ],
    );
    assert.ok(html.includes(`<link rel="canonical" href="${site}${category}">`));
    assert.doesNotMatch(html, /<meta name="robots"/);
    for (const [lang, prefix] of [
      ['zh-CN', ''],
      ['zh-Hant', '/zh-hant'],
      ['en', '/en'],
      ['ja', '/ja'],
      ['x-default', ''],
    ]) {
      assert.ok(html.includes(`<link rel="alternate" hreflang="${lang}" href="${site}${prefix}${category}">`));
    }
    const pills = html.match(/<nav\b[^>]*class="profile-filters"[^>]*>([\s\S]*?)<\/nav>/)?.[1];
    assert.ok(pills);
    const illustration = pills.match(/<a\b[^>]*href="\/characters\/deepseek\/illustration"[^>]*>/)?.[0];
    assert.ok(illustration);
    assert.doesNotMatch(illustration, /\brel="nofollow"/);
    assert.match(pills, /href="\/characters\/deepseek\/meme\?creation=non-ai" rel="nofollow"/);
    assert.doesNotMatch(html, /\?category=/);
  });

  await t.test(
    'a character page gets all sibling totals in one request independent of the selected category',
    async () => {
      const start = countQueries.length;
      const before = listCalls;
      const page = await get(category + '?character=claude&creation=non-ai&tag=test&q=x&sort=oldest');
      assert.equal(page.status, 200);
      await page.text();
      assert.equal(listCalls - before, 1);
      assert.equal(countQueries.length - start, 1);
      assert.deepEqual(Object.fromEntries(countQueries[start]!), {
        lang: 'zh',
        character: 'deepseek,claude',
        creation: 'non-ai',
        tag: 'test',
        q: 'x',
      });
      const degraded = await get(parent + '?q=missing-counts');
      assert.equal(degraded.status, 200);
      assert.equal(degraded.headers.get('cache-control'), 'no-store');
      const navigation = (await degraded.text()).split('class="profile-filters"')[1]?.split('</nav>')[0];
      assert.ok(navigation);
      assert.ok(!navigation.includes(category));
    },
  );

  await t.test(
    'empty standalone categories return non-cacheable 404 while active filters may show empty results',
    async () => {
      for (const path of [`${parent}/comic`, `${parent}/unknown`, `${category}?page=999`]) {
        const response = await get(path);
        assert.equal(response.status, 404, path);
        assert.equal(response.headers.get('cache-control'), 'no-store', path);
        assert.match(await response.text(), /<meta name="robots" content="noindex,follow"/);
      }
      for (const query of ['tag=missing', 'q=missing', 'creation=non-ai', 'character=other']) {
        const response = await get(`${category}?${query}`);
        assert.equal(response.status, 200, query);
        const html = await response.text();
        assert.match(html, /<meta name="robots" content="noindex,follow"/);
        assert.doesNotMatch(html, /<link rel="alternate" hreflang=/);
        const empty = html.split('data-slot="empty-title"')[1];
        assert.ok(empty?.includes('没有匹配的作品'));
        assert.ok(empty.includes(`href="${category}"`));
        assert.ok(empty.includes('清除筛选'));
      }
      const filtered = await get(`${category}?creation=non-ai&category=illustration`);
      const html = await filtered.text();
      assert.match(html, /<form class="inline-sort" action="\/characters\/deepseek\/meme"/);
      assert.doesNotMatch(html, /<input[^>]+name="category"/);
      assert.doesNotMatch(html, /class="[^"]*creation-toggle[^"]*" href="[^"]*category=/);
    },
  );

  await t.test('empty filters reset within the locale and outages preserve the query on retry', async () => {
    const filtered = await get('/en/search?q=missing&character=claude,deepseek');
    const html = await filtered.text();
    const native = html.match(/<form class="inline-sort"[\s\S]+?<\/form>/)?.[0];
    assert.ok(native);
    assert.deepEqual(
      [...native.matchAll(/<option value="([^"]+)" selected/g)].slice(0, 2).map((match) => match[1]),
      ['claude', 'deepseek'],
    );
    const recovery = html.split('data-slot="empty-title"')[1]?.split('data-work-status')[0];
    assert.ok(recovery?.includes('Clear filters'));
    assert.ok(recovery.includes('href="/en/"'));

    const failed = await get('/en/search?q=offline');
    assert.equal(failed.status, 503);
    assert.equal(failed.headers.get('cache-control'), 'no-store');
    const unavailable = (await failed.text()).split('data-slot="empty-title"')[1]?.split('data-work-status')[0];
    assert.ok(unavailable?.includes('Reload'));
    assert.ok(unavailable.includes('href="/en/search?q=offline"'));
    assert.ok(!unavailable.includes('Clear filters'));
  });
});
