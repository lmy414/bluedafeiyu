import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { dev } from 'astro';

test('page headings and preview dialog use distinct heading levels', async t => {
  const work = { id: 'sample-work', slug: 'sample-work', name: '样例作品' };
  const topic = { id: 'sample-topic', name: '', isSerial: true };
  const reader = { topic, totalPages: 2, previous: null, next: null };
  const payloads: Record<string, unknown> = {
    '/api/v1/works/sample-work': { work },
    '/api/v1/topics/sample-topic': { topic },
    '/api/v1/topics/sample-topic/page/1': { ...reader, pageNumber: 1, work },
    '/api/v1/topics/sample-topic/page/2': { ...reader, pageNumber: 2, work: null },
    '/api/v1/site-meta': {},
  };
  const upstream = createServer((request, response) => {
    const { pathname } = new URL(request.url!, 'http://localhost');
    response.writeHead(200, { 'Content-Type': 'application/json' })
      .end(JSON.stringify(payloads[pathname] ?? { items: [], total: 0 }));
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

  for (const [path, heading] of [
    ['/works/sample-work.html', work.name],
    ['/topics/sample-topic', topic.id],
    ['/topics/sample-topic/page/1', work.name],
    ['/?sort=oldest', '图库'],
    ['/topics/sample-topic/page/2', topic.id],
  ]) {
    const response = await fetch(`http://127.0.0.1:${server.address.port}${path}`);
    assert.equal(response.status, 200, path);
    const html = await response.text();
    const headings = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)];
    assert.deepEqual(headings.map(match => match[1]!.replace(/<[^>]*>/g, '').trim()), [heading], path);
    const dialog = html.match(/<dialog\b[^>]*aria-labelledby="preview-title"[^>]*>([\s\S]*?)<\/dialog>/)?.[1];
    assert.ok(dialog, path);
    assert.doesNotMatch(dialog, /<h1\b/);
    assert.match(dialog, /<h2\b[^>]*id="preview-title"[^>]*data-view-title[^>]*>看图台<\/h2>/);
  }
});
