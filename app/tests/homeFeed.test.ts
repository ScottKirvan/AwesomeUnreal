import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  addHiddenFeedEntry,
  parseHiddenFeedEntries,
  removeHiddenFeedEntry,
} from '../src/lib/hiddenFeed.js';
import { buildHomeRows, pickQuietGems } from '../src/lib/homeFeed.js';
import { loadNewsJournal } from '../src/lib/news.js';
import type { CatalogOutput, CatalogResource } from '../src/lib/types.js';

function makeResource(overrides: Partial<CatalogResource>): CatalogResource {
  return {
    id: 'foo-1',
    subjectUrl: 'https://github.com/Foo/Bar',
    name: 'Bar',
    category: 'Utilities',
    categorySlug: 'utilities',
    description: 'Utility plugin.',
    sourceType: 'github',
    githubOwner: 'Foo',
    githubRepo: 'Bar',
    githubStars: 50,
    githubForks: 5,
    lastPushedAt: '2026-12-20T00:00:00Z',
    repoCreatedAt: '2025-01-01T00:00:00Z',
    isArchived: false,
    license: 'MIT',
    headSha: 'abc',
    topics: ['ue5'],
    fundingLinks: [],
    ueVersions: ['5.7'],
    upluginMeta: {
      modules: [],
      plugins: [],
      supportedTargetPlatforms: [],
      hasPrebuiltBinaries: false,
      upluginPath: 'Bar.uplugin',
    },
    moduleType: 'runtime',
    hasBuildCs: true,
    aiReviewSummary: { status: 'stub', summary: null },
    readmeHtmlPath: null,
    updatedAt: '2026-12-20T00:00:00Z',
    ...overrides,
  };
}

