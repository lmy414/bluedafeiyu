import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { dev } from 'astro';
import { newYearGala as gala } from '../src/content/new-year-gala-2027';
import { topicReading } from '../src/content/topic-reading';

test('page headings and preview dialog use distinct heading levels', async t => {
  const work = { id: 'sample-work', slug: 'sample-work', name: '样例作品' };
  const topic = { id: 'sample-topic', name: '', isSerial: true };
  const reader = { topic, totalPages: 2, previous: null, next: null };
  const galaPath = `/events/${gala.id}`;
  const coverSrc = 'https://img.example.com/assets/site/events/new-year-gala-2027.webp';
  const event = {
    id: gala.id, slug: gala.id, status: 'active', startsAt: null, endsAt: null, title: gala.title[0], summary: gala.summary[0],
    i18n: { en: { title: gala.title[1], summary: gala.summary[1] }, ja: { title: gala.title[2], summary: gala.summary[2] } },
    payload: {
      cover: { src: coverSrc, width: gala.width, height: gala.height, alt: gala.alt[0] },
      popup: { ...gala.popup, ctaUrl: galaPath, secondaryUrl: gala.form },
    },
  };
  const nationalDay = { id: 'national-day-2026', slug: 'national-day-2026', status: 'archived', title: '往期设计征集' };
  const payloads: Record<string, unknown> = {
    '/api/v1/works/sample-work': { work },
    '/api/v1/topics/sample-topic': { topic },
    '/api/v1/topics/sample-topic/page/1': { ...reader, pageNumber: 1, work },
    '/api/v1/topics/sample-topic/page/2': { ...reader, pageNumber: 2, work: null },
    '/api/v1/site-meta': {},
    '/api/v1/events': { items: [event, nationalDay], total: 2 },
  };
  const archiveTopics = Object.entries(topicReading).flatMap(([id, entry]) => entry?.name ? [{ id, name: entry.name[0] }] : []);
  const upstream = createServer((request, response) => {
    const { pathname, searchParams } = new URL(request.url!, 'http://localhost');
    const topics = pathname === '/api/v1/topics' ? {
      items: searchParams.get('page') === '2' ? archiveTopics : [{ id: 'morning-night', name: '早安与晚安' }],
      total: 25,
    } : undefined;
    response.writeHead(200, { 'Content-Type': 'application/json' })
      .end(JSON.stringify(topics ?? payloads[pathname] ?? { items: [], total: 0 }));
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

  for (const [prefix, title, heading, alt, popupHeadline] of [
    ['', gala.title[0], '参与方式与交稿时间', gala.alt[0], gala.popup.headline],
    ['/zh-hant', '2027 AI娘拜年祭', '參與方式與交稿時間', '2027 AI娘拜年祭全體 AI 娘新春賀圖', '2027 AI娘拜年祭正式立項'],
    ['/en', gala.title[1], 'How to enter and when to submit', gala.alt[1], gala.popup.i18n.en.headline],
    ['/ja', gala.title[2], '参加方法と提出日程', gala.alt[2], gala.popup.i18n.ja.headline],
  ]) {
    const origin = `http://127.0.0.1:${server.address.port}`;
    const home = await fetch(`${origin}${prefix}/`);
    assert.equal(home.status, 200);
    const homeHtml = await home.text();
    const promo = homeHtml.match(/<dialog\b[^>]*data-event-promo[^>]*>[\s\S]*?<\/dialog>/)?.[0];
    assert.ok(promo);
    assert.match(promo, /event-promo-landscape/);
    assert.match(promo, /data-event-id="new-year-gala-2027"/);
    assert.match(promo, /width="1280" height="853"/);
    assert.ok(promo.includes(popupHeadline));
    assert.ok(promo.includes(`href="${prefix}${galaPath}"`));
    assert.match(homeHtml, /<a[^>]*data-slot="button"[^>]*\btop-live-event\b/);
    assert.match(homeHtml, /rail-event-live[^>]*>[\s\S]*?class="event-live-dot"/);

    const detail = await fetch(`${origin}${prefix}${galaPath}`);
    assert.equal(detail.status, 200);
    const detailHtml = await detail.text();
    assert.deepEqual([...detailHtml.matchAll(/<h1\b[^>]*>([^<]+)<\/h1>/g)].map(match => match[1]), [title]);
    assert.match(detailHtml, /event-feature-landscape/);
    assert.ok(detailHtml.includes(heading));
    assert.ok(detailHtml.includes(`href="${gala.plan}"`));
    assert.ok(detailHtml.includes(`href="${gala.form}"`));
    assert.ok(detailHtml.includes(gala.qq));
    assert.match(detailHtml, /<details class="archive-details event-rules" id="disclaimer"/);
    assert.ok(detailHtml.includes(`property="og:image" content="${coverSrc}"`));
    assert.ok(detailHtml.includes(`property="og:image:alt" content="${alt}"`));
    assert.ok(detailHtml.includes(`rel="canonical" href="${origin}${prefix}${galaPath}"`));
    assert.doesNotMatch(detailHtml, /data-events-page/);
  }

  const origin = `http://127.0.0.1:${server.address.port}`;
  await t.test('topic guides and earlier collections are closed after the topic grid in all locales', async () => {
    for (const [prefix, guideTitle, archiveTitle] of [
      ['', '专题导览', '历史专题'],
      ['/zh-hant', '專題導覽', '歷史專題'],
      ['/en', 'Fan art guides', 'Earlier collections'],
      ['/ja', 'ファンアートガイド', '過去の特集'],
    ]) {
      const path = `${prefix}/topics.html`;
      const response = await fetch(`${origin}${path}`);
      assert.equal(response.status, 200, path);
      const html = await response.text();
      const grid = html.indexOf('class="directory-grid topic-grid"');
      const panels = [...html.matchAll(/(<details class="archive-details topic-panel"[^>]*>)([\s\S]*?)<\/details>/g)];
      assert.ok(grid >= 0, path);
      assert.equal(panels.length, 2, path);
      assert.ok(panels.every(panel => panel.index > grid && !/\sopen\b/.test(panel[1]!)), path);
      const [, , guides] = panels[0]!;
      const [, , archive] = panels[1]!;
      assert.ok(guides!.includes(`<span>${guideTitle}</span>`), path);
      assert.ok(archive!.includes(`<span>${archiveTitle}</span>`), path);
      for (const id of ['gemini-memes', 'deepseek-whale', 'deepseek-girl']) {
        const href = `href="${prefix}/topics/${id}"`;
        assert.ok(guides!.includes(href), path);
        assert.ok(!html.slice(0, grid).includes(href), path);
      }
      assert.ok(!archive!.includes('/topics/morning-night'), path);
      assert.match(html, /<nav class="batch-pagination directory-pagination"/);
      assert.equal(html.match(/<a[^>]+rel="next"[^>]+href="([^"]+)"/)?.[1], `${prefix}/topics?page=2`, path);
    }

    const second = await fetch(`${origin}/topics?page=2`);
    assert.equal(second.status, 200);
    const paginated = await second.text();
    assert.equal([...paginated.matchAll(/<details class="archive-details topic-panel"/g)].length, 1);
    assert.match(paginated, /aria-current="page">2<\/span>/);
  });

  const current = await fetch(`${origin}/events/current`);
  assert.equal(current.status, 200);
  assert.match(await current.text(), /event-list-card event-feature-landscape/);
  const preview = await fetch(`${origin}/?preview-event-popup=national-day-2026`);
  assert.equal(preview.status, 200);
  const portrait = (await preview.text()).match(/<dialog\b[^>]*data-event-id="national-day-2026"[^>]*>/)?.[0];
  assert.ok(portrait);
  assert.match(portrait, /event-promo-with-cover/);
  assert.doesNotMatch(portrait, /event-promo-landscape/);
});
