import { categoryFeedPath, generateCategoryRss, generateLlmsTxt } from './generators.js';
import type { CatalogOutput, CatalogResource } from './types.js';

export interface CatalogFeedFile {
  /** Path under the app's public directory. */
  path: string;
  content: string;
}

export function renderCatalogFeeds(catalog: CatalogOutput, appUrl: string): CatalogFeedFile[] {
  const byCategory = new Map<string, { name: string; items: CatalogResource[] }>();
  for (const r of catalog.resources) {
    const bucket = byCategory.get(r.categorySlug);
    if (bucket) {
      bucket.items.push(r);
    } else {
      byCategory.set(r.categorySlug, { name: r.category, items: [r] });
    }
  }

  const builtAt = new Date(catalog.generatedAt).toUTCString();
  return [
    { path: 'llms.txt', content: generateLlmsTxt(catalog, appUrl) },
    ...Array.from(byCategory, ([slug, { name, items }]) => ({
      path: categoryFeedPath(slug),
      content: generateCategoryRss(name, slug, items, appUrl, builtAt),
    })),
  ];
}