describe('homeFeed & FeedCard', () => {
  it('picks non-archived low-star plugins with .uplugin and license as Quiet Gems', () => {
    const gems = pickQuietGems([
      makeResource({ id: 'high', name: 'HighStars', githubStars: 900 }),
      makeResource({ id: 'arch', name: 'Archived', githubStars: 30, isArchived: true }),
      makeResource({ id: 'gem', name: 'QuietGem', githubStars: 42 }),
    ]);

    expect(gems.map((g) => g.name)).toEqual(['QuietGem']);
  });

  it('builds configurable rows that can be reordered by user config', () => {
    const catalog: CatalogOutput = {
      generatedAt: '2026-12-24T00:00:00Z',
      sourceRepo: 'ScottKirvan/awesome-unreal',
      totalCount: 2,
      categories: [{ name: 'Utilities', slug: 'utilities', count: 2 }],
      resources: [
        makeResource({ id: 'r1', name: 'PluginOne', githubStars: 300 }),
        makeResource({ id: 'r2', name: 'PluginTwo', githubStars: 45 }),
      ],
    };
    const news = loadNewsJournal();

    const defaultRows = buildHomeRows(catalog, news, '');
    expect(defaultRows.map((r) => r.id)).toEqual(['spotlight', 'mixed-feed', 'stacks']);

    const reordered = buildHomeRows(catalog, news, '', {
      rowOrder: ['stacks', 'mixed-feed', 'spotlight'],
    });
    expect(reordered.map((r) => r.id)).toEqual(['stacks', 'mixed-feed', 'spotlight']);
  });

  it('renders FeedCard with top hover menu and bottom engagement bar', () => {
    const card = readFileSync(
      resolve(import.meta.dirname, '../src/components/FeedCard.astro'),
      'utf8',
    );
    expect(card).toContain('feed-card-hover-actions');
    expect(card).toContain('kebab-menu');
    expect(card).toContain('Why am I seeing this?');
    expect(card).toContain('upvote-btn');
    expect(card).toContain('downvote-btn');
    expect(card).toContain('copy-link-btn');
    expect(card).toContain('impressions');
    expect(card).toContain('href={item.detailHref} class="open-pill"');
    expect(card).not.toContain('target="_blank"');
    expect(card).toContain('UE Underground');
    expect(card).toContain("item.resourceType === 'plugin' ? 'Plugin' : 'Resource'");
    expect(card).toContain('data-menu-action="toggle-pin"');
  });

  it('places UE Underground in the top 6 spotlight slots and supports pinning to #1', () => {
    const catalog: CatalogOutput = {
      generatedAt: '2026-12-24T00:00:00Z',
      sourceRepo: 'ScottKirvan/awesome-unreal',
      totalCount: 2,
      categories: [{ name: 'Utilities', slug: 'utilities', count: 2 }],
      resources: [
        makeResource({ id: 'p1', name: 'TopPlugin', githubStars: 500, categoryGroupSlug: 'plugins' }),
        makeResource({
          id: 'r1',
          name: 'TopResource',
          githubStars: 200,
          categoryGroupSlug: 'tools-and-integrations',
          upluginMeta: undefined,
        }),
      ],
    };
    const news = loadNewsJournal();
    const undergroundEntries = [
      {
        id: 'site:v1',
        kind: 'site' as const,
        kindLabel: 'Site Update',
        title: 'AwesomeUnreal v1.2.0',
        body: [],
        at: '2026-12-29',
        by: 'AwesomeUnreal',
        href: '/underground/',
        links: [],
      },
    ];

    const unpinned = buildHomeRows(catalog, news, '', { undergroundEntries });
    const spotlightUnpinned = unpinned[0].items;
    const ugIndex = spotlightUnpinned.findIndex((i) => i.kind === 'underground');
    expect(ugIndex).toBeGreaterThanOrEqual(0);
    expect(ugIndex).toBeLessThan(6);
    expect(spotlightUnpinned[0].resourceType).toBe('plugin');
    expect(spotlightUnpinned[2].resourceType).toBe('resource');

    const pinned = buildHomeRows(catalog, news, '', {
      undergroundEntries,
      pinUndergroundFirst: true,
    });
    expect(pinned[0].items[0].kind).toBe('underground');
  });

  it('persists and removes hidden feed entries for the Hidden menu page', () => {
    const empty = parseHiddenFeedEntries('not-json');
    expect(empty).toEqual([]);

    const added = addHiddenFeedEntry([], {
      id: 'ue-underground-top',
      title: 'UE Underground',
      kind: 'underground',
      detailHref: '/underground/',
      authorName: 'AwesomeUnreal',
      hiddenAt: '2026-12-30T00:00:00Z',
    });
    expect(added).toHaveLength(1);
    expect(removeHiddenFeedEntry(added, 'ue-underground-top')).toEqual([]);

    const layout = readFileSync(resolve(import.meta.dirname, '../src/layouts/Layout.astro'), 'utf8');
    expect(layout).not.toContain('href={`${base}/hidden/`}');

    const profile = readFileSync(resolve(import.meta.dirname, '../src/pages/profile.astro'), 'utf8');
    expect(profile).toContain('href={`${base}/hidden/`}');

    const hiddenPage = readFileSync(resolve(import.meta.dirname, '../src/pages/hidden.astro'), 'utf8');
    expect(hiddenPage).not.toContain('Back to Home');
    expect(hiddenPage).not.toMatch(/feed items/i);
  });

  it('splits Full Catalog into Plugins and Resources in the collapsible icon ribbon', () => {
    const home = readFileSync(
      resolve(import.meta.dirname, '../src/pages/index.astro'),
      'utf8',
    );
    expect(home).not.toContain('Full Catalog');
    expect(home).toContain('id="rail-toggle-btn"');
    expect(home).toContain('rail-popout');
    expect(home).toContain('feed-strip');
    expect(home).toContain('strip-end-card');
    expect(home).toContain('?categoryGroup=plugins');
    expect(home).toContain(
      '?categoryGroup=tools-and-integrations,templates-and-sample-projects,assets-and-media,documentation-and-learning',
    );
    expect(home).toContain('fetchMyWatches');
    expect(home).toContain('fetchStacks');
    expect(home).toContain('/api/ratings-summary');
  });
});
