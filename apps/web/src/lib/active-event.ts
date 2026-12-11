import { nationalDay } from '../content/national-day';
import { newYearGala } from '../content/new-year-gala-2027';
import { api, field, type EventItem } from './api';
import { ACTIVE_EVENT_TIMEOUT_MS, EVENT_PREVIEW_TIMEOUT_MS } from './api-timeouts';
import { copy, localizedText, type Locale } from './i18n';

export const eventCacheSeconds = 5;
const activeCache = new Map<Locale, { expiresAt: number; items: Promise<EventItem[]> }>();

export function isEventOpen(event: EventItem, now = Date.now()) {
  return event.status === 'active'
    && (event.startsAt == null || Date.parse(event.startsAt) <= now)
    && (event.endsAt == null || Date.parse(event.endsAt) >= now);
}

export const archivedNationalDay: EventItem = {
  id: nationalDay.id,
  slug: nationalDay.id,
  title: nationalDay.title[0]!,
  summary: nationalDay.summary[0],
  status: 'archived',
  endsAt: nationalDay.deadline,
  payload: { cover: { src: nationalDay.cover, width: 720, height: 900 }, exhibition: nationalDay.exhibition },
};

type ActiveEventSelection = { activeEvent?: EventItem; preview?: { event: EventItem; isPreview: true } };

export async function loadActiveEvent(locale: Locale, previewParam?: string | null): Promise<ActiveEventSelection | undefined> {
  try {
    if (previewParam == null) {
      const now = Date.now();
      let cached = activeCache.get(locale);
      if (!cached || cached.expiresAt <= now) {
        const items = api.events(locale, 'active', AbortSignal.timeout(ACTIVE_EVENT_TIMEOUT_MS)).then(result => result.items);
        cached = { expiresAt: now + eventCacheSeconds * 1000, items };
        activeCache.set(locale, cached);
      }
      const activeEvent = (await cached.items).find(item => isEventOpen(item));
      return activeEvent ? { activeEvent } : undefined;
    }

    const { items } = await api.events(locale, 'active', AbortSignal.timeout(EVENT_PREVIEW_TIMEOUT_MS));
    const activeEvent = items.find(item => isEventOpen(item));
    const slug = previewParam && previewParam !== '1' ? previewParam : undefined;
    let event = slug ? items.find(item => item.slug === slug) : activeEvent;
    if (!event) {
      const { items: all } = await api.events(locale, 'all', AbortSignal.timeout(EVENT_PREVIEW_TIMEOUT_MS));
      const timestamp = (item: EventItem) => (item.startsAt && Date.parse(item.startsAt)) || (item.endsAt && Date.parse(item.endsAt)) || 0;
      event = all.find(item => item.slug === slug) ?? activeEvent ?? [...all].sort((a, b) => timestamp(b) - timestamp(a))[0] ?? archivedNationalDay;
    }
    return { activeEvent, preview: { event, isPreview: true } };
  } catch {
    return previewParam == null ? undefined : { preview: { event: archivedNationalDay, isPreview: true } };
  }
}

export function eventTitle(locale: Locale, event: EventItem) {
  return event.slug === nationalDay.id ? copy(locale, nationalDay.title) : field(locale, event, 'title');
}

export function eventSummary(locale: Locale, event: EventItem) {
  return event.slug === nationalDay.id ? copy(locale, nationalDay.summary) : field(locale, event, 'summary');
}

export function eventCover(locale: Locale, event: EventItem) {
  const cover = event.payload?.cover;
  const national = event.slug === nationalDay.id;
  const gala = event.slug === newYearGala.id;
  const fallback = national ? nationalDay.cover : gala ? newYearGala.cover : undefined;
  const width = cover?.width ?? (national ? 720 : gala ? newYearGala.width : undefined);
  const height = cover?.height ?? (national ? 900 : gala ? newYearGala.height : undefined);
  const alt = national ? copy(locale, nationalDay.alt) : gala ? copy(locale, newYearGala.alt) : localizedText(locale, cover?.alt);
  return { fallback, width, height, alt, landscape: width != null && height != null && width > height && height > 0 };
}

export function eventPopupLabel(locale: Locale, event: EventItem, key: 'badge' | 'shortLabel' | 'headline' | 'description' | 'ctaLabel' | 'secondaryLabel') {
  const popup = event.payload?.popup;
  const translation = popup?.i18n?.[locale]?.[key];
  const text = popup?.[key];
  return (typeof translation === 'string' && translation.trim()) || localizedText(locale, typeof text === 'string' ? text.trim() : undefined);
}
