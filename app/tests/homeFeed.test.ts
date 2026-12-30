import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildCardSearchText,
  buildHomeRows,
  matchesFeedCardFilter,
  normalizeFeedQuery,
  pickQuietGems,
} from '../src/lib/homeFeed.js';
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
  });

  it('splits Full Catalog into Plugins and Resources in the collapsible icon ribbon', () => {
    const home = readFileSync(
      resolve(import.meta.dirname, '../src/pages/preview/home.astro'),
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
    expect(home).toContain('id="feed-search-input"');
    expect(home).toContain('fetchMyWatches');
    expect(home).toContain('fetchStacks');
    expect(home).toContain('/api/ratings-summary');
  });

  it('matches feed cards across title, tags, author, and active tab filter', () => {
    const catalog: CatalogOutput = {
      generatedAt: '2026-12-24T00:00:00Z',
      sourceRepo: 'ScottKirvan/awesome-unreal',
      totalCount: 1,
      categories: [{ name: 'AI & Agents', slug: 'ai-and-agents', count: 1 }],
      resources: [
        makeResource({
          id: 'mcp-1',
          name: 'UnrealMCP',
          category: 'AI & Agents',
          description: 'Model Context Protocol bridge for UE5',
          githubOwner: 'ScottKirvan',
          ueVersions: ['5.7'],
        }),
      ],
    };
    const rows = buildHomeRows(catalog, loadNewsJournal(), '');
    const spotlightCard = rows[0].items[0];
    expect(spotlightCard.subjectUrl).toBe('https://github.com/Foo/Bar');

    const searchText = buildCardSearchText(spotlightCard);
    expect(
      matchesFeedCardFilter(
        { kind: spotlightCard.kind, searchText },
        { kind: 'all', query: normalizeFeedQuery('  UnrealMCP   5.7 ') },
      ),
    ).toBe(true);
    expect(
      matchesFeedCardFilter(
        { kind: spotlightCard.kind, searchText },
        { kind: 'news', query: normalizeFeedQuery('UnrealMCP') },
      ),
    ).toBe(false);
    expect(
      matchesFeedCardFilter(
        { kind: spotlightCard.kind, searchText, hiddenByUser: true },
        { kind: 'all', query: '' },
      ),
    ).toBe(false);
  });
});
