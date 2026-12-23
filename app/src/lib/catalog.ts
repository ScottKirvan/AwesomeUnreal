import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { applyCurationOverrides } from './curation.js';
import { normalizeUeVersions } from './uplugin.js';
import type { CatalogOutput, CatalogResource } from './types.js';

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
  const overlaid = applyCurationOverrides(parsed.resources).map((r) => ({
    ...r,
    ueVersions: normalizeUeVersions(r.ueVersions ?? []),
  }));
  const resources = options.includeRejected
    ? overlaid
    : overlaid.filter((r) => r.curation?.status !== 'rejected');
  return {
    ...parsed,
    totalCount: resources.length,
    resources,
  };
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
