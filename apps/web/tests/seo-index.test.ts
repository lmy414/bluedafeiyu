import assert from 'node:assert/strict';
import test from 'node:test';
import type { Topic } from '../src/lib/api.js';
import { parseLocale } from '../src/lib/i18n.js';
import { seoResponse } from '../src/lib/seo.js';
import {
  creatorNoindex,
  creatorPageOutOfRange,
  directoryNoindex,
  galleryNoindex,
  listingPageOutOfRange,
  pageIndexMetadata,
  topicNoindex,
  topicPageOutOfRange,
} from '../src/lib/seo-index.js';
import { pageNumber } from '../src/lib/site.js';

const site = 'https://gallery.example';
const empty = { items: [], unavailable: false };
const unavailable = { items: [], unavailable: true };
const populated = { items: [{ id: 'example' }], unavailable: false };
const gallery = { listing: empty, page: 1, selectedCharacters: [] };
const requestUrl = (query = '') => new URL(`/?${query}`, site);

// The Node test runner does not provide Astro's import.meta.env.
process.env.PUBLIC_SITE_URL = site;

test('robots.txt disallows search and filter parameter paths across locales', async () => {
  const reply = await seoResponse('zh', '/robots.txt', new URL('/robots.txt', site));
  assert.equal(reply?.status, 200);
  const lines = (await reply!.text()).trimEnd().split('\n');
  assert.equal(lines[0], 'User-agent: *');
  assert.ok(lines.includes('Disallow: /search'));
  assert.ok(lines.includes('Disallow: /*/search'));
  assert.ok(lines.includes('Disallow: /*?*tag='));
  assert.ok(lines.includes('Disallow: /*?*sort='));
  assert.ok(lines.includes('Disallow: /*?*creation='));
  assert.ok(lines.includes('Disallow: /*?*character='));
});

test('localized canonical and alternate URLs use the clean path', () => {
  const request = new URL('/en/categories/meme?page=1&sort=newest&tracking=example', site);
  const { locale, path } = parseLocale(request.pathname);
  assert.deepEqual(pageIndexMetadata(site, locale, path), {
    canonical: `${site}/en/categories/meme`,
    noindex: false,
    alternates: [
      { hreflang: 'zh-CN', href: `${site}/categories/meme` },
      { hreflang: 'zh-Hant', href: `${site}/zh-hant/categories/meme` },
      { hreflang: 'en', href: `${site}/en/categories/meme` },
      { hreflang: 'ja', href: `${site}/ja/categories/meme` },
      { hreflang: 'x-default', href: `${site}/categories/meme` },
    ],
  });
});

test('filtered, paginated, search and preview requests keep canonical URLs and omit alternates', () => {
  const scenarios = [
    ['/en/?tag=foo&character=bar&creation=non-ai&sort=oldest', '/en/', true],
    ['/ja/characters/bar?category=meme', '/ja/characters/bar', true],
    ['/zh-hant/search?q=foo', '/zh-hant/search', true],
    ['/videos?creator=foo&q=bar&page=2', '/videos', true],
    ['/en/topics/foo?page=2', '/en/topics/foo', true],
    ['/ja/creators/foo?workPage=2&page=3', '/ja/creators/foo', true],
    ['/en/?preview-event-popup', '/en/', false],
    ['/events?preview-event-popup=opaque', '/events', false],
  ] as const;
  for (const [url, cleanPath, noindex] of scenarios) {
    const request = new URL(url, site);
    const { locale, path } = parseLocale(request.pathname);
    assert.deepEqual(
      pageIndexMetadata(site, locale, path, noindex, request.searchParams.get('preview-event-popup')),
      {
        canonical: `${site}${cleanPath}`,
        noindex: true,
        alternates: [],
      },
      url,
    );
  }
});

test('gallery leaves base views and inactive filters indexable', () => {
  for (const path of ['/', '/gifs', '/categories/meme', '/characters/bar']) {
    assert.equal(
      galleryNoindex(gallery, requestUrl(), false, path.startsWith('/characters/') ? 'bar' : undefined),
      false,
      path,
    );
  }
  const url = requestUrl('sort=newest&creation=all&tag=&q=&page=1');
  assert.equal(galleryNoindex({ ...gallery, q: '', tag: '', creation: 'all' }, url, false), false);
  assert.equal(galleryNoindex(gallery, requestUrl('sort='), false), false);
});

test('gallery excludes search, unavailable results and each active filter', () => {
  const blank = requestUrl();
  assert.equal(galleryNoindex(gallery, blank, true), true);
  for (const data of [
    { ...gallery, listing: unavailable },
    { ...gallery, q: 'foo' },
    { ...gallery, tag: 'foo' },
    { ...gallery, selectedCharacters: ['bar'] },
    { ...gallery, creation: 'non-ai' },
    { ...gallery, page: 2 },
  ]) {
    assert.equal(galleryNoindex(data, blank, false), true, JSON.stringify(data));
  }
  for (const sort of ['oldest', 'popular', 'downloads', 'unknown']) {
    assert.equal(galleryNoindex(gallery, requestUrl(`sort=${sort}`), false), true, sort);
  }
  assert.equal(galleryNoindex(gallery, requestUrl('category=meme'), false, 'bar'), true);
  assert.equal(galleryNoindex(gallery, requestUrl('category='), false, 'bar'), true);
});

test('an empty first page of gallery filters stays available with noindex and a clean canonical', () => {
  const url = requestUrl('tag=foo&character=bar');
  const noindex = galleryNoindex({ ...gallery, tag: 'foo', selectedCharacters: ['bar'] }, url, false);
  assert.equal(listingPageOutOfRange(gallery.page, empty), false);
  assert.deepEqual(pageIndexMetadata(site, 'zh', '/', noindex), {
    canonical: `${site}/`,
    noindex: true,
    alternates: [],
  });
});

