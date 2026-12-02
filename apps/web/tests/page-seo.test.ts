import assert from 'node:assert/strict';
import test from 'node:test';
import { copy, locales, prepareLocale, tr, type Locale } from '../src/lib/i18n.js';
import {
  changelogSeoDescription, communitySeoDescription, creatorSeoDescription, creatorsSeoDescription,
  directorySeoDescription, eventSeoDescription, eventsSeoDescription, gallerySeoDescription,
  linksSeoDescription, topicSeoDescription,
} from '../src/lib/page-seo.js';

const limits = { zh: [70, 120], 'zh-hant': [70, 120], en: [135, 165], ja: [70, 130] } as const;

function check(locale: Locale, text: string, label: string) {
  const [min, max] = limits[locale];
  const count = Array.from(text).length;
  assert.ok(count >= min && count <= max, `${locale} ${label} (${count}): ${text}`);
  assert.equal(text.trim(), text);
  assert.ok(text.includes(tr(locale, 'site')), `${locale} ${label}: missing site name`);
  assert.doesNotMatch(text, /undefined|null|NaN|\{[^}]*\}|%s|\[object Object\]| {2,}|\r|\n/u);
  assert.doesNotMatch(text, /(?:。。|\.\.|…[。.]|。…)/u);
}

for (const locale of locales) {
  test(`${locale} directory and static descriptions cover live counts and missing totals`, async () => {
    await prepareLocale(locale);
    const pages = {
      fallback: tr(locale, 'seoLead'),
      changelog: changelogSeoDescription(locale),
      community: communitySeoDescription(locale),
      events: eventsSeoDescription(locale, 'all'),
      currentEvents: eventsSeoDescription(locale, 'current'),
    };
    for (const [label, text] of Object.entries(pages)) check(locale, text, label);
    assert.notEqual(pages.fallback, tr(locale, 'lead'));
    assert.match(pages.community, /Discord.*QQ.*(?:微信|WeChat).*ZIP/u);
    for (const total of [undefined, 0, 1, 37, 2444]) {
      const directories = {
        characters: directorySeoDescription(locale, 'characters', total),
        topics: directorySeoDescription(locale, 'topics', total),
        serials: directorySeoDescription(locale, 'serials', total),
        videos: directorySeoDescription(locale, 'videos', total),
        creators: creatorsSeoDescription(locale, total),
        pastEvents: eventsSeoDescription(locale, 'archive', total),
        projects: linksSeoDescription(locale, true, total),
        friends: linksSeoDescription(locale, false, total),
        ...Object.fromEntries((['gifs', 'categories', 'gallery', 'meme', 'illustration', 'setting', 'comic', 'standing', 'other'] as const)
          .map((key, index) => [key, gallerySeoDescription(locale, tr(locale, key), total, index >= 3)])),
      };
      for (const [label, text] of Object.entries(directories)) {
        check(locale, text, `${label} (${total})`);
        if (total !== undefined) assert.ok(text.includes(new Intl.NumberFormat('en').format(total)), `${locale} ${label}: missing total`);
      }
      assert.equal(new Set(Object.values(directories)).size, Object.keys(directories).length);
    }
  });

  test(`${locale} creator descriptions handle missing text, short and long intros, and mixed media`, async () => {
    await prepareLocale(locale);
    const short = copy(locale, ['擅长绘制漫画', 'Draws comics.', '漫画を描きます。']);
    const long = copy(locale, [
      '喜欢用图画讲述角色之间的日常故事，平时会把在不同平台连载的图文整理到一起。最近在研究怎样用构图和配色表现同一角色在不同故事里的心情变化，还想把练习过程记录下来与读者分享。',
      'I draw slice-of-life comics and collect the illustrated stories I post across several platforms. Lately I have been experimenting with composition and color to show how the same character feels in different scenes.',
      'キャラクターの日常を漫画にして、さまざまな場所で公開した作品をまとめています。最近は場面ごとに変わる登場人物の気持ちを、構図や配色でどう伝えられるか考えながら描いています。',
    ]);
    const name = copy(locale, ['纸灯', 'Paper Lantern', '紙灯']);
    const scenarios = [
      [undefined, {}], ['', { works: 0 }], [' \n\t ', { videos: 1 }],
      ['', { serials: 1 }], ['', { works: 1 }],
      [short, { videos: 17 }], [long, { works: 83, collections: 1, serials: 2, videos: 5 }],
      [name, { works: 4 }], [short, { works: 1, collections: 1, serials: 1, videos: 1 }],
    ] as const;
    for (const [intro, counts] of scenarios) {
      const text = creatorSeoDescription(locale, name, intro, counts);
      check(locale, text, 'creator');
      assert.equal(text.split(name).length, 2);
      for (const count of Object.values(counts)) if (count > 0) assert.ok(text.includes(String(count)));
      if (intro === short) assert.ok(text.includes(short), text);
      if (intro === long) assert.ok(text.includes(Array.from(long).slice(0, 7).join('')), text);
    }
    const duplicate = creatorSeoDescription(locale, name, name, {});
    assert.equal(duplicate, creatorSeoDescription(locale, name, '', {}));
    check(locale, creatorSeoDescription(locale, '  ', undefined, {}), 'blank name');
    check(locale, creatorSeoDescription(locale, 'ADK', '', { serials: 1 }), 'serial-only creator');
  });

  test(`${locale} collections, serial covers and reader pages have bounded, distinct descriptions`, async () => {
    await prepareLocale(locale);
    const name = copy(locale, ['伊甸之罪盛开', 'Eden’s Sins Bloom', 'エデンに咲く罪']);
    const summary = copy(locale, ['她在学院里发现一个秘密。', 'She discovers a secret at the academy.', '学院で一つの秘密に出会います。']);
    const author = 'ADK';
    const first = topicSeoDescription(locale, { name, summary, total: 32, readerPage: 1, serial: true });
    const second = topicSeoDescription(locale, { name, summary, total: 32, readerPage: 2, serial: true });
    const cover = topicSeoDescription(locale, { name, summary, author, total: 32, serial: true });
    const collection = topicSeoDescription(locale, { name, author, total: 12, zip: true });
    const missing = topicSeoDescription(locale, { name, total: 32, readerPage: 3, serial: true, missing: true });
    const guide = topicSeoDescription(locale, { name, summary, total: 12, guide: true });
    for (const [label, text] of Object.entries({ first, second, cover, collection, missing, guide })) {
      check(locale, text, label);
      assert.ok(text.includes(name));
    }
    assert.equal(new Set([first, second, cover, collection, missing, guide]).size, 6);
    assert.match(first, /1.*32/u);
    assert.match(second, /2.*32/u);
    assert.ok(first.includes(summary));
    assert.ok(second.includes(summary));
    assert.ok(cover.includes(author));
    assert.match(collection, /ADK.*12.*ZIP/u);
    assert.doesNotMatch(cover, /ZIP/u);
    assert.doesNotMatch(guide, /ZIP/u);
    check(locale, topicSeoDescription(locale, { name: '', serial: true }), 'missing serial data');
    check(locale, topicSeoDescription(locale, { name: '', summary: '' }), 'missing collection data');
    check(locale, topicSeoDescription(locale, { name: 'X', summary: '', readerPage: 1 }), 'missing reader total');
    check(locale, topicSeoDescription(locale, { name: 'X', summary: '', readerPage: 1, missing: true }), 'missing reader total and page');
  });

  test(`${locale} event details add appropriate context to short or empty summaries`, async () => {
    await prepareLocale(locale);
    const name = copy(locale, ['同人网站设计征集', 'Fan Site Design Call', 'ファンサイトのデザイン募集']);
    const short = copy(locale, ['用设计表达创意。', 'Share a design idea.', 'デザインの案を募集します。']);
    const active = eventSeoDescription(locale, name, short, false, false);
    const archive = eventSeoDescription(locale, name, short, true, true);
    const blank = eventSeoDescription(locale, name, '   ', true, false);
    for (const [label, text] of Object.entries({ active, archive, blank })) {
      check(locale, text, label);
      assert.equal(text.split(name).length, 2);
    }
    assert.ok(active.includes(short));
    assert.ok(archive.includes(short));
    assert.notEqual(active, archive);
    assert.equal(blank, eventSeoDescription(locale, name, name, true, false));
  });
}
