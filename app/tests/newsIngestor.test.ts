import { describe, expect, it } from 'vitest';
import {
  NEWS_FEATURED,
  NEWS_LEAD,
  NEWS_QUOTE,
  NEWS_SECTIONS,
  NEWS_SPOTLIGHT,
} from '../src/lib/news.js';
import {
  buildJournalLayout,
  CANDIDATE_NEWS_FEEDS,
  parseFeedXml,
  rankNewsItems,
  type NewsFeedSource,
} from '../src/lib/newsIngestor.js';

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
          hearts: 40,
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
          hearts: 40,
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
          hearts: 40,
        },
      ],
      now,
    );

    expect(ranked).toHaveLength(2);
    expect(ranked[0].id).toBe('new');

    const journal = buildJournalLayout(
      ranked,
      {
        lead: NEWS_LEAD,
        featured: NEWS_FEATURED,
        quote: NEWS_QUOTE,
        spotlight: NEWS_SPOTLIGHT,
        sections: NEWS_SECTIONS,
      },
      { sourcesOk: ['Source B'], sourcesFailed: [] },
    );
    expect(journal.lead.id).toBe('new');
    expect(journal.featured).toHaveLength(3);
    expect(journal.spotlight).toHaveLength(2);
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

  it('given several forum category feeds, then they count as one source and have distinct ids', () => {
    expect(new Set(forumFeeds.map((f) => f.name))).toEqual(new Set(['Epic Dev Forums']));
    const ids = CANDIDATE_NEWS_FEEDS.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
