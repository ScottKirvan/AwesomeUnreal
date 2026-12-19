import { describe, expect, it } from 'vitest';
import { mergeEnrichedResources, planEnrich } from '../src/lib/incremental.js';
import type { CatalogOutput, CatalogResource, ParsedEntry } from '../src/lib/types.js';

const entryA: ParsedEntry = {
  id: 'a-111111',
  subjectUrl: 'https://github.com/Foo/A',
  name: 'A (Updated)',
  category: 'AI',
  categorySlug: 'ai',
  description: 'Updated desc',
  sourceType: 'github',
  githubOwner: 'Foo',
  githubRepo: 'A',
};

const entryB: ParsedEntry = {
  id: 'b-222222',
  subjectUrl: 'https://github.com/Foo/B',
  name: 'B',
  category: 'Tools',
  categorySlug: 'tools',
  description: 'New item',
  sourceType: 'github',
  githubOwner: 'Foo',
  githubRepo: 'B',
};

const cachedA: CatalogResource = {
  ...entryA,
  name: 'A',
  description: 'Old desc',
  githubStars: 50,
  githubForks: 4,
  lastPushedAt: '2025-01-01T00:00:00Z',
  repoCreatedAt: '2024-01-01T00:00:00Z',
  isArchived: false,
  license: 'MIT',
  headSha: 'abc',
  topics: [],
  fundingLinks: [],
  ueVersions: ['UE5'],
  upluginMeta: null,
  moduleType: 'runtime',
  hasBuildCs: true,
  aiReviewSummary: { status: 'stub', summary: null },
  readmeHtmlPath: null,
  updatedAt: '2026-01-01T00:00:00Z',
};

const existingCatalog: CatalogOutput = {
  generatedAt: '2026-01-01T00:00:00Z',
  sourceRepo: 'ScottKirvan/awesome-unreal',
  totalCount: 1,
  categories: [{ name: 'AI', slug: 'ai', count: 1 }],
  resources: [cachedA],
};

describe('planEnrich & mergeEnrichedResources', () => {
  it('enriches only new entries in incremental mode while updating README text on cached items', () => {
    const plan = planEnrich([entryA, entryB], existingCatalog, 'incremental');
    expect(plan.toEnrich).toEqual([entryB]);
    expect(plan.cachedToKeep).toHaveLength(1);
    expect(plan.cachedToKeep[0].name).toBe('A (Updated)');
    expect(plan.cachedToKeep[0].githubStars).toBe(50);

    const freshB: CatalogResource = { ...cachedA, ...entryB, githubStars: 99 };
    const merged = mergeEnrichedResources([entryA, entryB], plan.cachedToKeep, [freshB]);
    expect(merged.map((r) => r.id)).toEqual(['a-111111', 'b-222222']);
  });

  it('enriches only the targeted entry in single mode', () => {
    const plan = planEnrich([entryA, entryB], existingCatalog, 'single', 'a-111111');
    expect(plan.toEnrich).toEqual([entryA]);
    expect(plan.cachedToKeep).toEqual([]);
  });

  it('throws in single mode when target is missing', () => {
    expect(() => planEnrich([entryA], existingCatalog, 'single', 'missing-id')).toThrow(
      /Target not found/,
    );
  });
});
