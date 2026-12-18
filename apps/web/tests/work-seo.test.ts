import assert from 'node:assert/strict';
import test from 'node:test';
import type { Character, Work } from '../src/lib/api.js';
import { locales, prepareLocale, tr, type Locale } from '../src/lib/i18n.js';
import { workSeo } from '../src/lib/work-seo.js';

const origin = 'https://gallery.example';
const limits = { zh: [70, 120], 'zh-hant': [70, 120], en: [135, 165], ja: [70, 130] } as const;
const untranslated = /蓝色大肥鱼|其他AI娘|AI娘群像|多角色同框|这张插画/u;
const deepseek: Character = { id: 'deepseek', name: 'DeepSeek孃', aliases: ['蓝色大肥鱼', '鲸鱼娘', '这图ちゃん'] };
const other: Character = { id: 'other', name: '其他角色', aliases: ['AI娘化', '其他AI娘', 'AI娘群像', '多角色同框'] };
const owner: Character = { id: 'owner-picks', name: '站长自用' };
const siri: Work = {
  id: 'siri',
  slug: 'siri-design-sheet',
  name: 'Siri 设定稿',
  categoryId: 'setting',
  primaryCharacterId: other.id,
  description: '这张插画展示了角色的服装和配色。',
  tags: ['AI娘群像', '多角色同框'],
  i18n: {
    en: { name: 'Siri reference', description: 'The sheet compares two outfits.' },
    ja: { name: 'Siriの資料', description: '二種類の衣装を比べた設定資料です。' },
  },
};

function checkMetadata(
  locale: Locale,
  seo: { title: string; description: string; image: { about: { alternateName: string[] }[] } },
) {
  const [minimum, maximum] = limits[locale];
  const length = Array.from(seo.description).length;
  assert.ok(length >= minimum && length <= maximum, `${locale} (${length}): ${seo.description}`);
  assert.ok(Array.from(seo.title).length <= 60, seo.title);
  assert.ok(seo.title.endsWith(` | ${tr(locale, 'site')}`), seo.title);
  for (const text of [seo.title, seo.description]) {
    assert.equal(text.trim(), text);
    assert.doesNotMatch(text, /\b(?:undefined|null)\b|[\r\n]| {2,}|[.!?。！？…](?:\s*[.!?。！？…])/u);
  }
  if (locale === 'en' || locale === 'ja') {
    assert.doesNotMatch(
      [seo.title, seo.description, ...seo.image.about.flatMap((role) => role.alternateName)].join(' '),
      untranslated,
    );
  }
  if (locale === 'en') assert.doesNotMatch(`${seo.title} ${seo.description}`, /\p{Script=Han}/u);
  if (locale === 'zh-hant')
    assert.doesNotMatch(`${seo.title} ${seo.description} ${JSON.stringify(seo.image.about)}`, /孃/u);
}

test('Japanese DeepSeek work uses the localized whale girl alias in the title and ImageObject', () => {
  const work: Work = {
    id: 'deepseek-work',
    slug: 'deepseek202609150080',
    name: '鲸鱼娘的雨天',
    categoryId: 'meme',
    primaryCharacterId: deepseek.id,
    tags: ['这张插画', '鲸鱼娘'],
    description: '这张插画描绘雨天。',
    i18n: { ja: { name: '雨の日', description: '雨の中で傘を差しています。' } },
  };
  const seo = workSeo('ja', work, origin, [deepseek]);
  checkMetadata('ja', seo);
  assert.match(seo.title, /雨の日.*DeepSeek Chanのスタンプ.*クジラの少女/u);
  assert.match(seo.description, /雨の中で傘を差しています。/u);
  assert.deepEqual(seo.image.about, [{ '@type': 'Thing', name: 'DeepSeek Chan', alternateName: ['クジラの少女'] }]);
});

