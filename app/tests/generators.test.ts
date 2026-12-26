import { describe, expect, it } from 'vitest';
import { buildCatalogOutput, generateCategoryRss, generateLlmsTxt } from '../src/lib/generators.js';
import type { CatalogResource } from '../src/lib/types.js';

const sampleResource: CatalogResource = {
  id: 'foo-bar-123456',
  subjectUrl: 'https://github.com/Foo/Bar',
  name: 'Bar & Grill',
  category: 'AI',
  categorySlug: 'ai',
  description: 'A <fast> AI plugin',
  sourceType: 'github',
  githubOwner: 'Foo',
  githubRepo: 'Bar',
  githubStars: 100,
  githubForks: 12,
  lastPushedAt: '2025-02-01T00:00:00Z',
  repoCreatedAt: '2024-01-01T00:00:00Z',
  isArchived: false,
  license: 'MIT',
  headSha: 'abc123',
  topics: [],
  fundingLinks: [],
  ueVersions: ['UE5', '5.5'],
  upluginMeta: null,
  moduleType: 'runtime',
  hasBuildCs: true,
  aiReviewSummary: { status: 'stub', commitSha: 'abc123', summary: null },
  readmeHtmlPath: null,
  updatedAt: '2026-01-01T00:00:00Z',
};

describe('generators', () => {
  it('builds catalog output with category counts', () => {
    const catalog = buildCatalogOutput([sampleResource], 'ScottKirvan/awesome-unreal', '2026-01-01');
    expect(catalog.totalCount).toBe(1);
    expect(catalog.categories).toEqual([{ name: 'AI', slug: 'ai', count: 1 }]);
  });

  it('generates llms.txt with catalog and feed URLs', () => {
    const catalog = buildCatalogOutput([sampleResource], 'ScottKirvan/awesome-unreal', '2026-01-01');
    const txt = generateLlmsTxt(catalog, 'https://awesomeunreal.scottkirvan.com');
    expect(txt).toContain('https://awesomeunreal.scottkirvan.com/catalog.json');
    expect(txt).toContain('https://awesomeunreal.scottkirvan.com/feeds/ai.xml');
  });

  it('generates valid XML RSS with escaped characters', () => {
    const rss = generateCategoryRss(
      'AI',
      'ai',
      [sampleResource],
      'https://awesomeunreal.scottkirvan.com',
      'Thu, 01 Jan 2026 00:00:00 GMT',
    );
    expect(rss).toContain('<title>Bar &amp; Grill</title>');
    expect(rss).toContain('A &lt;fast&gt; AI plugin');
    expect(rss).toContain('https://awesomeunreal.scottkirvan.com/feeds/ai.xml');
  });

  it('given text with characters XML 1.0 forbids, then they are left out and the rest is kept', () => {
    const rss = generateCategoryRss(
      'AI\u0007',
      'ai',
      [{ ...sampleResource, name: 'Bad\u0000\u0001\u000b\u001f\ufffe\ud800 Name \u00e9\t', description: 'Tab\tok\u0008' }],
      'https://example.test/',
      'Thu, 01 Jan 2026 00:00:00 GMT',
    );

    expect(rss).not.toMatch(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/u);
    expect(rss).toContain('<title>Bad Name \u00e9\t</title>');
    expect(rss).toContain('<title>Awesome Unreal — AI</title>');
    expect(rss).toContain('Tab\tok');
  });
});
