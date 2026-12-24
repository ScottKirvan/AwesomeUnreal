import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildIntegrationSnippets, loadSavedCodeReview } from '../src/lib/catalog.js';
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

describe('loadSavedCodeReview', () => {
  it('loads saved review JSON by resource id and rejects invalid ids', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'cr-test-'));
    try {
      writeFileSync(
        path.join(dir, 'wjsekrud-mallangphysics-d93b5b.json'),
        JSON.stringify({
          commitSha: 'abc1234',
          codeReview: { scope: 'full', evaluatedAt: '2026-12-24T00:00:00Z', overallScore: 77, buckets: [] },
        }),
      );
      const loaded = loadSavedCodeReview('wjsekrud-mallangphysics-d93b5b', dir);
      expect(loaded?.commitSha).toBe('abc1234');
      expect(loaded?.codeReview.overallScore).toBe(77);
      expect(loadSavedCodeReview('../evil', dir)).toBeNull();
      expect(loadSavedCodeReview('missing-id', dir)).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
