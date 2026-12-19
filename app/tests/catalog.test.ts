import { describe, expect, it } from 'vitest';
import { buildIntegrationSnippets } from '../src/lib/catalog.js';
import type { CatalogResource } from '../src/lib/types.js';

const baseResource: CatalogResource = {
  id: 'foo-myplugin-123456',
  subjectUrl: 'https://github.com/Foo/MyPlugin',
  name: 'MyPlugin',
  category: 'AI',
  categorySlug: 'ai',
  description: 'Desc',
  sourceType: 'github',
  githubOwner: 'Foo',
  githubRepo: 'MyPlugin',
  githubStars: 10,
  githubForks: 2,
  lastPushedAt: null,
  repoCreatedAt: null,
  isArchived: false,
  license: 'MIT',
  headSha: null,
  topics: [],
  fundingLinks: [],
  ueVersions: ['UE5'],
  upluginMeta: {
    modules: [{ name: 'MyPlugin', type: 'Runtime' }],
    plugins: [],
    supportedTargetPlatforms: [],
    hasPrebuiltBinaries: false,
    upluginPath: 'Plugins/CoolPlugin/CoolPlugin.uplugin',
  },
  moduleType: 'runtime',
  hasBuildCs: true,
  aiReviewSummary: { status: 'stub', summary: null },
  readmeHtmlPath: null,
  updatedAt: '2026-01-01T00:00:00Z',
};

describe('buildIntegrationSnippets', () => {
  it('derives plugin name from subfolder .uplugin path for submodule and .uproject snippets', () => {
    const snippets = buildIntegrationSnippets(baseResource);
    expect(snippets.submoduleCmd).toBe(
      'git submodule add https://github.com/Foo/MyPlugin.git Plugins/CoolPlugin',
    );
    expect(JSON.parse(snippets.uprojectJson)).toEqual({
      Name: 'CoolPlugin',
      Enabled: true,
    });
  });

  it('omits git submodule command for external resources', () => {
    const snippets = buildIntegrationSnippets({
      ...baseResource,
      sourceType: 'external',
      subjectUrl: 'https://example.com/tool',
      upluginMeta: null,
    });
    expect(snippets.submoduleCmd).toBeNull();
  });
});
