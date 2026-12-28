import { describe, expect, it } from 'vitest';
import { renderCatalogFeeds } from '../src/lib/catalogFeeds.js';
import { buildCatalogOutput, categoryFeedPath, DYNAMIC_FEED_PATH } from '../src/lib/generators.js';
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
    expect(byPath.get('llms.txt')).toContain(
      '- MCP Server (read-only, Streamable HTTP): https://awesomeunreal.scottkirvan.com/mcp',
    );
    const ai = byPath.get('feeds/ai.xml') ?? '';
    expect(ai).toContain('<link>https://awesomeunreal.scottkirvan.com</link>');
    expect(ai).toContain('href="https://awesomeunreal.scottkirvan.com/feeds/ai.xml"');
    expect(ai).toContain('<comments>https://awesomeunreal.scottkirvan.com/resources/a-1</comments>');
    expect(ai).toContain('<comments>https://awesomeunreal.scottkirvan.com/resources/c-3</comments>');
    expect(ai).not.toContain('b-2');
  });

  it('given the same catalog built twice, then the feeds are identical (their date is the catalog date)', () => {
    const first = renderCatalogFeeds(catalog, 'https://example.test/');
    const second = renderCatalogFeeds(catalog, 'https://example.test/');

    expect(second).toEqual(first);
    expect(first[1].content).toContain('<lastBuildDate>Fri, 18 Dec 2026 15:10:51 GMT</lastBuildDate>');
  });

  it('given a category slugged rss, then its feed is not written at feeds/rss.xml, the Worker route, and every link to it agrees', () => {
    const withRss = buildCatalogOutput(
      [resource('r-1', 'RSS', 'rss'), resource('a-1', 'AI', 'ai')],
      'ScottKirvan/awesome-unreal',
      '2026-12-18T15:10:51.075Z',
    );

    const files = renderCatalogFeeds(withRss, 'https://example.test/');
    const paths = files.map((f) => f.path);

    expect(paths).not.toContain(DYNAMIC_FEED_PATH);
    const rssFeed = categoryFeedPath('rss');
    expect(rssFeed).not.toBe(DYNAMIC_FEED_PATH);
    expect(paths).toEqual(['llms.txt', rssFeed, 'feeds/ai.xml']);
    const byPath = new Map(files.map((f) => [f.path, f.content]));
    expect(byPath.get('llms.txt')).toContain(`- RSS (1): https://example.test/${rssFeed}`);
    expect(byPath.get(rssFeed)).toContain(`href="https://example.test/${rssFeed}" rel="self"`);
  });

  it('given any slug, then categoryFeedPath never returns the dynamic feed path and keeps distinct slugs apart', () => {
    const slugs = ['rss', 'ai', 'rss-feeds', 'a', '_rss', 'rss_'];
    const feedPaths = slugs.map(categoryFeedPath);

    expect(feedPaths).not.toContain(DYNAMIC_FEED_PATH);
    expect(new Set(feedPaths).size).toBe(slugs.length);
  });
});