test('collection labels do not replace real characters or artwork genres', () => {
  const seo = workSeo('en', siri, origin, [other]);
  checkMetadata('en', seo);
  assert.equal(seo.title, 'Siri reference · design sheet | DeepSeek Chan');
  assert.match(seo.description, /The sheet compares two outfits\./u);
  assert.doesNotMatch(seo.description, /Other Characters|AI娘化/u);
  assert.deepEqual(seo.image.about, [{ '@type': 'Thing', name: 'Other Characters', alternateName: [] }]);

  for (const collection of [other, owner]) {
    const work = { ...siri, primaryCharacterId: collection.id, characterIds: [collection.id, deepseek.id] };
    const combination = workSeo('en', work, origin, [collection, deepseek]);
    assert.match(combination.title, /DeepSeek Chan design sheet/u);
    assert.match(combination.description, /featuring DeepSeek Chan/u);
    assert.doesNotMatch(combination.title, /Other Characters|Owner's Picks/u);
    assert.equal(combination.image.about.length, 2);
  }
  assert.equal(workSeo('en', { ...siri, primaryCharacterId: owner.id }, origin, [owner]).title, seo.title);
});

test('SEO title qualifiers use supported scripts and leave image keywords accurate', () => {
  const work: Work = {
    ...siri,
    tags: ['设定稿', '其他AI娘', 'Palette'],
    i18n: {
      en: { name: 'Siri', tags: ['其他AI娘', '', 'Palette'] },
      ja: { name: 'Siri', tags: ['蓝色大肥鱼の衣装', '衣装メモ', 'Palette'] },
    },
  };
  const en = workSeo('en', work, origin, [other]);
  const ja = workSeo('ja', work, origin, [other]);
  assert.match(en.title, / - Palette \|/u);
  assert.doesNotMatch(en.title, /其他AI娘/u);
  assert.match(ja.title, / - 衣装メモ \|/u);
  assert.doesNotMatch(ja.title, /蓝色大肥鱼/u);
  assert.equal(ja.image.keywords, '蓝色大肥鱼の衣装, 衣装メモ, Palette');
});

test('missing or unsuitable EN and JA metadata does not fall back to untranslated Chinese', () => {
  const work: Work = {
    ...siri,
    name: '这张插画',
    seoDescription: '这张插画展示配色。',
    commentary: '其他AI娘',
    i18n: {
      en: { description: 'A draft of 其他AI娘' },
      ja: { seoDescription: '其他AI娘', description: '这张插画の資料です。' },
    },
  };
  for (const locale of ['en', 'ja'] as const) {
    const seo = workSeo(locale, work, origin, [other]);
    checkMetadata(locale, seo);
    assert.doesNotMatch(`${seo.image.caption} ${seo.image.description}`, untranslated);
  }
});

const details = {
  seoDescription: [
    '专用摘要介绍画面构图。',
    'Editorial copy introduces the composition.',
    '専用の要約では構図を紹介します。',
  ],
  description: [
    '记录说明介绍配色。',
    'The recorded caption describes the palette.',
    '画像の説明では配色を紹介します。',
  ],
  commentary: ['作者补充了背景。', 'The commentary describes the scene.', 'コメントでは背景を紹介します。'],
} as const;

test('all locales bound titles and descriptions with long, short, repeated or missing copy', async () => {
  await prepareLocale('zh-hant');
  const catalog = [
    { ...deepseek, aliases: [...deepseek.aliases!, ...Array.from({ length: 40 }, (_, index) => `别名 ${index}`)] },
  ];
  for (const locale of locales) {
    for (const categoryId of ['meme', 'illustration', 'setting', 'comic', 'standing', 'other']) {
      for (const name of ['X', 'Short name', 'A longer work name with an extra phrase repeated '.repeat(7)]) {
        const work = {
          ...siri,
          name,
          categoryId,
          primaryCharacterId: deepseek.id,
          description: '',
          tags: siri.tags,
          i18n: undefined,
        };
        for (const roles of [catalog, [other]]) {
          const primaryCharacterId = roles[0]!.id;
          checkMetadata(locale, workSeo(locale, { ...work, primaryCharacterId }, origin, roles));
        }
      }
    }
    for (const [key, fragments] of Object.entries(details)) {
      const [zh, en, ja] = fragments;
      for (const repeated of [1, 50]) {
        const work = {
          ...siri,
          primaryCharacterId: deepseek.id,
          description: '',
          [key]: `${zh.repeat(repeated)}。`,
          i18n: {
            en: { name: 'Rainy day', [key]: `${`${en} `.repeat(repeated).trim()}.` },
            ja: { name: '雨の日', [key]: `${ja.repeat(repeated)}。` },
          },
        };
        const seo = workSeo(locale, work, origin, catalog);
        checkMetadata(locale, seo);
        const expected = {
          zh: zh.slice(0, 4),
          'zh-hant': key === 'seoDescription' ? '專用摘要' : key === 'description' ? '記錄說明' : '作者補充',
          en: en.split(' ').slice(0, 2).join(' '),
          ja: ja.slice(0, 4),
        };
        assert.ok(seo.description.includes(expected[locale]), `${locale} ${key}: ${seo.description}`);
        assert.doesNotMatch(seo.description, /别名|別名|AI娘群像/u);
      }
    }
  }
});

test('ImageObject keeps the full image caption separate from editorial notes and concise alt text', () => {
  const recorded = 'The original photograph shows the gradients of the blue panels. '.repeat(12).trim();
  const commentary = 'The artist annotated the second panel.';
  const work: Work = {
    ...siri,
    updatedAt: '2026-11-30',
    publishedAt: '2026-11-29',
    tags: ['outfit'],
    i18n: {
      en: {
        name: 'Siri reference',
        seoDescription: 'An editorial image summary.',
        description: recorded,
        commentary,
        tags: ['Outfit'],
      },
    },
    image: {
      originalUrl: 'https://images.example/siri.png',
      thumbnailUrl: 'https://images.example/thumb.webp',
      width: 800,
      height: 600,
      format: 'png',
      bytes: 1234,
    },
    license: { type: 'cc0', url: 'https://creativecommons.org/publicdomain/zero/1.0/' },
  };
  const { description, image, alt } = workSeo('en', work, origin, [other]);
  assert.match(description, /An editorial image summary\./u);
  assert.doesNotMatch(description, /gradients|annotated/u);
  assert.equal(image.description, recorded);
  assert.equal(image.caption, recorded);
  assert.ok(alt.length <= 160 && alt.startsWith('The original photograph'));
  assert.doesNotMatch(alt, /Siri reference|annotated|editorial/);
  assert.equal(image['@id'], `${origin}/en/works/siri-design-sheet.html#image`);
  assert.equal(image.contentUrl, work.image?.originalUrl);
  assert.equal(image.thumbnailUrl, work.image?.thumbnailUrl);
  assert.equal(image.license, 'https://creativecommons.org/publicdomain/zero/1.0/');
  assert.equal(image.encodingFormat, 'image/png');
  assert.equal(image.contentSize, '1234 B');
  assert.equal(image.datePublished, '2026-11-29');
  assert.equal(image.dateModified, '2026-11-30');
  assert.equal(image.keywords, 'Outfit');
  assert.equal(image.inLanguage, 'en');
});

test('image credits and sources never stand in for an unknown artist or a license', () => {
  const work: Work = {
    ...siri,
    author: null,
    attribution: { name: 'Community credit', explicit: true },
    source: { type: 'web', url: 'https://example.org/post' },
    license: { type: 'unknown', url: `${origin}/about.html#license-unknown` },
  };
  const { image, alt } = workSeo('ja', work, origin, [other]);
  assert.equal(alt, '二種類の衣装を比べた設定資料です。');
  assert.equal(image.creditText, 'Community credit');
  assert.equal(image.creator, undefined);
  assert.equal(image.license, undefined);
  assert.ok(!('acquireLicensePage' in image));
  const anonymous = workSeo(
    'en',
    {
      ...work,
      author: 'unknown',
      attribution: { explicit: true, name: null },
      submitter: { name: 'Uploader' },
      i18n: undefined,
      license: { type: 'unknown', url: 'https://example.org/post' },
    },
    origin,
    [other],
  );
  assert.equal(anonymous.image.creditText, undefined);
  assert.equal(anonymous.image.creator, undefined);
  assert.equal(anonymous.image.license, undefined);
  assert.doesNotMatch(`${anonymous.image.name} ${anonymous.alt}`, /[\p{Script=Han}]/u);
  const signed = workSeo('en', { ...work, author: 'Artist', license: { type: 'author-permission' } }, origin, [other]);
  assert.deepEqual(signed.image.creator, { '@type': 'Person', name: 'Artist' });
  assert.equal(signed.image.creditText, 'Community credit');
  assert.equal(signed.image.license, undefined);
});
