import type { CatalogResource } from './types.js';

/** The text the catalog page's search matches, one lowercased string per field. */
export interface CatalogSearchFields {
  name: string;
  desc: string;
  owner: string;
  author: string;
  contributors: string;
  topics: string;
  categoryName: string;
  categoryGroupName: string;
}

export function catalogSearchFields(r: CatalogResource): CatalogSearchFields {
  return {
    name: r.name.toLowerCase(),
    desc: r.description.toLowerCase(),
    owner: (r.githubOwner ?? '').toLowerCase(),
    author: (r.upluginMeta?.createdBy || r.githubOwner || '').toLowerCase(),
    contributors: (r.contributors ?? []).filter((c) => !c.isBot).map((c) => c.login.toLowerCase()).join(','),
    topics: (r.topics ?? []).join(',').toLowerCase(),
    categoryName: r.category.toLowerCase(),
    categoryGroupName: (r.categoryGroup ?? '').toLowerCase(),
  };
}

/** The search query as the catalog page reads it from its search box. */
export function normalizeCatalogQuery(q: string): string {
  return q.trim().toLowerCase();
}

/** Whether a normalized query matches: it is part of any one field. */
export function matchesCatalogQuery(fields: CatalogSearchFields, q: string): boolean {
  return !q || Object.values(fields).some((field) => field.includes(q));
}
