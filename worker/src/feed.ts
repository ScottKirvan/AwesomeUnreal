import { siteAddress } from '../../site-address.mjs';
import { DYNAMIC_FEED_PATH, generateRss, type RssChannel } from '../../app/src/lib/generators.js';
import type { CatalogResource } from '../../app/src/lib/types.js';
import { catalogPage } from './catalog.js';
import type { CatalogQuery } from './catalogQuery.js';

// Root-relative because the Worker serves the Cloudflare host, whose app base is "/".
export const FEED_ROUTE = `/${DYNAMIC_FEED_PATH}`;
// RSS Board, RSS Autodiscovery: "application/rss+xml" for RSS 2.0 feeds.
export const FEED_CONTENT_TYPE = 'application/rss+xml; charset=utf-8';

const { appUrl } = siteAddress({ SITE_HOST: 'cloudflare' });

const LIST_LABELS = [
  ['categoryGroup', 'group'],
  ['category', 'category'],
  ['ue', 'UE'],
  ['license', 'license'],
  ['moduleType', 'module type'],
] as const;

// Values are sorted, as in canonicalCatalogSearch, so every spelling of a query that
// shares a cache entry gets the same text.
function querySummary(query: CatalogQuery): string[] {
  const parts: string[] = [];
  if (query.q) parts.push(`search "${query.q}"`);
  for (const [name, label] of LIST_LABELS) {
    if (query[name].length > 0) parts.push(`${label} ${[...query[name]].sort().join(', ')}`);
  }
  if (query.showArchived) parts.push('including archived');
  return parts;
}

export function feedChannel(query: CatalogQuery, selfUrl: string): RssChannel {
  const summary = querySummary(query);
  const order = query.dir === 'asc' ? 'ascending' : 'descending';
  return {
    title: `Awesome Unreal — ${summary.length > 0 ? summary.join('; ') : 'all resources'}`,
    description:
      `Unreal Engine resources${summary.length > 0 ? ` matching ${summary.join('; ')}` : ''}, ` +
      `sorted by ${query.sort} (${order}), results ${query.offset + 1} to ${query.offset + query.limit}`,
    selfUrl,
  };
}

// The same page /api/catalog returns for the query, rendered by the app's RSS generator.
export async function feedBody(db: D1Database, query: CatalogQuery, selfUrl: string): Promise<string> {
  const { records } = await catalogPage(db, query);
  const resources = records.map((record) => JSON.parse(record) as CatalogResource);
  return generateRss(feedChannel(query, selfUrl), resources, appUrl);
}
