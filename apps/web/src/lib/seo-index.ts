import { topicWorks, type Page, type Topic } from './api';
import { htmlLang, localePath, locales, type Locale } from './i18n';
import { workPageSize } from './site';

export function absolutePageUrl(origin: string, locale: Locale, path: string) {
  return new URL(localePath(locale, path), origin).href;
}

export function pageIndexMetadata(
  origin: string,
  locale: Locale,
  path: string,
  noindex = false,
  previewParam: string | null = null,
  page = 1,
) {
  const excluded = noindex || previewParam !== null;
  const indexPath = !excluded && page > 1 ? `${path}?page=${page}` : path;
  return {
    canonical: absolutePageUrl(origin, locale, indexPath),
    noindex: excluded,
    alternates: excluded
      ? []
      : [
          ...locales.map((lang) => ({ hreflang: htmlLang[lang], href: absolutePageUrl(origin, lang, indexPath) })),
          { hreflang: 'x-default', href: absolutePageUrl(origin, 'zh', indexPath) },
        ],
  };
}

interface GalleryIndexData {
  listing: Listing;
  unavailable?: boolean;
  q?: string;
  tag?: string;
  categoryFilter?: string;
  selectedCharacters: readonly string[];
  creation?: string;
  page: number;
}

type Listing = Pick<Page<unknown>, 'unavailable' | 'items'>;

export function galleryNoindex(data: GalleryIndexData, url: URL, search: boolean, characterId?: string) {
  const { listing, q, tag, categoryFilter, selectedCharacters, creation, page } = data;
  const params = url.searchParams;
  const sort = params.get('sort');
  // Compare the raw query with the resolved page so invalid values falling back to 1 stay excluded.
  const excludedPage =
    characterId === 'gemini'
      ? data.unavailable || !listing.items.length || (url.search !== '' && url.search !== `?page=${page}`)
      : page > 1;
  return (
    listing.unavailable ||
    search ||
    Boolean(q) ||
    Boolean(tag) ||
    Boolean(categoryFilter) ||
    selectedCharacters.length > 0 ||
    creation === 'non-ai' ||
    excludedPage ||
    Boolean(sort && sort !== 'newest') ||
    (characterId !== undefined && params.has('category'))
  );
}

export function directoryNoindex(page: number, params: URLSearchParams, listing?: Pick<Listing, 'unavailable'>) {
  return Boolean(listing?.unavailable || page > 1 || params.get('creator') || params.get('q') || params.get('sort'));
}

export function topicNoindex(reader: boolean, page: number) {
  return !reader && page > 1;
}

export function creatorNoindex(workPage: number, videoPage: number) {
  return workPage > 1 || videoPage > 1;
}

export function listingPageOutOfRange(page: number, listing?: Listing) {
  return page > 1 && listing !== undefined && !listing.unavailable && listing.items.length === 0;
}

function workPageOutOfRange(page: number, workCount: number) {
  return page > 1 && (page - 1) * workPageSize >= workCount;
}

export function topicPageOutOfRange(topic: Topic | undefined, reader: boolean, page: number) {
  return topicNoindex(reader, page) && topic !== undefined && workPageOutOfRange(page, topicWorks(topic).length);
}

export function creatorPageOutOfRange(workPage: number, videoPage: number, workCount: number, videos?: Listing) {
  return workPageOutOfRange(workPage, workCount) || listingPageOutOfRange(videoPage, videos);
}
