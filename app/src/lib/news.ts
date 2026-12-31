import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { loadCatalog } from './catalog.js';
import {
  buildJournalLayout,
  canonicalNewsUrl,
  catalogReleasesToNewsItems,
  type NewsJournalData,
} from './newsIngestor.js';
import type { CatalogResource } from './types.js';

export type NewsSectionId = 'official' | 'tutorials' | 'industry' | 'underground' | 'releases';

export interface NewsItem {
  id: string;
  title: string;
  summary: string;
  section: NewsSectionId;
  sectionLabel: string;
  source: string;
  author: string;
  publishedAt: string;
  url: string;
  imageUrl?: string;
  sourceWeight?: number;
}

export interface NewsQuote {
  quote: string;
  attribution: string;
  sectionLabel: string;
  articleTitle: string;
  url: string;
  imageUrl?: string;
}

export interface NewsSectionGroup {
  id: NewsSectionId;
  title: string;
  subtitle: string;
  items: NewsItem[];
}

/** Every story the journal lays out, once each by URL, for site search. */
export function searchableNewsItems(journal: NewsJournalData): NewsItem[] {
  const items = [
    ...(journal.lead ? [journal.lead] : []),
    ...journal.featured,
    ...journal.spotlight,
    ...(journal.moreFeatured ?? []),
    ...journal.sections.flatMap((s) => s.items),
  ];
  const byUrl = new Map<string, NewsItem>();
  for (const item of items) if (!byUrl.has(item.url)) byUrl.set(item.url, item);
  return [...byUrl.values()];
}

export function formatNewsDate(iso: string): string {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  return new Date(parsed).toLocaleDateString('en-US', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).toUpperCase();
}

export function loadNewsJournal(options?: { resources?: CatalogResource[] }): NewsJournalData {
  const newsPath = path.resolve(process.cwd(), 'src/data/news.json');
  let journal: NewsJournalData | null = null;
  if (existsSync(newsPath)) {
    try {
      const parsed = JSON.parse(readFileSync(newsPath, 'utf8')) as NewsJournalData;
      if (parsed && Array.isArray(parsed.featured) && Array.isArray(parsed.sections)) {
        journal = parsed;
      }
    } catch {
      // A malformed news.json is treated like a missing one.
    }
  }
  journal ??= buildJournalLayout([], { sourcesOk: [], sourcesFailed: [] });

  const resources = options?.resources ?? loadCatalog().resources;
  const releaseItems = catalogReleasesToNewsItems(resources);
  if (releaseItems.length === 0) return journal;

  const hasReleasesSection = journal.sections.some((s) => s.id === 'releases');
  const releasesGroup: NewsSectionGroup = {
    id: 'releases',
    title: 'Plugin Releases',
    subtitle: 'Latest tagged GitHub releases and changelogs from catalog plugins.',
    items: releaseItems,
  };
  const sections = hasReleasesSection
    ? journal.sections.map((s) => (s.id === 'releases' ? releasesGroup : s))
    : [...journal.sections, releasesGroup];

  const existingItems = journal.items ?? [];
  const seenUrls = new Set(existingItems.map((i) => canonicalNewsUrl(i.url)));
  const mergedItems = [
    ...existingItems,
    ...releaseItems.filter((i) => !seenUrls.has(canonicalNewsUrl(i.url))),
  ];

  return {
    ...journal,
    sections,
    ...(journal.items ? { items: mergedItems } : {}),
  };
}
