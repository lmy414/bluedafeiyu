import { characterSearchAliases } from '../content/landing-copy';
import type { Character } from './api';
import { copy, localizedText, tr, type Locale } from './i18n';

const han = /\p{Script=Han}/u;
const latin = /\p{Script=Latin}/u;
const kana = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const simplifiedChinese = /[鲸蓝这图们译暂显该为发]/u;
const aliasKey = (text: string) => text.normalize('NFKC').toLowerCase();

export function isLocalizedSeoText(locale: Locale, text: string, translated = false) {
  if (locale === 'zh' || locale === 'zh-hant') return true;
  const latinOnly = !han.test(text) && !kana.test(text) && (translated || latin.test(text));
  if (locale === 'en') return latinOnly;
  return !simplifiedChinese.test(text) && (kana.test(text) || latinOnly || (translated && !latin.test(text)));
}

export function characterSeoAliases(locale: Locale, character: Pick<Character, 'id' | 'aliases'>, title: string) {
  const chinese = locale === 'zh' || locale === 'zh-hant';
  const phrase = Object.hasOwn(characterSearchAliases, character.id) ? characterSearchAliases[character.id] : undefined;
  const configured = phrase ? copy(locale, phrase) : '';
  const raw = (character.aliases ?? []).map(alias => localizedText(locale, alias).trim()).filter(Boolean);
  const seen = new Set([aliasKey(title.trim())]);
  const alternateNames = [...configured.split(/\s+\/\s+|・/u), ...raw.filter(alias => isLocalizedSeoText(locale, alias))].filter(alias => {
    const key = aliasKey(alias);
    if (!alias || seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  if (configured) return { titleAlias: configured, alternateNames };
  if (!chinese) return { titleAlias: alternateNames[0] ?? '', alternateNames };

  const concise = alternateNames.filter(alias => alias.length <= 30 && !/[\r\n。！？；;()（）]/u.test(alias));
  const titleAlias = [...concise.filter(alias => han.test(alias)), ...concise.filter(alias => !han.test(alias))].slice(0, 2).join(' / ');
  return { titleAlias, alternateNames };
}

export function characterSeoTitle(locale: Locale, id: string, title: string, titleAlias: string, categoryLabel?: string) {
  const siteName = tr(locale, 'site');
  const chineseAlias = titleAlias ? `（${titleAlias}）` : '';
  const englishAlias = titleAlias ? ` (${titleAlias})` : '';
  if (id === 'other' || id === 'owner-picks') {
    if (locale === 'en') return `${title} · AI-Girl Fan Art Archive · ${siteName}`;
    if (locale === 'ja') return `${title} · AI娘二次創作アーカイブ · ${siteName}`;
    return `${title}${chineseAlias} · ${localizedText(locale, 'AI 娘二创作品档案')} · ${siteName}`;
  }
  if (categoryLabel) {
    if (locale === 'en') return `${title} ${categoryLabel}${englishAlias} · ${siteName}`;
    if (locale === 'ja') return `${title}の${categoryLabel}${chineseAlias} · ${siteName}`;
    return `${title}${categoryLabel}合集${chineseAlias} · ${siteName}`;
  }
  if (locale === 'en') return `${title}${englishAlias} Memes, Stickers, Art & Reference Sheets · ${siteName}`;
  if (locale === 'ja') return `${title}${chineseAlias}スタンプ・立ち絵・設定画アーカイブ · ${siteName}`;
  return `${title}${chineseAlias}${localizedText(locale, '表情包、立绘与设定图档案')} · ${siteName}`;
}
