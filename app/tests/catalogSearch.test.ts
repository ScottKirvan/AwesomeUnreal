import { describe, expect, it } from 'vitest';
import { catalogSearchFields, matchesCatalogQuery, normalizeCatalogQuery } from '../src/lib/catalogSearch.js';
import type { CatalogResource } from '../src/lib/types.js';

const resource: CatalogResource = {
  id: 'r', subjectUrl: 'https://github.com/Octo/Über', name: 'Über Voxel', category: 'AI Tools', categorySlug: 'ai',
  categoryGroup: 'Plugins', categoryGroupSlug: 'plugins', description: 'Fast "Marching" Cubes', sourceType: 'github',
  githubOwner: 'Octo', githubRepo: 'Über', githubStars: 0, githubForks: 0, lastPushedAt: null, repoCreatedAt: null,
  isArchived: false, license: null, headSha: null, topics: ['UE5', 'cpp'], fundingLinks: [], ueVersions: [],
  upluginMeta: null, moduleType: 'unknown', hasBuildCs: false, aiReviewSummary: { status: 'stub', summary: null },
  readmeHtmlPath: null, updatedAt: '2026-01-01T00:00:00Z',
  contributors: [{ login: 'Ann', contributions: 1 }, { login: 'Bot[bot]', contributions: 1, isBot: true }, { login: 'Bo', contributions: 1 }],
};

describe('catalogSearchFields', () => {
  it('given a resource, then each searched field is lowercased, with topics and non-bot contributors joined by commas', () => {
    expect(catalogSearchFields(resource)).toEqual({
      name: 'über voxel',
      desc: 'fast "marching" cubes',
      owner: 'octo',
      author: 'octo',
      contributors: 'ann,bo',
      topics: 'ue5,cpp',
      categoryName: 'ai tools',
      categoryGroupName: 'plugins',
    });
  });

  it('given a plugin descriptor with a creator, then the author is the creator', () => {
    const withCreator = { ...resource, upluginMeta: { modules: [], plugins: [], supportedTargetPlatforms: [], hasPrebuiltBinaries: false, upluginPath: 'x', createdBy: 'Maker' } };
    expect(catalogSearchFields(withCreator).author).toBe('maker');
  });
});

describe('matchesCatalogQuery', () => {
  const fields = catalogSearchFields(resource);

  it('given part of one field, in any case, then it matches', () => {
    for (const q of ['ÜB', 'voxel', '"marching"', 'ann,bo', 'ue5,c', 'ai t']) {
      expect(matchesCatalogQuery(fields, normalizeCatalogQuery(` ${q} `)), q).toBe(true);
    }
  });

  it('given text spanning two fields or found nowhere, then it does not match', () => {
    for (const q of ['voxel fast', 'bot', 'octo,ann']) expect(matchesCatalogQuery(fields, q), q).toBe(false);
  });

  it('given an empty query, then everything matches', () => {
    expect(matchesCatalogQuery(fields, normalizeCatalogQuery('   '))).toBe(true);
  });
});
