import { describe, expect, it } from 'vitest';
import {
  findNewPluginsForCodeReview,
  mergeEnrichedResources,
  planEnrich,
  preserveLastGoodData,
} from '../src/lib/incremental.js';
import type { EnrichFailure } from '../src/lib/githubEnricher.js';
import type {
  CatalogOutput,
  CatalogResource,
  EnrichmentFailureReason,
  ParsedEntry,
} from '../src/lib/types.js';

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

describe('incremental handling of failed enrichments', () => {
  const placeholderA: CatalogResource = {
    ...cachedA,
    ...entryA,
    githubStars: 0,
    githubForks: 0,
    lastPushedAt: null,
    license: null,
    headSha: null,
    moduleType: 'unknown',
    hasBuildCs: false,
    updatedAt: '2026-02-01T00:00:00Z',
  };

  function catalogOf(...resources: CatalogResource[]): CatalogOutput {
    return { ...existingCatalog, totalCount: resources.length, resources };
  }

  it.each(['rate_limited', 'error', 'not_found'] as const)(
    're-enriches a cached entry whose previous enrichment was %s',
    (status) => {
      const plan = planEnrich(
        [entryA, entryB],
        catalogOf({ ...placeholderA, enrichmentStatus: status }),
        'incremental',
      );
      expect(plan.toEnrich).toEqual([entryA, entryB]);
      expect(plan.cachedToKeep).toEqual([]);
    },
  );

  it('keeps cached entries marked ok', () => {
    const plan = planEnrich([entryA], catalogOf({ ...cachedA, enrichmentStatus: 'ok' }), 'incremental');
    expect(plan.toEnrich).toEqual([]);
    expect(plan.cachedToKeep).toHaveLength(1);
  });

  it('keeps cached entries from an older catalog that has no enrichmentStatus field', () => {
    const plan = planEnrich([entryA], existingCatalog, 'incremental');
    expect(plan.toEnrich).toEqual([]);
    expect(plan.cachedToKeep[0].githubStars).toBe(50);
    expect(plan.cachedToKeep[0].enrichmentStatus).toBeUndefined();
  });

  function failedResult(
    resource: CatalogResource,
    reason: EnrichmentFailureReason,
    stage: EnrichFailure['stage'],
  ): { resource: CatalogResource; failure: EnrichFailure } {
    return {
      resource: { ...resource, enrichmentStatus: reason },
      failure: { reason, stage, url: 'https://api.github.com/x', httpStatus: 403, detail: 'x' },
    };
  }

  it.each(['rate_limited', 'error'] as const)(
    'keeps the last good data when the repo request fails transiently (%s), marking it stale',
    (status) => {
      const [result] = preserveLastGoodData(
        [failedResult(placeholderA, status, 'repo')],
        catalogOf(cachedA),
      );
      expect(result.githubStars).toBe(50);
      expect(result.headSha).toBe('abc');
      expect(result.license).toBe('MIT');
      expect(result.updatedAt).toBe(cachedA.updatedAt);
      expect(result.enrichmentStatus).toBe(status);
      expect(result.name).toBe('A (Updated)');
      expect(result.description).toBe('Updated desc');
    },
  );

  it('keeps the last good data when the tree request fails transiently', () => {
    const repoOnly: CatalogResource = { ...placeholderA, githubStars: 60 };
    const [result] = preserveLastGoodData(
      [failedResult(repoOnly, 'rate_limited', 'tree')],
      catalogOf(cachedA),
    );
    expect(result.githubStars).toBe(50);
    expect(result.headSha).toBe('abc');
    expect(result.enrichmentStatus).toBe('rate_limited');
  });

  it('keeps the last good data across repeated transient failures', () => {
    const firstFailure = preserveLastGoodData(
      [failedResult(placeholderA, 'rate_limited', 'repo')],
      catalogOf(cachedA),
    );
    const [second] = preserveLastGoodData(
      [failedResult(placeholderA, 'error', 'repo')],
      catalogOf(...firstFailure),
    );
    expect(second.githubStars).toBe(50);
    expect(second.enrichmentStatus).toBe('error');
  });

  describe('when only the GraphQL lookup fails', () => {
    const upluginMeta = {
      modules: [],
      plugins: [],
      supportedTargetPlatforms: [],
      hasPrebuiltBinaries: false,
      upluginPath: 'A.uplugin',
    };
    const previousWithGraphQL: CatalogResource = {
      ...cachedA,
      fundingLinks: [{ platform: 'ko_fi', url: 'https://ko-fi.com/foo' }],
      defaultBranchCommittedAt: '2025-01-02T00:00:00Z',
      latestRelease: {
        tagName: 'v1.0',
        name: 'One',
        publishedAt: '2025-01-03T00:00:00Z',
        url: 'https://github.com/Foo/A/releases/tag/v1.0',
        notes: '- First release',
      },
      recentCommits: [
        {
          sha: 'abc1234',
          headline: 'Initial commit',
          committedAt: '2025-01-02T00:00:00Z',
          url: 'https://github.com/Foo/A/commit/abc1234',
        },
      ],
      memberProfile: {
        login: 'Foo',
        name: 'Foo Person',
        bio: null,
        company: null,
        location: null,
        websiteUrl: null,
        avatarUrl: null,
        socialAccounts: [],
        hasSponsorsListing: false,
      },
      imageUrl: 'https://repository-images.githubusercontent.com/1/custom',
      upluginMeta: { ...upluginMeta, hasPrebuiltBinaries: true },
      ueVersions: ['5.4'],
    };
    const freshA: CatalogResource = {
      ...cachedA,
      ...entryA,
      githubStars: 75,
      headSha: 'fresh-sha',
      ueVersions: ['UE5', '5.6'],
      readmeHtmlPath: 'readmes/a-111111.html',
      fundingLinks: [],
      defaultBranchCommittedAt: null,
      latestRelease: null,
      recentCommits: [],
      memberProfile: null,
      imageUrl: null,
      upluginMeta,
      updatedAt: '2026-03-01T00:00:00Z',
    };

    it.each(['rate_limited', 'error'] as const)(
      'keeps the fresh REST data and the previous GraphQL-derived data (%s)',
      (status) => {
        const [result] = preserveLastGoodData(
          [failedResult(freshA, status, 'graphql')],
          catalogOf(previousWithGraphQL),
        );
        expect(result).toEqual({
          ...freshA,
          fundingLinks: previousWithGraphQL.fundingLinks,
          defaultBranchCommittedAt: previousWithGraphQL.defaultBranchCommittedAt,
          latestRelease: previousWithGraphQL.latestRelease,
          recentCommits: previousWithGraphQL.recentCommits,
          memberProfile: previousWithGraphQL.memberProfile,
          imageUrl: previousWithGraphQL.imageUrl,
          upluginMeta: { ...upluginMeta, hasPrebuiltBinaries: true },
          ueVersions: ['UE5', '5.6', '5.4'],
          enrichmentStatus: status,
        });
      },
    );

    it('keeps fresh FUNDING.yml links rather than the previous ones', () => {
      const fromFundingYml = [{ platform: 'patreon', url: 'https://patreon.com/foo' }];
      const [result] = preserveLastGoodData(
        [failedResult({ ...freshA, fundingLinks: fromFundingYml }, 'error', 'graphql')],
        catalogOf(previousWithGraphQL),
      );
      expect(result.fundingLinks).toEqual(fromFundingYml);
      expect(result.latestRelease).toEqual(previousWithGraphQL.latestRelease);
    });

    it('keeps the fresh README image when the previous record had none', () => {
      const readmeImage = 'https://raw.githubusercontent.com/Foo/A/main/img.png';
      const [result] = preserveLastGoodData(
        [failedResult({ ...freshA, imageUrl: readmeImage }, 'error', 'graphql')],
        catalogOf({ ...previousWithGraphQL, imageUrl: null }),
      );
      expect(result.imageUrl).toBe(readmeImage);
    });

    it('keeps all fresh data when there is no previous record', () => {
      const failed = failedResult(freshA, 'rate_limited', 'graphql');
      const [result] = preserveLastGoodData([failed], null);
      expect(result).toEqual(failed.resource);
    });
  });

  it('does not keep old data for a repo that is now not_found', () => {
    const failed = failedResult(placeholderA, 'not_found', 'repo');
    const [result] = preserveLastGoodData([failed], catalogOf(cachedA));
    expect(result).toBe(failed.resource);
  });

  it('publishes the failure placeholder when there is no previous data', () => {
    const failed = failedResult(placeholderA, 'rate_limited', 'repo');
    expect(preserveLastGoodData([failed], null)).toEqual([failed.resource]);
    expect(preserveLastGoodData([failed], catalogOf())).toEqual([failed.resource]);
  });

  it('leaves successful enrichments untouched', () => {
    const fresh: CatalogResource = { ...cachedA, githubStars: 77, enrichmentStatus: 'ok' };
    expect(preserveLastGoodData([{ resource: fresh, failure: null }], catalogOf(cachedA))).toEqual([
      fresh,
    ]);
  });
});