test('Gemini pagination reverts to noindex, clean canonical and empty alternates on page 2+', () => {
  for (const path of ['/characters/gemini', '/characters/gemini/illustration']) {
    const firstUrl = requestUrl('');
    const firstNoindex = galleryNoindex({ ...gallery, listing: populated, page: 1 }, firstUrl, false, 'gemini');
    assert.equal(firstNoindex, false);
    assert.deepEqual(pageIndexMetadata(site, 'ja', path, firstNoindex, null), {
      canonical: `${site}/ja${path}`,
      noindex: false,
      alternates: [
        { hreflang: 'zh-CN', href: `${site}${path}` },
        { hreflang: 'zh-Hant', href: `${site}/zh-hant${path}` },
        { hreflang: 'en', href: `${site}/en${path}` },
        { hreflang: 'ja', href: `${site}/ja${path}` },
        { hreflang: 'x-default', href: `${site}${path}` },
      ],
    });
    for (const query of ['page=2', 'page=4']) {
      const url = requestUrl(query);
      const page = pageNumber(url.searchParams.get('page'));
      const noindex = galleryNoindex({ ...gallery, listing: populated, page }, url, false, 'gemini');
      assert.equal(noindex, true);
      assert.deepEqual(pageIndexMetadata(site, 'ja', path, noindex, null), {
        canonical: `${site}/ja${path}`,
        noindex: true,
        alternates: [],
      });
    }
  }
});

test('gallery excludes malformed, filtered, empty and degraded Gemini pages consistently', () => {
  const path = '/characters/gemini';
  for (const query of [
    'page=2',
    'tag=foo&page=2',
    'page=2&sort=newest',
    'page=2&sort=oldest',
    'page=2&category=meme',
    'page=2&character=gpt',
    'page=2&creation=non-ai',
    'page=2&preview-event-popup',
  ]) {
    const url = requestUrl(query);
    const page = pageNumber(url.searchParams.get('page'));
    const noindex = galleryNoindex({ ...gallery, listing: populated, page }, url, false, 'gemini');
    assert.deepEqual(
      pageIndexMetadata(site, 'en', path, noindex, null),
      {
        canonical: `${site}/en${path}`,
        noindex: true,
        alternates: [],
      },
      query,
    );
  }
  const second = { ...gallery, listing: populated, page: 2 };
  const url = requestUrl('page=2');
  for (const id of ['gpt', 'qwen', 'gemini']) assert.equal(galleryNoindex(second, url, false, id), true);
  assert.equal(galleryNoindex({ ...second, listing: unavailable }, url, false, 'gemini'), true);
});

test('directory excludes unavailable, filtered, sorted and later pages', () => {
  const blank = new URLSearchParams();
  assert.equal(directoryNoindex(1, blank, empty), false);
  assert.equal(directoryNoindex(1, blank), false);
  assert.equal(directoryNoindex(1, blank, unavailable), true);
  assert.equal(directoryNoindex(2, blank, populated), true);
  assert.equal(directoryNoindex(1, new URLSearchParams('creator=&q=&sort='), empty), false);
  for (const query of ['creator=bar', 'q=foo', 'sort=newest', 'sort=oldest']) {
    assert.equal(directoryNoindex(1, new URLSearchParams(query), empty), true, query);
  }
});

test('gallery and directory return an out-of-range decision only for available empty later pages', () => {
  const laterPage = pageNumber('999');
  assert.equal(listingPageOutOfRange(laterPage, empty), true);
  assert.equal(listingPageOutOfRange(laterPage, unavailable), false);
  assert.equal(listingPageOutOfRange(laterPage, populated), false);
  assert.equal(listingPageOutOfRange(laterPage), false);
  for (const query of [null, '1', '0', '-1', '2.5', '100001']) {
    assert.equal(listingPageOutOfRange(pageNumber(query), empty), false, String(query));
  }
});

test('topic collections exclude pagination and stop at the final work while readers ignore the query', () => {
  const works = Array.from({ length: 25 }, (_, index) => {
    const id = `work-${index + 1}`;
    return { work: { id, slug: id, name: id } };
  });
  const topic: Topic = { id: 'collection', name: 'Collection', works };
  const fullFirstPage = { ...topic, works: works.slice(0, 24) };
  assert.equal(topicNoindex(false, 1), false);
  assert.equal(topicNoindex(false, 2), true);
  assert.equal(topicNoindex(true, 999), false);
  assert.equal(topicPageOutOfRange(topic, false, 2), false);
  assert.equal(topicPageOutOfRange(fullFirstPage, false, 2), true);
  assert.equal(topicPageOutOfRange(topic, false, 3), true);
  assert.equal(topicPageOutOfRange({ ...topic, works: [] }, false, 1), false);
  assert.equal(topicPageOutOfRange(topic, true, 999), false);
  assert.equal(topicPageOutOfRange(undefined, false, 999), false);
});

test('creator work and video pagination each suppress indexing and can independently run out of range', () => {
  assert.equal(creatorNoindex(1, 1), false);
  assert.equal(creatorNoindex(2, 1), true);
  assert.equal(creatorNoindex(1, 2), true);
  assert.equal(creatorPageOutOfRange(1, 1, 0, empty), false);
  assert.equal(creatorPageOutOfRange(2, 1, 24, populated), true);
  assert.equal(creatorPageOutOfRange(2, 1, 25, empty), false);
  assert.equal(creatorPageOutOfRange(1, 999, 25, empty), true);
  assert.equal(creatorPageOutOfRange(2, 2, 25, populated), false);
  assert.equal(creatorPageOutOfRange(1, 999, 25, unavailable), false);
  assert.equal(creatorPageOutOfRange(1, 999, 25), false);
});
