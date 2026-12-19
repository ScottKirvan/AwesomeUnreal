import type { CatalogOutput, CatalogResource, EnrichmentStatus, ParsedEntry } from './types.js';
import { normalizeSubjectUrl } from './url.js';

export type EnrichMode = 'incremental' | 'full' | 'single';

export interface EnrichPlan {
  toEnrich: ParsedEntry[];
  cachedToKeep: CatalogResource[];
}

export function planEnrich(
  parsedEntries: ParsedEntry[],
  existingCatalog: CatalogOutput | null,
  mode: EnrichMode,
  target?: string,
): EnrichPlan {
  const existingByUrl = new Map<string, CatalogResource>();
  for (const r of existingCatalog?.resources ?? []) {
    existingByUrl.set(r.subjectUrl, r);
  }

  if (mode === 'full' || !existingCatalog) {
    if (mode === 'single' && target) {
      const normalizedTarget = target.startsWith('http') ? normalizeSubjectUrl(target) : target;
      const match = parsedEntries.find(
        (e) => e.id === target || e.subjectUrl === normalizedTarget,
      );
      if (!match) {
        throw new Error(`Target not found in catalog: ${target}`);
      }
      return { toEnrich: [match], cachedToKeep: [] };
    }
    return { toEnrich: parsedEntries, cachedToKeep: [] };
  }

  if (mode === 'single') {
    if (!target) {
      throw new Error('--target is required when --mode single is used');
    }
    const normalizedTarget = target.startsWith('http') ? normalizeSubjectUrl(target) : target;
    const match = parsedEntries.find((e) => e.id === target || e.subjectUrl === normalizedTarget);
    if (!match) {
      throw new Error(`Target not found in README: ${target}`);
    }
    const cachedToKeep = existingCatalog.resources.filter(
      (r) => r.id !== match.id && r.subjectUrl !== match.subjectUrl,
    );
    return { toEnrich: [match], cachedToKeep };
  }

  // mode === 'incremental'
  const toEnrich: ParsedEntry[] = [];
  const cachedToKeep: CatalogResource[] = [];

  for (const entry of parsedEntries) {
    const existing = existingByUrl.get(entry.subjectUrl);
    if (existing && !enrichmentFailed(existing)) {
      cachedToKeep.push({
        ...existing,
        name: entry.name,
        category: entry.category,
        categorySlug: entry.categorySlug,
        description: entry.description,
      });
    } else {
      toEnrich.push(entry);
    }
  }

  return { toEnrich, cachedToKeep };
}

export function enrichmentFailed(resource: CatalogResource): boolean {
  return resource.enrichmentStatus !== undefined && resource.enrichmentStatus !== 'ok';
}

const TRANSIENT_FAILURES = new Set<EnrichmentStatus>(['rate_limited', 'error']);

// On a transient failure, publish the previous record's data (refreshed with the README's
// current text) but carry the failure status, so the entry is retried next run without
// losing what was last known. A previous record that was itself a failure is no worse
// than the fresh placeholder, so repeated failures keep the oldest good data.
export function preserveLastGoodData(
  freshlyEnriched: CatalogResource[],
  existingCatalog: CatalogOutput | null,
): CatalogResource[] {
  const previousByUrl = new Map<string, CatalogResource>();
  for (const r of existingCatalog?.resources ?? []) {
    previousByUrl.set(r.subjectUrl, r);
  }

  return freshlyEnriched.map((fresh) => {
    const previous = previousByUrl.get(fresh.subjectUrl);
    if (!previous || !fresh.enrichmentStatus || !TRANSIENT_FAILURES.has(fresh.enrichmentStatus)) {
      return fresh;
    }
    return {
      ...previous,
      id: fresh.id,
      name: fresh.name,
      category: fresh.category,
      categorySlug: fresh.categorySlug,
      description: fresh.description,
      enrichmentStatus: fresh.enrichmentStatus,
    };
  });
}

export function mergeEnrichedResources(
  parsedEntries: ParsedEntry[],
  cachedToKeep: CatalogResource[],
  newlyEnriched: CatalogResource[],
): CatalogResource[] {
  const byUrl = new Map<string, CatalogResource>();
  for (const r of cachedToKeep) {
    byUrl.set(r.subjectUrl, r);
  }
  for (const r of newlyEnriched) {
    byUrl.set(r.subjectUrl, r);
  }

  // Preserve README ordering
  const ordered: CatalogResource[] = [];
  for (const entry of parsedEntries) {
    const item = byUrl.get(entry.subjectUrl);
    if (item) ordered.push(item);
  }
  return ordered;
}
