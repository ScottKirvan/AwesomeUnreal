import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type {
  CatalogResource,
  CurationDependencyKind,
  CurationOverride,
  ParsedEntry,
} from './types.js';
import { normalizeUeVersions } from './uplugin.js';
import { makeResourceId, normalizeSubjectUrl, parseGitHubRepo } from './url.js';

export interface StagingEntryInput {
  subjectUrl: string;
  name: string;
  category: string;
  categorySlug: string;
  description: string;
}

export interface CurationData {
  stagingEntries: StagingEntryInput[];
  overrides: Record<string, CurationOverride>;
}

const EMPTY_CURATION: CurationData = { stagingEntries: [], overrides: {} };

/** Load curated staging entries and human review overrides from src/data/curation.json, or from filePath. */
export function loadCurationData(filePath?: string): CurationData {
  const candidates = filePath
    ? [filePath]
    : [path.resolve(process.cwd(), 'src/data/curation.json'), path.resolve(process.cwd(), 'app/src/data/curation.json')];
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    try {
      const parsed = JSON.parse(readFileSync(candidate, 'utf8')) as Partial<CurationData>;
      return {
        stagingEntries: Array.isArray(parsed.stagingEntries) ? parsed.stagingEntries : [],
        overrides: parsed.overrides && typeof parsed.overrides === 'object' ? parsed.overrides : {},
      };
    } catch {
      return EMPTY_CURATION;
    }
  }
  return EMPTY_CURATION;
}

/** Convert stagingEntries into ParsedEntry objects marked with isStaging=true. */
export function buildStagingParsedEntries(curation: CurationData): ParsedEntry[] {
  return curation.stagingEntries.map((item) => {
    const subjectUrl = normalizeSubjectUrl(item.subjectUrl);
    const gh = parseGitHubRepo(subjectUrl);
    return {
      id: makeResourceId(subjectUrl, item.name),
      subjectUrl,
      name: item.name,
      category: item.category,
      categorySlug: item.categorySlug,
      description: item.description,
      sourceType: gh ? 'github' : 'external',
      ...(gh ? { githubOwner: gh.owner, githubRepo: gh.repo } : {}),
      isStaging: true,
    };
  });
}

/** Look up a human curation override by resource id or lowercase owner/repo key. */
export function lookupCurationOverride(
  curation: CurationData,
  resource: Pick<CatalogResource, 'id' | 'githubOwner' | 'githubRepo'>,
): CurationOverride | null {
  if (curation.overrides[resource.id]) {
    return curation.overrides[resource.id];
  }
  if (resource.githubOwner && resource.githubRepo) {
    const slug = `${resource.githubOwner}/${resource.githubRepo}`.toLowerCase();
    if (curation.overrides[slug]) return curation.overrides[slug];
  }
  return null;
}

/** Normalize curation flags (supporting both multi-select `flags` and legacy `kind`). */
export function getCurationFlags(curation?: CurationOverride | null): CurationDependencyKind[] {
  if (!curation) return [];
  if (Array.isArray(curation.flags) && curation.flags.length > 0) {
    return curation.flags;
  }
  return curation.kind ? [curation.kind] : [];
}

/** Apply curation.json overrides and field edits onto an array of CatalogResource items. */
export function applyCurationOverrides(
  resources: CatalogResource[],
  curation: CurationData = loadCurationData(),
): CatalogResource[] {
  return resources.map((r) => {
    const curationFlag = lookupCurationOverride(curation, r);
    if (!curationFlag) return r;
    const f = curationFlag.fields;
    return {
      ...r,
      ...(f?.name !== undefined ? { name: f.name } : {}),
      ...(f?.description !== undefined ? { description: f.description } : {}),
      ...(f?.category !== undefined ? { category: f.category } : {}),
      ...(f?.categorySlug !== undefined ? { categorySlug: f.categorySlug } : {}),
      ...(f?.license !== undefined ? { license: f.license } : {}),
      ...(f?.ueVersions !== undefined ? { ueVersions: normalizeUeVersions(f.ueVersions) } : {}),
      ...(f?.moduleType !== undefined ? { moduleType: f.moduleType } : {}),
      ...(f?.topics !== undefined ? { topics: f.topics } : {}),
      ...(f?.isArchived !== undefined ? { isArchived: f.isArchived } : {}),
      curation: curationFlag,
    };
  });
}