describe('findNewPluginsForCodeReview', () => {
  const pluginMeta = {
    friendlyName: 'TestPlugin',
    versionName: '1.0',
    engineVersion: '5.5',
    canContainContent: false,
    modules: [],
    plugins: [],
    supportedTargetPlatforms: [],
    hasPrebuiltBinaries: false,
    upluginPath: 'TestPlugin.uplugin',
  };

  const makeCatalog = (...resources: CatalogResource[]): CatalogOutput => ({
    generatedAt: '2026-01-01T00:00:00.000Z',
    sourceRepo: 'ScottKirvan/AwesomeUnrealData',
    totalCount: resources.length,
    categories: [],
    resources,
  });

  const baseB: CatalogResource = {
    ...cachedA,
    ...entryB,
  };

  it('selects only new GitHub plugins with a .uplugin manifest and no prior review', () => {
    const existing = makeCatalog(cachedA);
    const newPlugin: CatalogResource = {
      ...baseB,
      upluginMeta: pluginMeta,
      enrichmentStatus: 'ok',
    };
    const newDocsRepo: CatalogResource = {
      ...baseB,
      id: 'owner-docs-111111',
      subjectUrl: 'https://github.com/owner/docs',
      category: 'Documents',
      categorySlug: 'documents',
      upluginMeta: null,
      enrichmentStatus: 'ok',
    };
    const newDocWithUpluginCategory: CatalogResource = {
      ...baseB,
      id: 'owner-tut-222222',
      subjectUrl: 'https://github.com/owner/tut',
      category: 'Tutorials',
      categorySlug: 'tutorials',
      upluginMeta: pluginMeta,
      enrichmentStatus: 'ok',
    };
    const alreadyInCatalog: CatalogResource = {
      ...cachedA,
      upluginMeta: pluginMeta,
      enrichmentStatus: 'ok',
    };
    const failedNewPlugin: CatalogResource = {
      ...baseB,
      id: 'owner-fail-333333',
      subjectUrl: 'https://github.com/owner/fail',
      upluginMeta: pluginMeta,
      enrichmentStatus: 'rate_limited',
    };
    const alreadyReviewed: CatalogResource = {
      ...baseB,
      id: 'owner-reviewed-444444',
      subjectUrl: 'https://github.com/owner/reviewed',
      upluginMeta: pluginMeta,
      enrichmentStatus: 'ok',
    };

    const hits = findNewPluginsForCodeReview(
      [newPlugin, newDocsRepo, newDocWithUpluginCategory, alreadyInCatalog, failedNewPlugin, alreadyReviewed],
      existing,
      new Set(['owner-reviewed-444444']),
    );
    expect(hits.map((r) => r.id)).toEqual([newPlugin.id]);
  });

  it('returns empty on cold-start rebuilds with no existing catalog', () => {
    const newPlugin: CatalogResource = { ...baseB, upluginMeta: pluginMeta, enrichmentStatus: 'ok' };
    expect(findNewPluginsForCodeReview([newPlugin], null)).toEqual([]);
  });
});

