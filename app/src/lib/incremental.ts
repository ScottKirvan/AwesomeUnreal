import type { EnrichFailure } from './githubEnricher.js';
import type { CatalogOutput, CatalogResource, EnrichmentStatus, ParsedEntry } from './types.js';
import { pickStalest, type SliceOptions } from './slice.js';
import { normalizeSubjectUrl } from './url.js';

export type EnrichMode = 'incremental' | 'full' | 'single' | 'slice';

export interface EnrichPlan {
  toEnrich: ParsedEntry[];
  cachedToKeep: CatalogResource[];
}

export function planEnrich(
  parsedEntries: ParsedEntry[],
  existingCatalog: CatalogOutput | null,
  mode: EnrichMode,
  target?: string,
  sliceOptions?: SliceOptions,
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

  // A record cached under another id (a submitted listing's id pinned onto its README
  // entry, or released again) is enriched afresh, so its README file is named for the id.
  const healthy = (entry: ParsedEntry): CatalogResource | null => {
    const existing = existingByUrl.get(entry.subjectUrl);
    return existing && existing.id === entry.id && !enrichmentFailed(existing) ? existing : null;
  };

  let refreshAnyway = new Set<string>();
  if (mode === 'slice') {
    if (!sliceOptions) {
      throw new Error('slice mode needs a slice count');
    }
    const githubEntries = parsedEntries.filter((e) => e.sourceType === 'github');
    // External entries cost no API calls, so they are refreshed on every run.
    const cachedGithub = githubEntries.map(healthy).filter((r): r is CatalogResource => r !== null);
    refreshAnyway = pickStalest(cachedGithub, githubEntries.length, sliceOptions);
    for (const e of parsedEntries) {
      if (e.sourceType !== 'github') refreshAnyway.add(e.subjectUrl);
    }
  }

  // mode === 'incremental' | 'slice'
  const toEnrich: ParsedEntry[] = [];
  const cachedToKeep: CatalogResource[] = [];

  for (const entry of parsedEntries) {
    const existing = healthy(entry);
    if (existing && !refreshAnyway.has(entry.subjectUrl)) {
      cachedToKeep.push({
        ...existing,
        name: entry.name,
        category: entry.category,
        categorySlug: entry.categorySlug,
        ...(entry.categoryGroup
          ? { categoryGroup: entry.categoryGroup, categoryGroupSlug: entry.categoryGroupSlug }
          : {}),
        description: entry.description,
      });
    } else {
      toEnrich.push(entry);
    }
  }

  return { toEnrich, cachedToKeep };
}

/**
 * README files (names in readmes/) that no record points at: left by entries that left
 * the README, or by the other deploy target, which shares the enrichment cache. They
 * would otherwise ship as static files.
 */
export function unreferencedReadmeFiles(fileNames: string[], resources: CatalogResource[]): string[] {
  const referenced = new Set(
    resources.flatMap((r) => (r.readmeHtmlPath?.startsWith('readmes/') ? [r.readmeHtmlPath.slice('readmes/'.length)] : [])),
  );
  return fileNames.filter((name) => name.endsWith('.html') && !referenced.has(name));
}

export function enrichmentFailed(resource: CatalogResource): boolean {
  return resource.enrichmentStatus !== undefined && resource.enrichmentStatus !== 'ok';
}

const TRANSIENT_FAILURES = new Set<EnrichmentStatus>(['rate_limited', 'error']);

export interface FreshEnrichment {
  resource: CatalogResource;
  failure: EnrichFailure | null;
}

// Release assets only ever add prebuilt-binary and UE version signals, so the previous ones
// are merged into the fresh ones. Non-empty fresh funding links came from a FUNDING.yml.
function withPreviousGraphQLData(fresh: CatalogResource, previous: CatalogResource): CatalogResource {
  const upluginMeta =
    fresh.upluginMeta && previous.upluginMeta?.hasPrebuiltBinaries
      ? { ...fresh.upluginMeta, hasPrebuiltBinaries: true }
      : fresh.upluginMeta;
  return {
    ...fresh,
    fundingLinks: fresh.fundingLinks.length > 0 ? fresh.fundingLinks : previous.fundingLinks,
    defaultBranchCommittedAt: previous.defaultBranchCommittedAt,
    latestRelease: previous.latestRelease,
    recentCommits: previous.recentCommits,
    memberProfile: previous.memberProfile,
    imageUrl: previous.imageUrl ?? fresh.imageUrl,
    upluginMeta,
    ueVersions: Array.from(new Set([...fresh.ueVersions, ...previous.ueVersions])),
  };
}

// On a transient failure the failure status is kept, so the entry is retried next run, but
// the published data is the best available: a GraphQL-only failure keeps the fresh repo
// data and takes the previous GraphQL-derived data; a repo or tree failure takes the previous
// record (refreshed with the README's current text). A previous record that was itself a
// failure is no worse than the fresh placeholder, so repeated failures keep the oldest good data.
export function preserveLastGoodData(
  freshlyEnriched: FreshEnrichment[],
  existingCatalog: CatalogOutput | null,
): CatalogResource[] {
  const previousByUrl = new Map<string, CatalogResource>();
  for (const r of existingCatalog?.resources ?? []) {
    previousByUrl.set(r.subjectUrl, r);
  }

  return freshlyEnriched.map(({ resource: fresh, failure }) => {
    const previous = previousByUrl.get(fresh.subjectUrl);
    if (!previous || !failure || !TRANSIENT_FAILURES.has(failure.reason)) {
      return fresh;
    }
    if (failure.stage === 'graphql') {
      return withPreviousGraphQLData(fresh, previous);
    }
    return {
      ...previous,
      id: fresh.id,
      name: fresh.name,
      category: fresh.category,
      categorySlug: fresh.categorySlug,
      ...(fresh.categoryGroup
        ? { categoryGroup: fresh.categoryGroup, categoryGroupSlug: fresh.categoryGroupSlug }
        : {}),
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

const NON_PLUGIN_CATEGORIES = new Set([
  'documents',
  'tutorials',
  'learning',
  'books',
  'articles',
  'videos',
]);
const GITHUB_REPO_URL_RE = /^https:\/\/github\.com\/[^/]+\/[^/]+/i;

/**
 * Returns newly introduced GitHub plugin resources (having a .uplugin manifest
 * and not in docs/tutorial categories) that do not yet have a code review.
 */
export function findNewPluginsForCodeReview(
  newlyEnriched: CatalogResource[],
  existingCatalog: CatalogOutput | null,
  existingReviewIds: Set<string> = new Set(),
): CatalogResource[] {
  if (!existingCatalog) return [];
  const existingIds = new Set(existingCatalog.resources.map((r) => r.id));
  return newlyEnriched.filter(
    (r) =>
      !existingIds.has(r.id) &&
      (r.enrichmentStatus === undefined || r.enrichmentStatus === 'ok') &&
      r.upluginMeta !== null &&
      !NON_PLUGIN_CATEGORIES.has(r.categorySlug.toLowerCase()) &&
      GITHUB_REPO_URL_RE.test(r.subjectUrl) &&
      !r.codeReview &&
      !existingReviewIds.has(r.id),
  );
}
