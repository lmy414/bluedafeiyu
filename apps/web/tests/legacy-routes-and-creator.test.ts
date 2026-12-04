import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { dev } from 'astro';
import { resolvePage } from '../src/lib/routes.js';

const redirects = [
  ['/browse/page/2', '/?page=2'],
  ['/browse/page/2.html', '/?page=2'],
  ['/works', '/'],
  ['/works.html', '/'],
] as const;
const hiddenWork = '/works/deepseek202610180003.html';

test('legacy gallery routes resolve without redirecting work details', () => {
  for (const [path, href] of redirects) assert.deepEqual(resolvePage(path), { view: 'redirect', href });
  for (const page of ['0', '02', '1000000']) assert.equal(resolvePage(`/browse/page/${page}.html`).view, 'not-found');
  assert.deepEqual(resolvePage(hiddenWork), { view: 'work', id: 'deepseek202610180003' });
});

test('legacy redirects and creator structured data render over HTTP', async t => {
  const creator = {
    id: 'bilibili-123', uid: '123', name: '样例作者', intro: '收录插画与漫画。',
    avatarUrl: 'https://img.example/avatar.webp', homepage: 'https://space.bilibili.com/123',
    lastSyncedAt: 'invalid', updatedAt: '2026-11-30T10:00:00+08:00',
  };
  const minimal = { id: 'minimal', name: '另一位作者', lastSyncedAt: 'invalid' };
  const upstream = createServer((request, response) => {
    const { pathname } = new URL(request.url!, 'http://localhost');
    if (pathname === '/api/v1/works/deepseek202610180003') {
      response.writeHead(404).end();
      return;
    }
    const profile = pathname === `/api/v1/creators/${creator.id}` ? creator : pathname === '/api/v1/creators/minimal' ? minimal : undefined;
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(profile
      ? { creator: profile, works: [], topics: [], serials: [], videos: [] }
      : { items: [], total: 0 }));
  });
  upstream.listen(0, '127.0.0.1');
  t.after(() => upstream[Symbol.asyncDispose]());
  await once(upstream, 'listening');
  const address = upstream.address();
  assert.ok(address && typeof address === 'object');
  process.env.API_BASE_URL = `http://127.0.0.1:${address.port}`;
  process.env.ASTRO_TELEMETRY_DISABLED = '1';

  const server = await dev({ root: new URL('../', import.meta.url), logLevel: 'silent', devToolbar: { enabled: false }, server: { host: '127.0.0.1', port: 0 } });
  t.after(() => server.stop());
  const get = (path: string) => fetch(`http://127.0.0.1:${server.address.port}${path}`, { redirect: 'manual' });
  for (const [path, href] of [...redirects, ['/works/', '/']]) {
    const response = await get(path);
    assert.equal(response.status, 301, path);
    assert.equal(response.headers.get('location'), href, path);
  }
  assert.equal((await get(hiddenWork)).status, 404);

  const profilePage = async (id: string) => {
    const response = await get(`/creators/${id}`);
    assert.equal(response.status, 200);
    const html = await response.text();
    const script = html.match(/<script[^>]+type="application\/ld\+json"[^>]*>([^<]+)<\/script>/)?.[1];
    assert.ok(script);
    const profile = JSON.parse(script)['@graph'].find((entry: { '@type': string }) => entry['@type'] === 'ProfilePage');
    assert.ok(profile);
    return profile;
  };
  const profile = await profilePage(creator.id);
  assert.match(profile.description, /收录插画与漫画/);
  assert.equal(profile.dateModified, '2026-11-30T02:00:00.000Z');
  assert.deepEqual(profile.mainEntity, {
    '@type': 'Person', name: creator.name, description: profile.description, identifier: creator.uid,
    image: creator.avatarUrl, sameAs: [creator.homepage],
  });
  const minimalProfile = await profilePage(minimal.id);
  assert.equal(minimalProfile.dateModified, undefined);
  assert.deepEqual(minimalProfile.mainEntity, {
    '@type': 'Person', name: minimal.name, description: minimalProfile.description, identifier: minimal.id,
  });
});
