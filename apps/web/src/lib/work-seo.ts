import { field, localizedCharacterName, workMedia, type Character, type Work } from './api';
import { characterSeoAliases, isLocalizedSeoText } from './character-seo';
import { copy, htmlLang, localePath, tr, type Locale } from './i18n';
import { workSeoDescription, workSeoTitle } from './page-seo';
import { categoryName, imageMetadata, workPath, workTags } from './site';
import { releaseDate, workCharacters } from './work-view';

const genres: Record<string, string[]> = {
  meme: ['表情包', 'meme', 'スタンプ'], illustration: ['二创插画', 'fan illustration', 'ファンイラスト'],
  setting: ['设定图', 'design sheet', '設定画'], comic: ['漫画', 'comic', '漫画'],
  standing: ['立绘', 'character art', '立ち絵'], other: ['其他作品', 'fan work', 'ファン作品'],
};

function workSeoField(locale: Locale, work: Work, key: 'name' | 'description' | 'commentary' | 'seoDescription') {
  if (locale === 'zh' || locale === 'zh-hant') return field(locale, work, key).trim();
  const translation = work.i18n?.[locale]?.[key]?.trim();
  if (translation && isLocalizedSeoText(locale, translation, true)) return translation;
  const original = work[key]?.trim() ?? '';
  return isLocalizedSeoText(locale, original) ? original : '';
}

export function workSeo(locale: Locale, work: Work, origin: string, catalog: Character[]) {
  const canonical = new URL(localePath(locale, workPath(work.slug)), origin).href;
  const localizedName = workSeoField(locale, work, 'name');
  const recorded = workSeoField(locale, work, 'description');
  const commentary = workSeoField(locale, work, 'commentary');
  const media = workMedia(work);
  const tags = workTags(locale, work);
  const characters = workCharacters(work, catalog).map(role => {
    const name = localizedCharacterName(locale, role);
    const { alternateNames } = characterSeoAliases(locale, role, name);
    const translated = (locale === 'en' || locale === 'ja') && Boolean(role.i18n?.[locale]?.name?.trim());
    return { id: role.id, name, seoName: isLocalizedSeoText(locale, name, translated) ? name : role.id, alternateNames };
  });
  const character = characters.find(role => role.id !== 'other' && role.id !== 'owner-picks');
  const roles = characters.map(({ name, alternateNames }) => ({ '@type': 'Thing', name, alternateName: alternateNames }));
  const id = work.categoryId ?? work.categoryIds?.[0] ?? 'other';
  const genre = categoryName(locale, id, work.category);
  const kind = copy(locale, Object.hasOwn(genres, id) ? genres[id]! : genres.other!);
  const name = localizedName || copy(locale, ['未命名作品', 'Untitled work', '無題の作品']);
  const heading = { name, character: character?.seoName, kind };
  const qualifiers = tags.filter(tag => isLocalizedSeoText(locale, tag));
  if (character?.alternateNames[0]) qualifiers.unshift(character.alternateNames[0]);
  const title = workSeoTitle(locale, heading, qualifiers);
  const description = workSeoDescription(locale, heading, workSeoField(locale, work, 'seoDescription') || recorded || commentary);
  const rights = imageMetadata(locale, work);
  const about = new URL(localePath(locale, '/about'), origin).href;
  const siteName = tr(locale, 'site');
  const archiveCredit = copy(locale, ['蓝色大肥鱼（整理收录）', `${siteName} (archived by)`, `${siteName}（収録・整理）`]);
  const date = releaseDate(work);
  const mime: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', apng: 'image/apng', avif: 'image/avif' };
  const format = media.format?.toLowerCase() ?? '';
  return { title, description, image: {
    '@context': 'https://schema.org', '@type': 'ImageObject', '@id': `${canonical}#image`,
    name: localizedName || field(locale, work, 'name') || name,
    caption: [recorded, commentary !== recorded ? commentary : ''].filter(Boolean).join('\n') || localizedName || description,
    description: recorded || commentary || description,
    contentUrl: media.original || media.display || undefined, thumbnailUrl: media.thumb || undefined, url: canonical,
    width: media.width, height: media.height, encodingFormat: media.mimeType || (Object.hasOwn(mime, format) ? mime[format] : undefined),
    contentSize: media.bytes ? `${media.bytes} B` : undefined,
    uploadDate: work.createdAt || date, datePublished: date, dateModified: work.updatedAt || date, inLanguage: htmlLang[locale],
    creator: rights.creator ? { '@type': 'Person', name: rights.creator } : undefined,
    creditText: [rights.credit.label, archiveCredit].filter(Boolean).join(locale === 'en' ? '; ' : '；'), copyrightNotice: rights.copyright,
    license: rights.license.url || `${about}#license-${rights.license.type}`, acquireLicensePage: rights.license.url || `${about}#licensing`,
    keywords: tags.join(', '), genre, about: roles,
  } };
}
