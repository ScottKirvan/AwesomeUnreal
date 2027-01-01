import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  addHiddenFeedEntry,
  parseHiddenFeedEntries,
  removeHiddenFeedEntry,
} from '../src/lib/hiddenFeed.js';
import {
  buildCodeReviewStandouts,
  buildHomeRows,
  buildUndergroundSpotlight,
  packBentoTiles,
  pickQuietGems,
} from '../src/lib/homeFeed.js';
import { loadNewsJournal } from '../src/lib/news.js';
import { buildJournalLayout } from '../src/lib/newsIngestor.js';
import type { CatalogOutput, CatalogResource } from '../src/lib/types.js';
import { undergroundAnchorId } from '../src/lib/underground.js';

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

  describe('given a catalog and news with no community activity', () => {
    const catalog: CatalogOutput = {
      generatedAt: '2026-12-24T00:00:00Z',
      sourceRepo: 'ScottKirvan/awesome-unreal',
      totalCount: 2,
      categories: [{ name: 'Utilities', slug: 'utilities', count: 2 }],
      resources: [
        makeResource({ id: 'r1', name: 'PluginOne', githubStars: 300 }),
        makeResource({ id: 'r2', name: 'PluginTwo', githubStars: 0 }),
      ],
    };
    const items = buildHomeRows(catalog, loadNewsJournal(), '').flatMap((row) => row.items);

    it('then no card carries engagement counts, since only the live API knows them', () => {
      expect(items.length).toBeGreaterThan(0);
      for (const item of items) expect(item).not.toHaveProperty('stats');
    });

    it('then the feed shows no review cards, since nobody has written a review', () => {
      expect(items.filter((item) => item.kind === 'review')).toEqual([]);
    });

    it('then the stacks row starts empty, since stacks come only from the live API', () => {
      const rows = buildHomeRows(catalog, loadNewsJournal(), '');
      expect(rows.find((row) => row.id === 'stacks')?.items).toEqual([]);
    });

    it('given no news at all, then the feed has no news cards rather than invented ones', () => {
      const empty = buildJournalLayout([], { sourcesOk: [], sourcesFailed: [] });
      const noNews = buildHomeRows(catalog, empty, '').flatMap((row) => row.items);
      expect(noNews.filter((item) => item.kind === 'news')).toEqual([]);
    });
  });

  it('given a plugin whose newest version is a catalog label such as UE5, then its card tag says UE once', () => {
    const catalog: CatalogOutput = {
      generatedAt: '2026-12-24T00:00:00Z',
      sourceRepo: 'ScottKirvan/awesome-unreal',
      totalCount: 2,
      categories: [{ name: 'Utilities', slug: 'utilities', count: 2 }],
      resources: [
        makeResource({ id: 'label', name: 'LabelledPlugin', githubStars: 300, ueVersions: ['UE5'] }),
        makeResource({ id: 'bare', name: 'BarePlugin', githubStars: 250, ueVersions: ['5.4'] }),
      ],
    };
    const cards = buildHomeRows(catalog, loadNewsJournal(), '').flatMap((row) => row.items);
    const tagsOf = (title: string) => cards.find((c) => c.title === title)?.tags;

    expect(tagsOf('LabelledPlugin')).toContain('UE5');
    expect(tagsOf('LabelledPlugin')).not.toContain('UE UE5');
    expect(tagsOf('BarePlugin')).toContain('UE 5.4');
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
    expect(defaultRows.map((r) => r.id)).toEqual(['spotlight', 'mixed-feed', 'stacks', 'creators']);

    const reordered = buildHomeRows(catalog, news, '', {
      rowOrder: ['stacks', 'mixed-feed', 'spotlight'],
    });
    expect(reordered.map((r) => r.id)).toEqual(['stacks', 'mixed-feed', 'spotlight', 'creators']);
  });

  it("links the Spotlight row's View All to the Catalog Explorer", () => {
    const catalog: CatalogOutput = {
      generatedAt: '2026-12-24T00:00:00Z',
      sourceRepo: 'ScottKirvan/awesome-unreal',
      totalCount: 1,
      categories: [{ name: 'Utilities', slug: 'utilities', count: 1 }],
      resources: [makeResource({ id: 'r1', name: 'PluginOne' })],
    };

    for (const [base, expected] of [['/', '/explore/'], ['/sub/', '/sub/explore/'], ['', '/explore/']]) {
      const spotlight = buildHomeRows(catalog, loadNewsJournal(), base).find((r) => r.id === 'spotlight');
      expect(spotlight?.actionHref, base).toBe(expected);
    }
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
    expect(card).toContain("item.authorName === 'Au' ? 'Au'");
    expect(card).toContain('ug-card-headlines');
    expect(card).toContain('{!isUndergroundHeadlines && (');
    expect(card).toContain('data-engagement-key={isUndergroundHeadlines ? undefined : item.subjectUrl || item.id}');
    const ugBranch = card.match(/\{isUndergroundHeadlines \? \(([\s\S]*?)\) : \(/)?.[1] ?? '';
    expect(ugBranch).toContain('ug-card-headlines');
    expect(ugBranch).not.toContain('<h3');
  });

  it('builds UE Underground as an Au headline-list card linking to /underground/#ug-... anchors', () => {
    const catalog: CatalogOutput = {
      generatedAt: '2026-12-24T00:00:00Z',
      sourceRepo: 'ScottKirvan/awesome-unreal',
      totalCount: 1,
      categories: [{ name: 'Utilities', slug: 'utilities', count: 1 }],
      resources: [makeResource({ id: 'p1', name: 'TopPlugin', githubStars: 500, categoryGroupSlug: 'plugins' })],
    };
    const news = loadNewsJournal();
    const undergroundEntries = Array.from({ length: 12 }, (_, idx) => ({
      id: `site:v${idx + 1}`,
      kind: 'site' as const,
      kindLabel: 'Site Update',
      title: `Dispatch ${idx + 1}`,
      body: [],
      at: '2026-12-29',
      by: 'AwesomeUnreal',
      href: '/underground/',
      links: [],
    }));

    const rows = buildHomeRows(catalog, news, '/app', { undergroundEntries });
    const ugCard = rows[0].items.find((i) => i.kind === 'underground');
    expect(ugCard).toBeDefined();
    expect(ugCard?.authorName).toBe('Au');
    expect(ugCard?.authorHandle).toBe('Au');
    expect(ugCard?.tags).toEqual([]);
    expect(ugCard?.metaText).toBe('');
    expect(ugCard?.excerpt).toBeUndefined();
    expect(ugCard?.undergroundHeadlines).toHaveLength(10);
    expect(ugCard?.undergroundHeadlines?.[0]).toEqual({
      title: 'Dispatch 1',
      href: '/app/underground/#ug-site-v1',
    });

    expect(undergroundAnchorId('release:foo-1:v2.0')).toBe('ug-release-foo-1-v2-0');
    expect(undergroundAnchorId('site:v1')).toBe('ug-site-v1');

    const undergroundPage = readFileSync(
      resolve(import.meta.dirname, '../src/pages/underground.astro'),
      'utf8',
    );
    expect(undergroundPage).toContain('id={undergroundAnchorId(e.id)}');
    expect(undergroundPage).toContain('window.location.hash');
    expect(undergroundPage).toContain('hashchange');
    expect(undergroundPage).toContain("setAttribute('aria-expanded', String(expand))");
    expect(undergroundPage).toContain("expand ? 'less' : 'more…'");
    expect(undergroundPage).toContain('scrollIntoView');
    expect(undergroundPage).toContain('scroll-margin-top');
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

    const hiddenPage = readFileSync(resolve(import.meta.dirname, '../src/pages/hidden.astro'), 'utf8');
    expect(hiddenPage).not.toContain('Back to Home');
    expect(hiddenPage).not.toMatch(/feed items/i);
  });

  it('splits Full Catalog into Plugins and Resources in the collapsible icon ribbon', () => {
    const layout = readFileSync(
      resolve(import.meta.dirname, '../src/layouts/Layout.astro'),
      'utf8',
    );
    const home = readFileSync(
      resolve(import.meta.dirname, '../src/pages/index.astro'),
      'utf8',
    );
    expect(layout).not.toContain('Full Catalog');
    expect(layout).toContain('id="rail-toggle-btn"');
    expect(layout).toContain('rail-popout');
    expect(layout).toContain('?categoryGroup=plugins');
    expect(layout).toContain(
      '?categoryGroup=tools-and-integrations,templates-and-sample-projects,assets-and-media,documentation-and-learning',
    );
    expect(home).toContain('feed-strip');
    expect(home).toContain('strip-end-card');
    expect(home).toContain('fetchMyWatches');
    expect(home).toContain('fetchStacks');
    expect(home).toContain('/api/ratings-summary');
    expect(home).toContain('feed-strip--mixed-bento');
    expect(home).toContain('packBentoTiles');
    expect(home).toContain('grid-column:');
    expect(home).toContain('grid-row:');
    expect(home).toContain('is-filtered');
    expect(home).toContain('underground-picks-section');
    expect(home).not.toContain('Underground &amp; Code-Reviewed Picks');
    expect(home).not.toContain('Underground & Code-Reviewed Picks');
    expect(home).toContain('Code Review Standouts');
    expect(home).toContain('From the Underground');
    expect(home).toContain('Explore Underground →');
  });

  it('builds creators row with Sponsor tag and Top plugin, plus standouts and underground spotlight', () => {
    const catalog: CatalogOutput = {
      generatedAt: '2026-12-24T00:00:00Z',
      sourceRepo: 'ScottKirvan/awesome-unreal',
      totalCount: 2,
      categories: [{ name: 'Utilities', slug: 'utilities', count: 2 }],
      resources: [
        makeResource({
          id: 'p-1',
          name: 'AsyncLoadingScreen',
          githubOwner: 'trdwll',
          githubStars: 600,
          hasBuildCs: true,
          license: 'MIT',
          codeReview: { scope: 'full', evaluatedAt: '2026-12-20T00:00:00Z', overallScore: 92, buckets: [] },
          memberProfile: {
            login: 'trdwll',
            name: 'Truong Bui',
            bio: 'UE5 loading & UI systems',
            company: null,
            location: null,
            websiteUrl: null,
            avatarUrl: 'https://example.com/avatar.png',
            socialAccounts: [],
            hasSponsorsListing: true,
          },
        }),
        makeResource({
          id: 'p-2',
          name: 'FlowGraph',
          githubOwner: 'MothCocoon',
          githubStars: 950,
          hasBuildCs: true,
          license: 'MIT',
          codeReview: { scope: 'full', evaluatedAt: '2026-12-20T00:00:00Z', overallScore: 89, buckets: [] },
        }),
      ],
    };
    const news = loadNewsJournal();
    const rows = buildHomeRows(catalog, news, '/app');
    const creatorsRow = rows.find((r) => r.id === 'creators');
    expect(creatorsRow?.layout).toBe('creators-row');
    expect(creatorsRow?.items[0].title).toBe('Truong Bui');
    expect(creatorsRow?.items[0].metaText).toBe('Top: AsyncLoadingScreen');
    expect(creatorsRow?.items[0].tags).toContain('Sponsor');

    const standouts = buildCodeReviewStandouts(catalog, '/app', 4);
    expect(standouts).toHaveLength(2);
    expect(standouts[0]).toMatchObject({
      id: 'p-1',
      name: 'AsyncLoadingScreen',
      score: 92,
      lang: 'C++',
      license: 'MIT',
      detailHref: '/app/resources/p-1/',
    });

    const spotlight = buildUndergroundSpotlight(
      [
        {
          id: 'site:v1',
          kind: 'site',
          kindLabel: 'Site Update',
          title: 'Procedural Nanite Wind',
          body: ['Procedural wind vectors applied dynamically.'],
          at: '2026-12-29',
          by: 'AwesomeUnreal',
          href: '/underground/',
          links: [],
        },
      ],
      catalog,
      news,
      '/app',
    );
    expect(spotlight).toMatchObject({
      id: 'site:v1',
      title: 'Procedural Nanite Wind',
      excerpt: 'Procedural wind vectors applied dynamically.',
      href: '/app/underground/#ug-site-v1',
    });
  });

  it('filters corporate GitHub accounts out of creators and groups mixed bento columns', () => {
    const catalog: CatalogOutput = {
      generatedAt: '2026-12-24T00:00:00Z',
      sourceRepo: 'ScottKirvan/awesome-unreal',
      totalCount: 4,
      categories: [{ name: 'Utilities', slug: 'utilities', count: 4 }],
      resources: [
        makeResource({ id: 'corp-1', name: 'UnrealEngineTool', githubOwner: 'EpicGames', githubStars: 5000 }),
        makeResource({ id: 'corp-2', name: 'MsToolkit', githubOwner: 'microsoft', githubStars: 3000 }),
        makeResource({
          id: 'corp-3',
          name: 'StudioPlugin',
          githubOwner: 'acme-studio',
          githubStars: 2000,
          upluginMeta: {
            createdBy: 'Acme Interactive LLC',
            modules: [],
            plugins: [],
            supportedTargetPlatforms: [],
            hasPrebuiltBinaries: false,
            upluginPath: 'StudioPlugin.uplugin',
          },
        }),
        makeResource({ id: 'indie-1', name: 'IndieTool', githubOwner: 'mordentral', githubStars: 400 }),
      ],
    };
    const news = loadNewsJournal();
    const rows = buildHomeRows(catalog, news, '/app');
    const creatorsRow = rows.find((r) => r.id === 'creators');
    expect(creatorsRow?.items.map((i) => i.authorHandle)).toEqual(['@mordentral']);

    const mixedRow = rows.find((r) => r.id === 'mixed-feed');
    const tiles = packBentoTiles(mixedRow?.items ?? [], 4);
    expect(tiles.length).toBeGreaterThan(0);

    const occupied = new Set<string>();
    for (const tile of tiles) {
      expect(tile.colStart).toBeGreaterThanOrEqual(1);
      expect(tile.rowStart).toBeGreaterThanOrEqual(1);
      expect(tile.rowStart + tile.rowSpan - 1).toBeLessThanOrEqual(4);

      if (tile.item.kind === 'news' && tile.item.span === 'wide') {
        expect([tile.colSpan, tile.rowSpan]).toEqual([2, 2]);
      } else if (tile.item.kind === 'review' || tile.item.kind === 'news') {
        expect([tile.colSpan, tile.rowSpan]).toEqual([2, 1]);
      } else if (tile.item.kind === 'resource' || tile.item.kind === 'stack') {
        expect([tile.colSpan, tile.rowSpan]).toEqual([1, 2]);
      } else {
        expect([tile.colSpan, tile.rowSpan]).toEqual([1, 1]);
      }

      for (let c = tile.colStart; c < tile.colStart + tile.colSpan; c += 1) {
        for (let r = tile.rowStart; r < tile.rowStart + tile.rowSpan; r += 1) {
          const key = `${c},${r}`;
          expect(occupied.has(key)).toBe(false);
          occupied.add(key);
        }
      }
    }
  });

  it('wires in-page Plugins/Resources catalog panel, pop-out filter dialog, and live search on /', () => {
    const layout = readFileSync(
      resolve(import.meta.dirname, '../src/layouts/Layout.astro'),
      'utf8',
    );
    const home = readFileSync(
      resolve(import.meta.dirname, '../src/pages/index.astro'),
      'utf8',
    );
    expect(layout).toContain('data-rail-view="home"');
    expect(layout).toContain('data-rail-view="plugins"');
    expect(layout).toContain('data-rail-view="resources"');
    expect(home).not.toContain('href={`${base}/explore/?categoryGroup=plugins`}');
    expect(home).not.toContain('window.location.replace(`${base}/explore/');
    expect(home).toContain('id="home-catalog-panel"');
    expect(home).toContain('id="home-catalog-grid"');
    expect(home).toContain('id="maintainer-results"');
    expect(home).toContain('id="maintainer-grid"');
    expect(home).toContain('id="news-results"');
    expect(home).toContain('class="news-search-grid"');
    expect(home).toContain('id="catalog-resources-heading"');
    expect(home).toContain('fetchCommunityMembers');
    expect(home).toContain('resolveMissingMemberProfiles');
    expect(home).toContain('appendUniqueTokens');
    expect(home).toContain('id="catalog-filters-btn"');
    expect(home).toContain('id="catalog-filters-count"');
    expect(home).toContain('id="catalog-filter-dialog"');
    expect(home).toContain('id="catalog-filter-popover"');
    expect(home).toContain('id="catalog-sort-select"');
    expect(home).toContain('id="catalog-filter-archived"');
    expect(home).toContain('id="catalog-clear-filters-btn"');
    expect(home).toContain('id="catalog-filter-done-btn"');
    expect(home).toContain('catalogSearchFields');
    expect(home).toContain('normalizeCatalogQuery');
    expect(home).toContain('matchesCatalogQuery');
    expect(home).toContain('groupCategories');
    expect(home).toContain('sortUeVersionsDesc');
    expect(home).toContain('compareByKey');
  });

  it('packs 2x2, 2x1, 1x2, and 1x1 bento tiles deterministically with zero overlaps', () => {
    const mk = (id: string, kind: 'news' | 'review' | 'resource' | 'stack' | 'quiet-gem', span?: 'wide') => ({
      id,
      kind,
      title: id,
      detailHref: `/items/${id}/`,
      authorName: 'Author',
      tags: [],
      metaText: 'Now',
      reason: 'Test',
      span,
    });

    const tiles = packBentoTiles(
      [
        mk('lead-news', 'news', 'wide'),
        mk('rev-1', 'review'),
        mk('vid-1', 'news'),
        mk('rel-1', 'resource'),
        mk('gem-1', 'quiet-gem'),
        mk('gem-2', 'quiet-gem'),
        mk('stack-1', 'stack'),
      ],
      4,
    );

    expect(
      tiles.map((t) => ({
        id: t.item.id,
        colStart: t.colStart,
        colSpan: t.colSpan,
        rowStart: t.rowStart,
        rowSpan: t.rowSpan,
      })),
    ).toEqual([
      { id: 'lead-news', colStart: 1, colSpan: 2, rowStart: 1, rowSpan: 2 },
      { id: 'rev-1', colStart: 1, colSpan: 2, rowStart: 3, rowSpan: 1 },
      { id: 'vid-1', colStart: 1, colSpan: 2, rowStart: 4, rowSpan: 1 },
      { id: 'rel-1', colStart: 3, colSpan: 1, rowStart: 1, rowSpan: 2 },
      { id: 'gem-1', colStart: 3, colSpan: 1, rowStart: 3, rowSpan: 1 },
      { id: 'gem-2', colStart: 3, colSpan: 1, rowStart: 4, rowSpan: 1 },
      { id: 'stack-1', colStart: 4, colSpan: 1, rowStart: 1, rowSpan: 2 },
    ]);
  });
});
