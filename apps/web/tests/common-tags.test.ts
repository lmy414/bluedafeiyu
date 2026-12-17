import assert from 'node:assert/strict';
import test from 'node:test';
import { commonTagLinks } from '../src/lib/common-tags';
import { workView } from '../src/lib/work-view';

test('common labels count once per work, rank stably and keep the first exact tag when translations overlap', () => {
  const works = [
    {
      id: 'a',
      slug: 'a',
      name: 'A',
      tags: ['甲', '乙', '丙', '丁', '戊', '己'],
      i18n: { en: { tags: ['A', 'B', 'B'] } },
    },
    { id: 'b', slug: 'b', name: 'B', tags: ['丁', '己', '丙'], i18n: { en: { tags: ['D', '己', 'B'] } } },
    { id: 'c', slug: 'c', name: 'C', tags: ['己'] },
  ];
  const links = commonTagLinks('en', works, 'gpt', new URLSearchParams('character=deepseek,gpt&page=2'));
  assert.deepEqual(
    links.map(({ label }) => label),
    ['己', 'B', 'A', '丁'],
  );
  assert.deepEqual(
    links.map(({ href }) => new URL(href, 'http://localhost').searchParams.get('tag')),
    ['己', '乙', '甲', '丁'],
  );
  assert.equal(links[1]?.href, '/en/?tag=%E4%B9%99&character=gpt,deepseek');
});

test('common tags and details agree on partial translations and encoded filter values', () => {
  const work = {
    id: 'a',
    slug: 'a',
    name: 'A',
    tags: ['蓝鲸 + & #1', '未翻译'],
    i18n: { ja: { tags: ['シロナガスクジラ'] } },
  };
  const links = commonTagLinks('ja', [work], 'deepseek', new URLSearchParams());
  const detail = workView('ja', { work, recommendations: [], topics: [] });
  assert.deepEqual(
    links.map(({ label }) => label),
    ['シロナガスクジラ', '未翻译'],
  );
  assert.deepEqual(
    links.map(({ href }) => href),
    detail.links.tags.map(({ href }) => `${href}&character=deepseek`),
  );
  assert.deepEqual(commonTagLinks('ja', [{ ...work, tags: [] }], 'deepseek', new URLSearchParams()), []);
});
