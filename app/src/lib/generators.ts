import type { CatalogOutput, CatalogResource } from './types.js';

// XML 1.0 §2.2 Char: anything outside these ranges, even escaped, makes the document
// ill-formed, so it is left out.
const NON_XML_CHAR = /[^\t\n\r -퟿-�\u{10000}-\u{10FFFF}]/gu;

function escapeXml(value: string): string {
  return value
    .replace(NON_XML_CHAR, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** The Worker's dynamic feed, relative to the app base. No static file may take it. */
export const DYNAMIC_FEED_PATH = 'feeds/rss.xml';
const DYNAMIC_FEED_NAME = 'rss';
/** The Worker's read-only MCP endpoint, relative to the app base. */
export const MCP_PATH = 'mcp';

// A slug that would land on the dynamic feed, and any slug starting with "_", gains a
// leading "_". The mapping stays one-to-one and never yields the dynamic feed.
export function categoryFeedPath(slug: string): string {
  const name = slug === DYNAMIC_FEED_NAME || slug.startsWith('_') ? `_${slug}` : slug;
  return `feeds/${name}.xml`;
}

export function buildCatalogOutput(
  resources: CatalogResource[],
  sourceRepo: string,
  generatedAt = new Date().toISOString(),
): CatalogOutput {
  const categoryMap = new Map<
    string,
    { name: string; slug: string; count: number; group?: string; groupSlug?: string }
  >();

  for (const r of resources) {
    const existing = categoryMap.get(r.categorySlug);
    if (existing) {
      existing.count += 1;
    } else {
      categoryMap.set(r.categorySlug, {
        name: r.category,
        slug: r.categorySlug,
        count: 1,
        ...(r.categoryGroup
          ? { group: r.categoryGroup, groupSlug: r.categoryGroupSlug }
          : {}),
      });
    }
  }

  return {
    generatedAt,
    sourceRepo,
    totalCount: resources.length,
    categories: Array.from(categoryMap.values()),
    resources,
  };
}

export function generateLlmsTxt(catalog: CatalogOutput, baseUrl: string): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const lines: string[] = [
    '# Awesome Unreal',
    '',
    '> Curated, enriched list of open-source Unreal Engine plugins, tools, and resources.',
    '',
    `- Full JSON Catalog: ${cleanBase}/catalog.json`,
    `- MCP Server (read-only, Streamable HTTP): ${cleanBase}/${MCP_PATH}`,
    `- Source Data Fork: https://github.com/${catalog.sourceRepo}`,
    `- Total Resources: ${catalog.totalCount}`,
    `- Generated: ${catalog.generatedAt}`,
    '',
    '## Categories',
    '',
    ...catalog.categories.map(
      (c) => `- ${c.name} (${c.count}): ${cleanBase}/${categoryFeedPath(c.slug)}`,
    ),
    '',
  ];

  return lines.join('\n');
}

function rssItem(r: CatalogResource, cleanBase: string): string {
  const detailUrl = `${cleanBase}/resources/${r.id}`;
  const metaParts = [
    r.description || 'Unreal Engine resource',
    r.license ? `License: ${r.license}` : null,
    r.githubStars ? `Stars: ${r.githubStars}` : null,
    r.ueVersions.length > 0 ? `UE: ${r.ueVersions.join(', ')}` : null,
  ].filter(Boolean);

  return [
    '    <item>',
    `      <title>${escapeXml(r.name)}</title>`,
    `      <link>${escapeXml(r.subjectUrl)}</link>`,
    `      <guid isPermaLink="false">${escapeXml(r.id)}</guid>`,
    `      <description>${escapeXml(metaParts.join(' | '))}</description>`,
    `      <comments>${escapeXml(detailUrl)}</comments>`,
    r.lastPushedAt
      ? `      <pubDate>${escapeXml(new Date(r.lastPushedAt).toUTCString())}</pubDate>`
      : null,
    '    </item>',
  ]
    .filter(Boolean)
    .join('\n');
}

export interface RssChannel {
  title: string;
  description: string;
  /** Absolute URL of the feed itself, for atom:link rel="self". */
  selfUrl: string;
  /** RFC 822 date; the element is left out without one. */
  lastBuildDate?: string;
}

export function generateRss(channel: RssChannel, resources: CatalogResource[], baseUrl: string): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '  <channel>',
    `    <title>${escapeXml(channel.title)}</title>`,
    `    <link>${escapeXml(cleanBase)}</link>`,
    `    <description>${escapeXml(channel.description)}</description>`,
    channel.lastBuildDate === undefined
      ? null
      : `    <lastBuildDate>${escapeXml(channel.lastBuildDate)}</lastBuildDate>`,
    `    <atom:link href="${escapeXml(channel.selfUrl)}" rel="self" type="application/rss+xml" />`,
    resources.map((r) => rssItem(r, cleanBase)).join('\n'),
    '  </channel>',
    '</rss>',
    '',
  ]
    .filter((line) => line !== null)
    .join('\n');
}

export function generateCategoryRss(
  categoryName: string,
  categorySlug: string,
  resources: CatalogResource[],
  baseUrl: string,
  generatedAt = new Date().toUTCString(),
): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  return generateRss(
    {
      title: `Awesome Unreal — ${categoryName}`,
      description: `Unreal Engine resources in ${categoryName}`,
      selfUrl: `${cleanBase}/${categoryFeedPath(categorySlug)}`,
      lastBuildDate: generatedAt,
    },
    resources,
    baseUrl,
  );
}
