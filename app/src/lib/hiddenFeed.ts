export const HIDDEN_FEED_STORAGE_KEY = 'awesomeue_hidden_feed_items';
export const PIN_UNDERGROUND_STORAGE_KEY = 'awesomeue_pin_underground';

export interface HiddenFeedEntry {
  id: string;
  title: string;
  kind: string;
  detailHref: string;
  authorName: string;
  hiddenAt: string;
}

export function parseHiddenFeedEntries(raw: string | null): HiddenFeedEntry[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is HiddenFeedEntry =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as HiddenFeedEntry).id === 'string' &&
        typeof (item as HiddenFeedEntry).title === 'string',
    );
  } catch {
    return [];
  }
}

export function addHiddenFeedEntry(
  entries: HiddenFeedEntry[],
  next: Omit<HiddenFeedEntry, 'hiddenAt'> & { hiddenAt?: string },
): HiddenFeedEntry[] {
  const without = entries.filter((e) => e.id !== next.id);
  return [
    {
      ...next,
      hiddenAt: next.hiddenAt ?? new Date().toISOString(),
    },
    ...without,
  ];
}

export function removeHiddenFeedEntry(entries: HiddenFeedEntry[], id: string): HiddenFeedEntry[] {
  return entries.filter((e) => e.id !== id);
}

export function readHiddenFeedEntries(): HiddenFeedEntry[] {
  try {
    return parseHiddenFeedEntries(localStorage.getItem(HIDDEN_FEED_STORAGE_KEY));
  } catch {
    return [];
  }
}

export function writeHiddenFeedEntries(entries: HiddenFeedEntry[]): void {
  try {
    localStorage.setItem(HIDDEN_FEED_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Ignore storage quota/privacy-mode errors
  }
}

export function isUndergroundPinned(): boolean {
  try {
    return localStorage.getItem(PIN_UNDERGROUND_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setUndergroundPinned(pinned: boolean): void {
  try {
    if (pinned) localStorage.setItem(PIN_UNDERGROUND_STORAGE_KEY, '1');
    else localStorage.removeItem(PIN_UNDERGROUND_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}
