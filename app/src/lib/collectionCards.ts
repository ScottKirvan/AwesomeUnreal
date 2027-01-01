import { normalizeSubjectUrl } from './subjectUrl.js';

export interface ResourceMatch {
  id: string;
  name: string;
  href: string;
}

export type ResourceMap = Record<string, ResourceMatch>;

export function formatShortDate(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { dateStyle: 'medium' });
}

export function subjectLinkText(url: string): string {
  return url.replace(/^https?:\/\//i, '');
}

export function createSubjectLink(url: string): HTMLAnchorElement {
  const a = document.createElement('a');
  a.className = 'collection-link';
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener';
  a.textContent = subjectLinkText(url);
  return a;
}

/** Parses a page's JSON data block, or gives an empty record when it is missing or malformed. */
export function parseJsonRecord<T>(json: string | null | undefined): Record<string, T> {
  try {
    return JSON.parse(json || '{}') as Record<string, T>;
  } catch {
    return {};
  }
}

export function resourceFor(map: ResourceMap, subjectUrl: string): ResourceMatch | undefined {
  return map[normalizeSubjectUrl(subjectUrl)];
}

export function publishedReviewHref(match: ResourceMatch): string {
  return `${match.href}#community-reviews`;
}

export function publishedReviewLabel(match: ResourceMatch): string {
  return `Published review on ${match.name} →`;
}

/** Empties `list`; shows it when there are items, else shows `empty`. Returns whether there are items. */
export function resetList(list: HTMLElement, empty: HTMLElement, count: number): boolean {
  list.replaceChildren();
  const hasItems = count > 0;
  list.hidden = !hasItems;
  empty.hidden = hasItems;
  return hasItems;
}

export function badge(text: string, className = 'collection-badge'): HTMLSpanElement {
  const el = document.createElement('span');
  el.className = className;
  el.textContent = text;
  return el;
}

interface PendingButtonLabels {
  label: string;
  pending?: string;
}

/**
 * Disables the button and shows `pending` while `action` runs; on success calls `onDone`,
 * otherwise restores the button.
 */
export function bindPendingAction<R extends { ok: boolean }>(
  button: HTMLButtonElement,
  { label, pending }: PendingButtonLabels,
  action: () => Promise<R>,
  onDone: (result: Extract<R, { ok: true }>) => Promise<void>,
): void {
  button.addEventListener('click', async () => {
    button.disabled = true;
    if (pending !== undefined) button.textContent = pending;
    const result = await action();
    if (result.ok) {
      await onDone(result as Extract<R, { ok: true }>);
    } else {
      button.disabled = false;
      if (pending !== undefined) button.textContent = label;
    }
  });
}
