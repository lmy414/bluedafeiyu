import assert from 'node:assert/strict';
import test from 'node:test';
import { validateTrilingualCompleteness } from '@dafeiyu/shared';
import profiles from '../../../scripts/character-profiles.json' with { type: 'json' };
import { defaultCharacterName } from '../../../packages/shared/src/character-names.js';
import { characterSeoAliases, characterSeoTitle } from '../src/lib/character-seo.js';
import { localizedCharacterName } from '../src/lib/api.js';
import { copy, prepareLocale } from '../src/lib/i18n.js';
import { characterDescription } from '../src/lib/site.js';

const names = {
  deepseek: 'DeepSeek娘', doubao: '豆包娘', kimi: 'Kimi娘', qwen: '通义千问娘', claude: 'Claude娘', gemini: 'Gemini娘',
  grok: 'Grok娘', stepfun: 'Stepfun娘', glm: 'GLM娘', gpt: 'GPT娘', mimo: 'MiMo娘', other: '其他角色',
  'owner-picks': '站长自用', minimax: 'MiniMax娘', mistral: 'Mistral娘', llama: 'Llama娘', perplexity: 'Perplexity娘',
  rwkv: 'RWKV娘', hunyuan: '混元HY娘', git: 'Git三姐妹', novelai: 'NovelAI娘', huggingface: 'HuggingFace娘',
  zcode: 'Zcode娘', opencode: 'OpenCode娘', codex: 'Codex娘', diandian: '点点娘', gemma: 'Gemma娘', ling: 'Ling娘',
  longcat: 'LongCat娘', mai: 'MAI娘', moss: 'MOSS娘', muse: 'Muse娘', nemotron: 'Nemotron娘', unisound: 'Unisound娘',
  workbuddy: 'WorkBuddy娘', liangzi: '梁子', newbing: 'NewBing娘', copilot: 'Copilot娘',
} as const;
const archivedNames: Partial<Record<keyof typeof names, string>> = {
  codex: 'Codex Chan', diandian: 'Diandian Chan', gemma: 'Gemma Chan', ling: 'Ling Chan', longcat: 'LongCat Chan',
  mai: 'MAI Chan', moss: 'MOSS Chan', muse: 'Muse Chan', nemotron: 'Nemotron Chan', unisound: 'Unisound Chan',
  workbuddy: 'WorkBuddy Chan', liangzi: 'Liangzi Chan',
};
const locales = ['zh', 'zh-hant', 'en', 'ja'] as const;
const qwen = {
  id: 'qwen', name: names.qwen, aliases: ['千问娘', '千问大小姐', 'Qwen娘', '通义娘', 'Qwen', '阿里云通义千问'],
};

test('all 38 character profiles have the expected IDs and pass shared trilingual validation', () => {
  assert.deepEqual(profiles.map(profile => profile.id).sort(), Object.keys(names).sort());
  for (const profile of profiles) {
    const id = profile.id as keyof typeof names;
    const { en, ja } = profile.i18n;
    const result = validateTrilingualCompleteness({
      name: names[id], description: profile.description,
      i18n: {
        en: { name: defaultCharacterName(id, 'en') ?? archivedNames[id], description: en.description },
        ja: { name: defaultCharacterName(id, 'ja') ?? archivedNames[id], description: ja.description },
      },
    });
    assert.ok(result.success, `${id}: ${result.error?.message ?? ''}`);
    assert.equal(new Set(profile.aliases).size, profile.aliases.length, id);
  }
  assert.ok(profiles.find(profile => profile.id === qwen.id)?.aliases.includes('千问大小姐'));
});

test('configured aliases, unfiltered titles and category titles are localized in all four languages', async () => {
  await prepareLocale('zh-hant');
  const expected = [
    ['千问娘 / 千问大小姐', ['千问娘', '千问大小姐', 'Qwen娘', '通义娘', 'Qwen', '阿里云通义千问'], '表情包', '通义千问娘（千问娘 / 千问大小姐）表情包、立绘与设定图档案 · 蓝色大肥鱼', '通义千问娘表情包合集（千问娘 / 千问大小姐） · 蓝色大肥鱼'],
    ['千問娘 / 千問大小姐', ['千問娘', '千問大小姐', 'Qwen娘', '通義娘', 'Qwen', '阿里雲通義千問'], '表情包', '通義千問娘（千問娘 / 千問大小姐）表情包、立繪與設定圖檔案 · 藍色大肥魚', '通義千問娘表情包合集（千問娘 / 千問大小姐） · 藍色大肥魚'],
    ['Qwen / Qianwen', ['Qwen', 'Qianwen'], 'Memes', 'Qwen Chan (Qwen / Qianwen) Memes, Stickers, Art & Reference Sheets · DeepSeek Chan', 'Qwen Chan Memes (Qwen / Qianwen) · DeepSeek Chan'],
    ['Qwen・千問', ['Qwen', '千問'], 'スタンプ', 'Qwen Chan（Qwen・千問）スタンプ・立ち絵・設定画アーカイブ · DeepSeek Chan', 'Qwen Chanのスタンプ（Qwen・千問） · DeepSeek Chan'],
  ] as const;
  for (const [index, locale] of locales.entries()) {
    const [titleAlias, alternateNames, category, title, filtered] = expected[index]!;
    const name = localizedCharacterName(locale, qwen);
    const aliases = characterSeoAliases(locale, qwen, name);
    assert.deepEqual(aliases, { titleAlias, alternateNames }, locale);
    assert.equal(characterSeoTitle(locale, qwen.id, name, aliases.titleAlias), title);
    assert.equal(characterSeoTitle(locale, qwen.id, name, aliases.titleAlias, category), filtered);
    if (locale === 'zh-hant') assert.doesNotMatch(JSON.stringify({ aliases, title, filtered }), /孃/u);
  }
});

