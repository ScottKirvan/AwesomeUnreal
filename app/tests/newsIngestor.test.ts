import { describe, expect, it } from 'vitest';
import { loadNewsJournal, searchableNewsItems } from '../src/lib/news.js';
import {
  buildJournalLayout,
  CANDIDATE_NEWS_FEEDS,
  carryForwardFailedFeeds,
  catalogReleasesToNewsItems,
  parseFeedXml,
  parseGhostPosts,
  rankNewsItems,
  rankNewsItemsWithReport,
  type NewsFeedSource,
} from '../src/lib/newsIngestor.js';
import type { NewsItem } from '../src/lib/news.js';

const sampleRssFeed: NewsFeedSource = {
  id: 'sample-rss',
  name: 'Sample News',
  url: 'https://example.com/rss',
  section: 'industry',
  sectionLabel: 'Industry & Press',
  filterUnrealKeyword: true,
  sourceWeight: 1.2,
};

const sampleAtomFeed: NewsFeedSource = {
  id: 'sample-yt',
  name: 'Sample YouTube',
  url: 'https://www.youtube.com/feeds/videos.xml?channel_id=UC123',
  section: 'tutorials',
  sectionLabel: 'Video & Digests',
  sourceWeight: 1.3,
};

describe('newsIngestor', () => {
  it('parses RSS items, filters by Unreal keyword, decodes image query entities, and extracts images', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/">
  <channel>
    <item>
      <title>Unreal Engine 5.9 Lumen Update</title>
      <link>https://example.com/ue59</link>
      <pubDate>Fri, 18 Dec 2026 12:00:00 GMT</pubDate>
      <description><![CDATA[<p>Faster lighting in Unreal Engine 5.9.</p>]]></description>
      <media:thumbnail url="https://cdn.example.com/hero.jpg?w=690&amp;auto=webp" />
    </item>
    <item>
      <title>Unrelated Retro Console News</title>
      <link>https://example.com/retro</link>
      <pubDate>Fri, 18 Dec 2026 12:00:00 GMT</pubDate>
      <description>Nothing about game engines here.</description>
    </item>
  </channel>
</rss>`;

    const items = parseFeedXml(xml, sampleRssFeed);
    expect(items).toHaveLength(1);
    expect(items[0].title).toBe('Unreal Engine 5.9 Lumen Update.');
    expect(items[0].imageUrl).toBe('https://cdn.example.com/hero.jpg?w=690&auto=webp');
    expect(items[0].publishedAt).toBe('2026-12-18');
  });

  it('given a feed item, then it carries its feed weight for ranking and no heart count, since nobody hearts news yet', () => {
    const xml = `<rss><channel><item><title>Unreal Lumen</title><link>https://example.com/l</link></item></channel></rss>`;
    const [item] = parseFeedXml(xml, sampleRssFeed);
    expect(item.sourceWeight).toBe(1.2);
    expect(item).not.toHaveProperty('hearts');
  });

  it('given two equally fresh items, then the one from the heavier feed ranks first', () => {
    const now = Date.parse('2026-12-22T00:00:00Z');
    const light = newsItem({ id: 'light', url: 'https://example.com/light', sourceWeight: 0.45 });
    const heavy = newsItem({ id: 'heavy', url: 'https://example.com/heavy', title: 'Other.', sourceWeight: 1.8 });
    expect(rankNewsItems([light, heavy], now).map((i) => i.id)).toEqual(['heavy', 'light']);
  });

  it('parses YouTube Atom entries and derives hqdefault.jpg thumbnail', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:yt="http://www.youtube.com/xml/schemas/2015">
  <entry>
    <yt:videoId>abc123XYZ</yt:videoId>
    <title>UE5 PCG Tutorial</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=abc123XYZ"/>
    <published>2026-12-19T10:00:00+00:00</published>
    <author><name>Creator</name></author>
    <summary>Deep dive into UE5 PCG.</summary>
  </entry>
</feed>`;

    const items = parseFeedXml(xml, sampleAtomFeed);
    expect(items).toHaveLength(1);
    expect(items[0].imageUrl).toBe('https://i.ytimg.com/vi/abc123XYZ/hqdefault.jpg');
    expect(items[0].author).toBe('Creator');
  });

  it('drops RSS and Atom items whose link is not an http(s) URL', () => {
    const rss = `<rss><channel>
    <item><title>Unreal XSS</title><link>javascript:alert(1)</link><description>Unreal</description></item>
    <item><title>Unreal Data</title><link>data:text/html,&lt;script&gt;alert(1)&lt;/script&gt;</link><description>Unreal</description></item>
    <item><title>Unreal Relative</title><link>/relative/path</link><description>Unreal</description></item>
    <item><title>Unreal Spaced</title><link>  JavaScript:alert(1)</link><description>Unreal</description></item>
    <item><title>Unreal Entity</title><link>java&#115;cript:alert(1)</link><description>Unreal</description></item>
    <item><title>Unreal Good</title><link>https://example.com/good</link><description>Unreal</description></item>
  </channel></rss>`;
    const rssItems = parseFeedXml(rss, sampleRssFeed);
    expect(rssItems.map((i) => i.url)).toEqual(['https://example.com/good']);

    const atom = `<feed xmlns="http://www.w3.org/2005/Atom">
  <entry><title>Bad</title><link rel="alternate" href="javascript:alert(1)"/></entry>
  <entry><title>Good</title><link rel="alternate" href="http://example.com/ok"/></entry>
</feed>`;
    const atomItems = parseFeedXml(atom, sampleAtomFeed);
    expect(atomItems.map((i) => i.url)).toEqual(['http://example.com/ok']);
  });

  it('omits image URLs that are not http(s) but keeps the item', () => {
    const xml = `<rss xmlns:media="http://search.yahoo.com/mrss/"><channel>
    <item><title>Unreal Thumb</title><link>https://example.com/a</link><description>Unreal</description>
      <media:thumbnail url="javascript:alert(1)" /></item>
    <item><title>Unreal Enclosure</title><link>https://example.com/b</link><description>Unreal</description>
      <enclosure type="image/png" url="data:image/png;base64,AAAA" /></item>
  </channel></rss>`;
    const items = parseFeedXml(xml, sampleRssFeed);
    expect(items.map((i) => i.url)).toEqual(['https://example.com/a', 'https://example.com/b']);
    expect(items.every((i) => i.imageUrl === undefined)).toBe(true);
  });

  it('deduplicates canonical URLs, ranks recent+popular higher, and fills diverse journal slots', () => {
    const now = Date.parse('2026-12-22T00:00:00Z');
    const ranked = rankNewsItems(
      [
        {
          id: 'old',
          title: 'Old Post.',
          summary: 'Old summary long enough to pass quote threshold easily.',
          section: 'official',
          sectionLabel: 'Official & Engine',
          source: 'Source A',
          author: 'Author A',
          publishedAt: '2026-10-01',
          url: 'https://example.com/a/?utm_source=rss',
          imageUrl: 'https://example.com/a.jpg',
          sourceWeight: 1.2,
        },
        {
          id: 'dup',
          title: 'Old Post Duplicate.',
          summary: 'Duplicate summary.',
          section: 'official',
          sectionLabel: 'Official & Engine',
          source: 'Source A',
          author: 'Author A',
          publishedAt: '2026-10-01',
          url: 'https://example.com/a',
          imageUrl: 'https://example.com/a.jpg',
          sourceWeight: 1.2,
        },
        {
          id: 'new',
          title: 'New Post.',
          summary: 'New summary long enough to be a quote.',
          section: 'official',
          sectionLabel: 'Official & Engine',
          source: 'Source B',
          author: 'Author B',
          publishedAt: '2026-12-21',
          url: 'https://example.com/b',
          imageUrl: 'https://example.com/b.jpg',
          sourceWeight: 1.2,
        },
      ],
      now,
    );

    expect(ranked).toHaveLength(2);
    expect(ranked[0].id).toBe('new');

    const journal = buildJournalLayout(ranked, { sourcesOk: ['Source B'], sourcesFailed: [] });
    expect(journal.lead?.id).toBe('new');
    expect(journal.featured.map((i) => i.id)).toEqual(['old']);
    expect(journal.spotlight).toEqual([]);
    expect(journal.items).toEqual(ranked);
  });

  it('given no news at all, then the journal has no lead, quote or stories, rather than invented ones', () => {
    const journal = buildJournalLayout([], { sourcesOk: [], sourcesFailed: ['Unreal Engine News'] });
    expect(journal.lead).toBeNull();
    expect(journal.quote).toBeNull();
    expect(journal.featured).toEqual([]);
    expect(journal.spotlight).toEqual([]);
    expect(journal.sections.map((s) => s.id)).toEqual(['official', 'tutorials', 'industry', 'underground']);
    expect(journal.sections.flatMap((s) => s.items)).toEqual([]);
  });
});

describe('Unreal forum news sources', () => {
  const forumFeeds = CANDIDATE_NEWS_FEEDS.filter(
    (f) => new URL(f.url).hostname === 'forums.unrealengine.com',
  );

  it('given the news sources, then the whole-forum latest feed is not read', () => {
    expect(forumFeeds.map((f) => f.url)).not.toContain('https://forums.unrealengine.com/latest.rss');
  });

  it('given the news sources, then the forum is read only from the relevant categories', () => {
    expect(forumFeeds.map((f) => f.url).sort()).toEqual(
      [
        'https://forums.unrealengine.com/c/general/announcements/49.rss',
        'https://forums.unrealengine.com/c/general/roadmap/238.rss',
        'https://forums.unrealengine.com/c/development-discussion/pipeline-plugins/147.rss',
        'https://forums.unrealengine.com/c/community/showcase/154.rss',
      ].sort(),
    );
  });

  it('given the Showcase forum category, then its items are labelled Showcase and the rest Official & Engine', () => {
    const labels = Object.fromEntries(forumFeeds.map((f) => [f.id, f.sectionLabel]));
    expect(labels).toEqual({
      'epic-dev-forums-announcements': 'Official & Engine',
      'epic-dev-forums-roadmap': 'Official & Engine',
      'epic-dev-forums-pipeline-plugins': 'Official & Engine',
      'epic-dev-forums-showcase': 'Showcase',
    });
  });

  it('given several forum category feeds, then they count as one source and have distinct ids', () => {
    expect(new Set(forumFeeds.map((f) => f.name))).toEqual(new Set(['Epic Dev Forums']));
    const ids = CANDIDATE_NEWS_FEEDS.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

const ghostFeed: NewsFeedSource = {
  id: 'sample-ghost',
  name: 'Sample Ghost',
  url: 'https://example.com/ghost/api/content/posts/?key=k',
  format: 'ghost',
  section: 'industry',
  sectionLabel: 'Industry & Press',
  sourceWeight: 1.2,
};

describe('parseGhostPosts', () => {
  const payload = JSON.stringify({
    posts: [
      {
        title: 'Unreal Engine 5.9 is now available',
        url: 'https://example.com/d/ue-5-9/',
        published_at: '2026-12-13T09:00:00.000-08:00',
        custom_excerpt: null,
        excerpt: 'The <b>new</b> release brings Nanite foliage and more.',
        feature_image: 'https://example.com/img.jpg',
        authors: [{ name: 'Nick Pfisterer' }],
      },
      {
        title: 'Custom excerpt wins',
        url: 'https://example.com/d/custom/',
        published_at: '2026-12-01T00:00:00.000Z',
        custom_excerpt: 'Hand-written summary.',
        excerpt: 'Auto excerpt.',
        feature_image: 'javascript:alert(1)',
        authors: [],
      },
      { title: 'Unsafe link', url: 'javascript:alert(1)', published_at: '2026-12-01T00:00:00Z' },
      { title: '', url: 'https://example.com/d/untitled/', published_at: '2026-12-01T00:00:00Z' },
    ],
  });

  it('given Ghost Content API posts, then it returns news items like the RSS parser does', () => {
    const [first, second, ...rest] = parseGhostPosts(payload, ghostFeed);
    expect(rest).toHaveLength(0);
    expect(first).toMatchObject({
      id: 'sample-ghost-0',
      title: 'Unreal Engine 5.9 is now available.',
      summary: 'The new release brings Nanite foliage and more.',
      source: 'Sample Ghost',
      author: 'Nick Pfisterer',
      publishedAt: '2026-12-13',
      url: 'https://example.com/d/ue-5-9/',
      imageUrl: 'https://example.com/img.jpg',
      section: 'industry',
    });
    expect(second).toMatchObject({ summary: 'Hand-written summary.', author: 'Sample Ghost' });
    expect(second.imageUrl).toBeUndefined();
  });

  it('given a response that is not Ghost JSON, then it returns no items', () => {
    expect(parseGhostPosts('<html>404</html>', ghostFeed)).toEqual([]);
    expect(parseGhostPosts('{"errors":[{"message":"Unknown Content API Key"}]}', ghostFeed)).toEqual([]);
  });
});

function newsItem(overrides: Partial<NewsItem>): NewsItem {
  return {
    id: 'x',
    title: 'Title.',
    summary: 'Summary.',
    section: 'official',
    sectionLabel: 'Official & Engine',
    source: 'Source',
    author: 'Author',
    publishedAt: '2026-12-13',
    url: 'https://example.com/x',
    sourceWeight: 1,
    ...overrides,
  };
}

describe('near-duplicate news across sources', () => {
  const now = Date.parse('2026-12-20T00:00:00Z');

  it('given the same story from two sources within days, then only the higher-ranked one is kept and the drop is reported', () => {
    const epic = newsItem({
      id: 'epic',
      title: 'Unreal Engine 5.9 is now available.',
      source: 'Unreal Engine News',
      url: 'https://www.unrealengine.com/news/ue-5-9',
      sourceWeight: 1.8,
    });
    const us = newsItem({
      id: 'us',
      title: 'Unreal Engine 5.9 is now available!',
      source: 'Unreal Source',
      url: 'https://unrealsource.com/d/unreal-engine-5-9/',
      publishedAt: '2026-12-14',
      sourceWeight: 1,
    });
    const { ranked, duplicates } = rankNewsItemsWithReport([us, epic], now);
    expect(ranked.map((i) => i.id)).toEqual(['epic']);
    expect(duplicates).toEqual([{ dropped: us, keptAs: epic }]);
    expect(rankNewsItems([us, epic], now).map((i) => i.id)).toEqual(['epic']);
  });

  it('given similar titles published weeks apart, then both are kept', () => {
    const a = newsItem({ id: 'a', title: 'A new batch of assets is free on Fab until December 1, 2026.', source: 'A', url: 'https://a.example/1', publishedAt: '2026-11-19' });
    const b = newsItem({ id: 'b', title: 'A new batch of assets is free on Fab until December 15, 2026.', source: 'B', url: 'https://b.example/2', publishedAt: '2026-12-07' });
    expect(rankNewsItemsWithReport([a, b], now).duplicates).toEqual([]);
  });

  it('given similar titles from the same source, then both are kept', () => {
    const a = newsItem({ id: 'a', title: 'Unreal Engine 5.9 Preview 2 is now available.', url: 'https://a.example/p2' });
    const b = newsItem({ id: 'b', title: 'Unreal Engine 5.9 Preview 3 is now available.', url: 'https://a.example/p3' });
    expect(rankNewsItemsWithReport([a, b], now).duplicates).toEqual([]);
  });

  it('given unrelated titles from two sources on the same day, then both are kept', () => {
    const a = newsItem({ id: 'a', title: 'Unreal Engine 5.9 is now available.', source: 'A', url: 'https://a.example/1' });
    const b = newsItem({ id: 'b', title: 'Building a modular inventory system in C++.', source: 'B', url: 'https://b.example/1' });
    expect(rankNewsItemsWithReport([a, b], now).duplicates).toEqual([]);
  });
});

describe('Unreal Source news source', () => {
  it('given the news sources, then Unreal Source is read through its Ghost Content API', () => {
    const feed = CANDIDATE_NEWS_FEEDS.find((f) => f.id === 'unreal-source');
    expect(feed).toMatchObject({ name: 'Unreal Source', format: 'ghost' });
    expect(feed?.url.startsWith('https://unrealsource.com/ghost/api/content/posts/?key=')).toBe(true);
  });
});

describe('GameDev.net news source', () => {
  it('given the news sources, then GameDev.net is read from its news-only feed, still filtered to Unreal', () => {
    expect(CANDIDATE_NEWS_FEEDS.find((f) => f.id === 'gamedev-net')).toMatchObject({
      url: 'https://gamedev.net/news/rss/',
      filterUnrealKeyword: true,
    });
  });
});

describe('GitHub Releases to News', () => {
  it('surfaces catalog latestRelease items with changelog summary into News while ignoring commit-only churn', () => {
    const resources = [
      {
        id: 'acme-plugin',
        name: 'AcmePlugin',
        description: 'Helpful UE5 plugin',
        subjectUrl: 'https://github.com/acme/AcmePlugin',
        category: 'Gameplay',
        categorySlug: 'gameplay',
        sourceType: 'github' as const,
        githubOwner: 'acme',
        githubRepo: 'AcmePlugin',
        githubStars: 240,
        githubForks: 12,
        lastPushedAt: '2026-12-28T00:00:00Z',
        defaultBranchCommittedAt: '2026-12-28T00:00:00Z',
        repoCreatedAt: '2024-01-01T00:00:00Z',
        isArchived: false,
        license: 'MIT',
        headSha: 'abc',
        topics: [],
        fundingLinks: [],
        ueVersions: ['5.5'],
        upluginMeta: null,
        moduleType: 'runtime' as const,
        hasBuildCs: true,
        aiReviewSummary: { status: 'stub' as const, summary: null },
        readmeHtmlPath: null,
        updatedAt: '2026-12-28T00:00:00Z',
        latestRelease: {
          tagName: 'v2.1.0',
          name: 'Winter Update',
          publishedAt: '2026-12-27T12:00:00Z',
          url: 'https://github.com/acme/AcmePlugin/releases/tag/v2.1.0',
          notes: '## Changelog\n- Added **Async** loader\n- Fixed [crash](https://example.com) on exit',
        },
        recentCommits: [
          { sha: '1111111', headline: 'chore: bump version', committedAt: '2026-12-28T00:00:00Z', url: 'https://github.com/acme/AcmePlugin/commit/1111111' },
        ],
      },
      {
        id: 'commits-only',
        name: 'CommitsOnly',
        description: 'No releases yet',
        subjectUrl: 'https://github.com/acme/CommitsOnly',
        category: 'Gameplay',
        categorySlug: 'gameplay',
        sourceType: 'github' as const,
        githubOwner: 'acme',
        githubRepo: 'CommitsOnly',
        githubStars: 50,
        githubForks: 2,
        lastPushedAt: '2026-12-29T00:00:00Z',
        repoCreatedAt: '2024-01-01T00:00:00Z',
        isArchived: false,
        license: 'MIT',
        headSha: 'def',
        topics: [],
        fundingLinks: [],
        ueVersions: ['5.5'],
        upluginMeta: null,
        moduleType: 'runtime' as const,
        hasBuildCs: true,
        aiReviewSummary: { status: 'stub' as const, summary: null },
        readmeHtmlPath: null,
        updatedAt: '2026-12-29T00:00:00Z',
        latestRelease: null,
        recentCommits: [
          { sha: '2222222', headline: 'WIP commit churn', committedAt: '2026-12-29T00:00:00Z', url: 'https://github.com/acme/CommitsOnly/commit/2222222' },
        ],
      },
    ];

    const releaseItems = catalogReleasesToNewsItems(resources);
    expect(releaseItems).toHaveLength(1);
    expect(releaseItems[0]).toMatchObject({
      id: 'release:acme-plugin:v2.1.0',
      title: 'AcmePlugin v2.1.0 — Winter Update',
      section: 'releases',
      source: 'GitHub Releases',
      author: 'acme',
      publishedAt: '2026-12-27',
      url: 'https://github.com/acme/AcmePlugin/releases/tag/v2.1.0',
    });
    expect(releaseItems[0].summary).toContain('Added Async loader');
    expect(releaseItems[0].summary).toContain('Fixed crash on exit');
    expect(releaseItems[0]).not.toHaveProperty('hearts');

    const journal = loadNewsJournal({ resources });
    const releasesSection = journal.sections.find((s) => s.id === 'releases');
    expect(releasesSection?.items).toHaveLength(1);
    expect(releaseItems[0].id).toBe('release:acme-plugin:v2.1.0');
    expect(releasesSection?.items[0].id).toBe('release:acme-plugin:v2.1.0');
    expect(JSON.stringify(journal)).not.toContain('WIP commit churn');
  });
});

describe('Unreal Engine YouTube Shorts routing', () => {
  it('routes Unreal Engine YouTube Shorts to underground while keeping regular videos in headline news', () => {
    const feed = CANDIDATE_NEWS_FEEDS.find((f) => f.id === 'unreal-engine-yt');
    expect(feed).toBeDefined();
    expect(feed?.sendShortsToUnderground).toBe(true);

    const atom = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:yt="http://www.youtube.com/xml/schemas/2015">
  <entry>
    <yt:videoId>short123</yt:videoId>
    <title>Quick Niagara Tip</title>
    <link rel="alternate" href="https://www.youtube.com/shorts/short123"/>
    <author><name>Unreal Engine</name></author>
    <published>2026-12-30T10:00:00+00:00</published>
    <media:description>A quick 30-second Niagara particle trick in Unreal Engine 5.7 for artists and devs.</media:description>
  </entry>
  <entry>
    <yt:videoId>long456</yt:videoId>
    <title>Unreal Engine 5.7 Deep Dive</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=long456"/>
    <author><name>Unreal Engine</name></author>
    <published>2026-12-29T10:00:00+00:00</published>
    <media:description>Full technical walkthrough of Unreal Engine 5.7 rendering and animation features.</media:description>
  </entry>
</feed>`;

    const parsed = parseFeedXml(atom, feed!);
    expect(parsed).toHaveLength(2);
    const shortItem = parsed.find((i) => i.url.includes('/shorts/'))!;
    const longItem = parsed.find((i) => i.url.includes('/watch?'))!;
    expect(shortItem.section).toBe('underground');
    expect(shortItem.sectionLabel).toBe('Underground');
    expect(longItem.section).toBe('official');

    const ranked = rankNewsItems(parsed, Date.parse('2026-12-30T12:00:00Z'));
    const journal = buildJournalLayout(
      ranked,
      { sourcesOk: ['Unreal Engine (YouTube)'], sourcesFailed: [] },
    );

    expect(journal.lead?.url).toBe('https://www.youtube.com/watch?v=long456');
    expect(journal.featured.some((i) => i.url.includes('/shorts/'))).toBe(false);
    expect(journal.spotlight.some((i) => i.url.includes('/shorts/'))).toBe(false);
    expect((journal.moreFeatured ?? []).some((i) => i.url.includes('/shorts/'))).toBe(false);
    expect(journal.quote?.url ?? '').not.toContain('/shorts/');
    expect(journal.sections.find((s) => s.id === 'official')?.items.some((i) => i.url.includes('/shorts/'))).toBe(false);
    expect(journal.sections.find((s) => s.id === 'underground')?.items.map((i) => i.url)).toEqual([
      'https://www.youtube.com/shorts/short123',
    ]);
    expect(journal.items?.some((i) => i.url === 'https://www.youtube.com/shorts/short123')).toBe(true);
  });
});

