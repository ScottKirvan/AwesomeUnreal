import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { applyCurationOverrides, loadCurationData, type CurationData } from './curation.js';
import { normalizeUeVersions } from './uplugin.js';
import type { CatalogOutput, CatalogResource, CodeReviewReport } from './types.js';

export interface SavedCodeReviewRecord {
  commitSha?: string;
  branch?: string;
  codeReview: CodeReviewReport;
}

export function loadSavedCodeReview(
  resourceId: string,
  reviewsDir = path.resolve(process.cwd(), 'data/code-reviews'),
): SavedCodeReviewRecord | null {
  if (!/^[a-z0-9-]+$/i.test(resourceId)) return null;
  const filePath = path.join(reviewsDir, `${resourceId}.json`);
  if (!existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as SavedCodeReviewRecord;
    if (!parsed?.codeReview?.buckets) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function loadCatalog(options: { includeRejected?: boolean } = {}): CatalogOutput {
  const catalogPath = path.resolve(process.cwd(), 'public/catalog.json');
  if (!existsSync(catalogPath)) {
    return {
      generatedAt: new Date().toISOString(),
      sourceRepo: 'ScottKirvan/awesome-unreal',
      totalCount: 0,
      categories: [],
      resources: [],
    };
  }
  const raw = readFileSync(catalogPath, 'utf8');
  const parsed = JSON.parse(raw) as CatalogOutput;
  const resources = siteResources(parsed.resources, options);
  return {
    ...parsed,
    totalCount: resources.length,
    resources,
  };
}

export interface SiteResourceOptions {
  curation?: CurationData;
  reviewsDir?: string;
  includeRejected?: boolean;
}

/**
 * catalog.json's resources as the site shows them: curation.json applied, UE versions
 * normalized, saved code reviews overlaid and, unless includeRejected, rejected ones removed.
 */
export function siteResources(
  resources: CatalogResource[],
  options: SiteResourceOptions = {},
): CatalogResource[] {
  const overlaid = applyCurationOverrides(resources, options.curation ?? loadCurationData()).map((r) => {
    const saved = loadSavedCodeReview(r.id, options.reviewsDir);
    return {
      ...r,
      ueVersions: normalizeUeVersions(r.ueVersions ?? []),
      ...(saved
        ? {
            codeReview: saved.branch
              ? { ...saved.codeReview, branch: saved.branch }
              : saved.codeReview,
            aiReviewSummary: {
              ...r.aiReviewSummary,
              ...(saved.commitSha ? { commitSha: saved.commitSha } : {}),
            },
          }
        : {}),
    };
  });
  return options.includeRejected ? overlaid : overlaid.filter((r) => r.curation?.status !== 'rejected');
}

export function loadReadmeHtml(readmeHtmlPath: string | null): string | null {
  if (!readmeHtmlPath) return null;
  const fullPath = path.resolve(process.cwd(), 'public', readmeHtmlPath);
  if (!existsSync(fullPath)) return null;
  return readFileSync(fullPath, 'utf8');
}

export function buildIntegrationSnippets(resource: CatalogResource): {
  submoduleCmd: string | null;
  uprojectJson: string;
} {
  const pluginName =
    resource.upluginMeta?.upluginPath.split('/').pop()?.replace(/\.uplugin$/i, '') ||
    resource.githubRepo ||
    resource.name.replace(/[^a-zA-Z0-9]/g, '');

  const submoduleCmd =
    resource.sourceType === 'github'
      ? `git submodule add ${resource.subjectUrl}.git Plugins/${pluginName}`
      : null;

  const uprojectJson = JSON.stringify(
    {
      Name: pluginName,
      Enabled: true,
    },
    null,
    2,
  );

  return { submoduleCmd, uprojectJson };
}
