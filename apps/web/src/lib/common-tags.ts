import type { Work } from './api';
import { characterLimit, characterQuery, parseCharacters } from './character-filter';
import { localePath, type Locale } from './i18n';
import { workTags } from './site';

export function commonTagLinks(locale: Locale, items: Work[], character: string, params: URLSearchParams) {
  const frequency = new Map<string, { label: string; tag: string; count: number }>();
  for (const work of items) {
    const seen = new Set<string>();
    for (const [index, label] of workTags(locale, work).entries()) {
      const tag = work.tags?.[index];
      if (!tag || !label || seen.has(label)) continue;
      seen.add(label);
      // Count each label once per work and keep its first matching source tag for the exact filter.
      const entry = frequency.get(label);
      if (entry) entry.count++;
      else frequency.set(label, { label, tag, count: 1 });
    }
  }
  const characters = [...new Set([character, ...parseCharacters(params)])].slice(0, characterLimit);
  return [...frequency.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 4)
    .map(({ label, tag }) => ({
      label,
      href: localePath(locale, '/', characterQuery(new URLSearchParams({ tag }), characters)),
    }));
}