describe('searchableNewsItems', () => {
  it('given a journal with no lead, then it lists the other stories once each, by URL', () => {
    const a = newsItem({ id: 'a', url: 'https://example.com/a' });
    const b = newsItem({ id: 'b', url: 'https://example.com/b' });
    const journal = { ...buildJournalLayout([], { sourcesOk: [], sourcesFailed: [] }), featured: [a], spotlight: [a, b] };
    expect(searchableNewsItems(journal).map((i) => i.id)).toEqual(['a', 'b']);
  });
});

describe('carryForwardFailedFeeds', () => {
  const fresh = newsItem({ id: 'forum-0', source: 'Epic Dev Forums', url: 'https://example.com/forum' });
  const earlierVideo = newsItem({ id: 'yt-0', source: 'Unreal Engine (YouTube)', url: 'https://example.com/video' });
  const earlierForum = newsItem({ id: 'forum-old', source: 'Epic Dev Forums', url: 'https://example.com/old-forum' });

  it('given a feed that failed this run, then its earlier stories are kept, so one bad fetch does not wipe it off the site', () => {
    const items = carryForwardFailedFeeds([fresh], [earlierVideo, earlierForum], ['Unreal Engine (YouTube)']);
    expect(items.map((i) => i.id)).toEqual(['forum-0', 'yt-0']);
  });

  it('given feeds that all worked, then only this run\'s stories are used', () => {
    expect(carryForwardFailedFeeds([fresh], [earlierVideo, earlierForum], [])).toEqual([fresh]);
  });

  it('given no earlier news, then a failed feed simply has no stories', () => {
    expect(carryForwardFailedFeeds([fresh], [], ['Unreal Engine (YouTube)'])).toEqual([fresh]);
  });

  it("given an earlier Short filed under Official, then it is carried forward under today's rules, in Underground", () => {
    const shortFiledEarlier = newsItem({
      id: 'unreal-engine-yt-0',
      source: 'Unreal Engine (YouTube)',
      url: 'https://www.youtube.com/shorts/7Ko3zXYA9T0',
      section: 'official',
      sectionLabel: 'Official & Engine',
    });
    const [carried] = carryForwardFailedFeeds([], [shortFiledEarlier], ['Unreal Engine (YouTube)']);
    expect(carried).toMatchObject({ section: 'underground', sectionLabel: 'Underground' });
  });
});
