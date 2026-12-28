import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildSiteCredits, newsSourceHomepage } from '../src/lib/credits.js';
import { CANDIDATE_NEWS_FEEDS, type NewsFeedSource } from '../src/lib/newsIngestor.js';

const feed = (url: string): NewsFeedSource => ({
  id: 'x',
  name: 'X',
  url,
  section: 'official',
  sectionLabel: 'Official & Engine',
  sourceWeight: 1,
});

describe('newsSourceHomepage', () => {
  it('given a YouTube channel feed, then it links to the channel', () => {
    expect(newsSourceHomepage(feed('https://www.youtube.com/feeds/videos.xml?channel_id=UC123'))).toBe(
      'https://www.youtube.com/channel/UC123',
    );
  });

  it('given any other feed, then it links to the site that publishes it', () => {
    expect(newsSourceHomepage(feed('https://forums.unrealengine.com/c/general/announcements/49.rss'))).toBe(
      'https://forums.unrealengine.com/',
    );
    expect(newsSourceHomepage(feed('https://unrealsource.com/ghost/api/content/posts/?key=k'))).toBe(
      'https://unrealsource.com/',
    );
  });
});

describe('buildSiteCredits', () => {
  const groups = buildSiteCredits('/app');
  const group = (title: string) => groups.find((g) => g.title === title);

  it('given the site, then it credits the catalog sources', () => {
    expect(group('Catalog')?.credits.map((c) => c.href)).toEqual([
      'https://github.com/ScottKirvan/awesome-unreal',
      'https://github.com/insthync/awesome-unreal',
      'https://github.com',
      '/app/members/',
    ]);
  });

  it('given the news sources, then every one is credited once', () => {
    const names = [...new Set(CANDIDATE_NEWS_FEEDS.map((f) => f.name))];
    expect(group('News')?.credits.map((c) => c.name)).toEqual(names);
  });

  it('given the site, then it credits its inspirations', () => {
    expect(group('Inspirations')?.credits.map((c) => c.name)).toEqual(['Advanced Graph View']);
  });
});

describe('About dialog credits', () => {
  const layout = readFileSync(path.resolve(process.cwd(), 'src/layouts/Layout.astro'), 'utf8');

  it('given the About dialog, then its Credits button is enabled and opens the Credits dialog', () => {
    const button = layout.match(/<button[^>]*id="about-credits-btn"[^>]*>/s)?.[0] ?? '';
    expect(button).not.toBe('');
    expect(button).not.toContain('disabled');
    expect(layout).toContain('<dialog id="credits-dialog"');
  });
});
