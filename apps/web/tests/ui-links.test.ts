import assert from 'node:assert/strict';
import test from 'node:test';
import { characterQuery, parseCharacters } from '../src/lib/character-filter';
import { localizedText, locales, prepareLocale } from '../src/lib/i18n';
import { workView } from '../src/lib/work-view';

test('gallery links preserve role order, unique values and unrelated URL encoding', () => {
  const query = new URLSearchParams('q=a%2Cb&character=claude&character=claude,deepseek');
  assert.equal(characterQuery(query), '?q=a%2Cb&character=claude,deepseek');
  assert.equal(characterQuery(query, []), '?q=a%2Cb');
  assert.equal(query.getAll('character').length, 2);
  const ids = Array.from({ length: 13 }, (_, index) => 'role-' + index);
  assert.deepEqual(parseCharacters(new URLSearchParams({ character: ids.join(',') })), ids.slice(0, 12));
});

test('work detail deep links preserve the locale and all associated characters', async () => {
  const work = { id: 'fixed-id', name: '三视图', slug: 'stable-slug', primaryCharacterId: 'deepseek', characterIds: ['claude', 'deepseek'], categoryId: 'setting' };
  for (const locale of locales) {
    await prepareLocale(locale);
    const prefix = locale === 'zh' ? '' : '/' + locale;
    const view = workView(locale, { work, topics: [], recommendations: [] });
    assert.equal(view.href, prefix + '/works/stable-slug.html');
    assert.deepEqual(view.links.category.map(x => x.href), [
      prefix + '/categories/setting', prefix + '/characters/deepseek/setting', prefix + '/characters/claude/setting',
    ]);
  }
  assert.equal(localizedText('zh-hant', '三视图'), '三視圖');
});

test('nested taxonomy records share category links and skip unknown routes', () => {
  const work = { id: 'example', name: '样例', slug: 'example', character: { id: 'deepseek', name: 'DeepSeek娘' } };
  const detail = (id: string) => workView('zh', {
    work: { ...work, category: { id, name: '梗图' } }, topics: [], recommendations: [],
  });
  const known = detail('meme');
  assert.equal(known.characterHref, '/characters/deepseek');
  assert.deepEqual(known.links.category.map(entry => entry.href), ['/categories/meme', '/characters/deepseek/meme']);
  assert.deepEqual(detail('unknown').links.category, []);
});

test('serial works link to the original reader page and skip gallery-only role categories', () => {
  const work = { id: 'part', name: '样例', slug: 'page-five', primaryCharacterId: 'mimo', categoryId: 'comic' };
  const topic = { id: 'serial', name: '连载', isSerial: true, pages: [
    { pageNumber: 2, workId: 'other' }, { pageNumber: 5, workId: work.id },
  ] };
  for (const locale of locales) {
    const prefix = locale === 'zh' ? '' : '/' + locale;
    const view = workView(locale, { work, topics: [topic], recommendations: [] });
    assert.deepEqual(view.links.category.map(x => x.href), [prefix + '/categories/comic']);
    assert.deepEqual(view.links.characters.map(x => x.href), [prefix + '/characters/mimo']);
    assert.deepEqual(view.links.topics.map(x => x.href), [prefix + '/topics/serial', prefix + '/topics/serial/page/5']);
    const cover = workView(locale, { work: { ...work, id: 'cover' }, topics: [topic], recommendations: [] });
    assert.deepEqual(cover.links.topics.map(x => x.href), [prefix + '/topics/serial']);
    assert.equal(cover.links.category.length, 1);
  }
});
