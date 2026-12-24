import { describe, expect, it } from 'vitest';
import { renderCatalogFeeds } from '../src/lib/catalogFeeds.js';
import { buildCatalogOutput } from '../src/lib/generators.js';
import type { CatalogResource } from '../src/lib/types.js';

function resource(id: string, category: string, categorySlug: string): CatalogResource {
  return {
    id,
    subjectUrl: `https://github.com/Foo/${id}`,
    name: id,
    category,
    categorySlug,
    description: 'desc',
    sourceType: 'github',
    githubOwner: 'Foo',
    githubRepo: id,
    githubStars: 1,
    githubForks: 0,
    lastPushedAt: null,
    repoCreatedAt: null,
    isArchived: false,
    license: null,
    headSha: null,
    topics: [],
    fundingLinks: [],
    ueVersions: [],
    upluginMeta: null,
    moduleType: 'unknown',
    hasBuildCs: false,
    aiReviewSummary: { status: 'stub', commitSha: 'abc123', summary: null },
    readmeHtmlPath: null,
    updatedAt: '2026-01-01T00:00:00Z',
  };
}

const catalog = buildCatalogOutput(
  [resource('a-1', 'AI', 'ai'), resource('b-2', 'Audio', 'audio'), resource('c-3', 'AI', 'ai')],
  'ScottKirvan/awesome-unreal',
  '2026-12-18T15:10:51.075Z',
);

describe('renderCatalogFeeds', () => {
  it('given a catalog, then it renders llms.txt and one feed per category', () => {
    const files = renderCatalogFeeds(catalog, 'https://example.test/app/');

    expect(files.map((f) => f.path)).toEqual(['llms.txt', 'feeds/ai.xml', 'feeds/audio.xml']);
  });

  it('given the app address, then every absolute URL in llms.txt and the feeds starts with it', () => {
    const files = renderCatalogFeeds(catalog, 'https://awesomeunreal.scottkirvan.com/');
    const byPath = new Map(files.map((f) => [f.path, f.content]));

    expect(byPath.get('llms.txt')).toContain(
      '- Full JSON Catalog: https://awesomeunreal.scottkirvan.com/catalog.json',
    );
    expect(byPath.get('llms.txt')).toContain('https://awesomeunreal.scottkirvan.com/feeds/audio.xml');
    const ai = byPath.get('feeds/ai.xml') ?? '';
    expect(ai).toContain('<link>https://awesomeunreal.scottkirvan.com</link>');
    expect(ai).toContain('href="https://awesomeunreal.scottkirvan.com/feeds/ai.xml"');
    expect(ai).toContain('<comments>https://awesomeunreal.scottkirvan.com/resources/a-1</comments>');
    expect(ai).toContain('<comments>https://awesomeunreal.scottkirvan.com/resources/c-3</comments>');
    expect(ai).not.toContain('b-2');
  });

  it('given the GitHub Pages app address, then the URLs match what enrichment wrote before', () => {
    const files = renderCatalogFeeds(catalog, 'https://scottkirvan.github.io/AwesomeUnreal/app/');
    const ai = files.find((f) => f.path === 'feeds/ai.xml')?.content ?? '';

    expect(ai).toContain('<link>https://scottkirvan.github.io/AwesomeUnreal/app</link>');
    expect(ai).toContain(
      'href="https://scottkirvan.github.io/AwesomeUnreal/app/feeds/ai.xml" rel="self"',
    );
  });

  it('given the same catalog built twice, then the feeds are identical (their date is the catalog date)', () => {
    const first = renderCatalogFeeds(catalog, 'https://example.test/');
    const second = renderCatalogFeeds(catalog, 'https://example.test/');

    expect(second).toEqual(first);
    expect(first[1].content).toContain('<lastBuildDate>Fri, 18 Dec 2026 15:10:51 GMT</lastBuildDate>');
  });
});
