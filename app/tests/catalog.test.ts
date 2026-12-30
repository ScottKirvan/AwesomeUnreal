import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadSavedCodeReview, siteResources } from '../src/lib/catalog.js';
import { loadCurationData } from '../src/lib/curation.js';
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

describe('siteResources', () => {
  const curation = {
    overrides: {
      'foo-myplugin-123456': {
        status: 'approved' as const, note: '', reviewedAt: '2026-01-01T00:00:00Z', fields: { license: 'Apache-2.0' },
      },
      'foo/rejected': { status: 'rejected' as const, note: 'Not UE', reviewedAt: '2026-01-01T00:00:00Z' },
    },
  };
  const rejected: CatalogResource = {
    ...baseResource, id: 'rej', subjectUrl: 'https://github.com/Foo/Rejected', githubRepo: 'Rejected',
  };
  const raw: CatalogResource[] = [{ ...baseResource, ueVersions: ['5.07', 'ue5', ' 5.4.1 '] }, rejected];
  const noReviews = path.join(tmpdir(), 'no-such-code-reviews-dir');

  it('given catalog.json records, then they are what the site shows: curation applied, UE versions normalized, rejected removed', () => {
    const [shown, ...rest] = siteResources(raw, { curation, reviewsDir: noReviews });

    expect(rest).toEqual([]);
    expect(shown.license).toBe('Apache-2.0');
    expect(shown.curation?.status).toBe('approved');
    expect(shown.ueVersions).toEqual(['5.7', 'UE5', '5.4']);
  });

  it('given includeRejected, then rejected records are kept with their curation, in catalog order', () => {
    const shown = siteResources(raw, { curation, reviewsDir: noReviews, includeRejected: true });

    expect(shown.map((r) => r.id)).toEqual(['foo-myplugin-123456', 'rej']);
    expect(shown[1].curation?.status).toBe('rejected');
  });

  it('given a saved code review, then it is overlaid as the site shows it', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'site-resources-'));
    try {
      const codeReview = { scope: 'tree', evaluatedAt: '2026-01-01T00:00:00Z', overallScore: 90, buckets: [] };
      writeFileSync(path.join(dir, `${baseResource.id}.json`), JSON.stringify({ commitSha: 'abc', branch: 'main', codeReview }));
      const [shown] = siteResources(raw, { curation, reviewsDir: dir });
      expect(shown.codeReview).toEqual({ ...codeReview, branch: 'main' });
      expect(shown.aiReviewSummary.commitSha).toBe('abc');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('loadCurationData', () => {
  it('given a file path, then it reads that file', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'curation-'));
    try {
      const file = path.join(dir, 'curation.json');
      writeFileSync(file, JSON.stringify({ overrides: { a: { note: 'x', reviewedAt: 'y' } } }));
      expect(loadCurationData(file).overrides).toEqual({ a: { note: 'x', reviewedAt: 'y' } });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('given an old file that still lists stagingEntries, then only its overrides are loaded: published submissions are the only Staging listings', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'curation-'));
    try {
      const file = path.join(dir, 'curation.json');
      const stale = { subjectUrl: 'https://github.com/a/b', name: 'B', category: 'AI', categorySlug: 'ai', description: 'x' };
      writeFileSync(file, JSON.stringify({ stagingEntries: [stale], overrides: { a: { note: 'x', reviewedAt: 'y' } } }));
      expect(loadCurationData(file)).toEqual({ overrides: { a: { note: 'x', reviewedAt: 'y' } } });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
