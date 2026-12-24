import type { CatalogOutput, CatalogResource } from './types.js';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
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
    `- Source Data Fork: https://github.com/${catalog.sourceRepo}`,
    `- Total Resources: ${catalog.totalCount}`,
    `- Generated: ${catalog.generatedAt}`,
    '',
    '## Categories',
    '',
    ...catalog.categories.map(
      (c) => `- ${c.name} (${c.count}): ${cleanBase}/feeds/${c.slug}.xml`,
    ),
    '',
  ];

  return lines.join('\n');
}

export function generateCategoryRss(
  categoryName: string,
  categorySlug: string,
  resources: CatalogResource[],
  baseUrl: string,
  generatedAt = new Date().toUTCString(),
): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const feedUrl = `${cleanBase}/feeds/${categorySlug}.xml`;

  const items = resources
    .map((r) => {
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
    })
    .join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '  <channel>',
    `    <title>Awesome Unreal — ${escapeXml(categoryName)}</title>`,
    `    <link>${escapeXml(cleanBase)}</link>`,
    `    <description>Unreal Engine resources in ${escapeXml(categoryName)}</description>`,
    `    <lastBuildDate>${escapeXml(generatedAt)}</lastBuildDate>`,
    `    <atom:link href="${escapeXml(feedUrl)}" rel="self" type="application/rss+xml" />`,
    items,
    '  </channel>',
    '</rss>',
    '',
  ].join('\n');
}