test('unconfigured titles prefer concise Chinese aliases and filter untranslated English and Japanese aliases', async () => {
  await prepareLocale('zh-hant');
  const character = { id: 'sample', aliases: [' 角色孃 ', 'Example', 'ＥＸＡＭＰＬＥ', '蓝色娘', '蓝色娘', '鲸鱼娘', 'クジラの少女', '这图ちゃん'] };
  assert.equal(characterSeoAliases('zh', character, '角色孃').titleAlias, '蓝色娘 / 鲸鱼娘');
  assert.equal(characterSeoAliases('zh-hant', character, '角色娘').titleAlias, '藍色娘 / 鯨魚娘');
  assert.deepEqual(characterSeoAliases('zh-hant', character, '角色娘').alternateNames, ['Example', '藍色娘', '鯨魚娘', 'クジラの少女', '這圖ちゃん']);
  assert.deepEqual(characterSeoAliases('en', character, 'Example'), { titleAlias: '', alternateNames: [] });
  assert.deepEqual(characterSeoAliases('ja', character, 'Example'), { titleAlias: 'クジラの少女', alternateNames: ['クジラの少女'] });
  assert.deepEqual(characterSeoAliases('en', { id: 'git', aliases: ['GitHub娘', 'Git'] }, 'Git Sisters'), { titleAlias: 'Git', alternateNames: ['Git'] });
  assert.equal(characterSeoTitle('en', character.id, 'Example', ''), 'Example Memes, Stickers, Art & Reference Sheets · DeepSeek Chan');
});

test('both special collections use archive titles with or without a category', async () => {
  await prepareLocale('zh-hant');
  const expected = {
    other: ['其他角色（AI娘化） · AI 娘二创作品档案 · 蓝色大肥鱼', '其他角色（AI娘化） · AI 娘二創作品檔案 · 藍色大肥魚', 'Other Characters · AI-Girl Fan Art Archive · DeepSeek Chan', 'その他のキャラクター · AI娘二次創作アーカイブ · DeepSeek Chan'],
    'owner-picks': ['站长自用（精选头像） · AI 娘二创作品档案 · 蓝色大肥鱼', '站長自用（精選頭像） · AI 娘二創作品檔案 · 藍色大肥魚', "Owner's Picks · AI-Girl Fan Art Archive · DeepSeek Chan", '管理人ピックアップ · AI娘二次創作アーカイブ · DeepSeek Chan'],
  } as const;
  for (const id of ['other', 'owner-picks'] as const) {
    for (const [index, locale] of locales.entries()) {
      const name = localizedCharacterName(locale, { id, name: names[id] });
      const alias = copy(locale, id === 'other' ? ['AI娘化', '', ''] : ['精选头像', '', '']);
      assert.equal(characterSeoTitle(locale, id, name, alias), expected[id][index]);
      assert.equal(characterSeoTitle(locale, id, name, alias, 'Memes'), expected[id][index]);
    }
  }
});

test('core intros fall back from absent or blank localized database descriptions to the approved copy', async () => {
  await prepareLocale('zh-hant');
  for (const id of ['deepseek', 'gpt', 'claude', 'glm', 'gemini', 'kimi', 'qwen', 'doubao', 'grok'] as const) {
    const profile = profiles.find(entry => entry.id === id)!;
    for (const locale of locales) {
      const { en, ja } = profile.i18n;
      const character = { id, name: names[id], description: locale === 'en' || locale === 'ja' ? '已有中文简介' : '', i18n: { en: { description: ' ' } } };
      assert.equal(characterDescription(locale, character), copy(locale, [profile.description, en.description, ja.description]), `${id}/${locale}`);
    }
  }
  assert.equal(characterDescription('en', { ...qwen, i18n: { en: { description: 'Published intro.' } } }), 'Published intro.');
});
