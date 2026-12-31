import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { NewsItem } from '../src/lib/news.js';
import {
  CANDIDATE_NEWS_FEEDS,
  buildJournalLayout,
  carryForwardFailedFeeds,
  parseFeedXml,
  parseGhostPosts,
  rankNewsItemsWithReport,
  type NewsFeedSource,
} from '../src/lib/newsIngestor.js';

async function fetchFeed(feed: NewsFeedSource): Promise<{ ok: boolean; items: NewsItem[] }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(feed.url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'AwesomeUnreal/1.0 (+https://github.com/ScottKirvan/AwesomeUnreal)',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });
    if (!res.ok) {
      console.warn(`[fetch-news] ${feed.id}: HTTP ${res.status}`);
      return { ok: false, items: [] };
    }
    const body = await res.text();
    const items = feed.format === 'ghost' ? parseGhostPosts(body, feed) : parseFeedXml(body, feed);
    console.log(`[fetch-news] ${feed.id}: ${items.length} items`);
    return { ok: true, items };
  } catch (err) {
    console.warn(`[fetch-news] ${feed.id}: ${err instanceof Error ? err.message : String(err)}`);
    return { ok: false, items: [] };
  } finally {
    clearTimeout(timer);
  }
}

function readEarlierItems(newsPath: string): NewsItem[] {
  if (!existsSync(newsPath)) return [];
  try {
    const earlier = JSON.parse(readFileSync(newsPath, 'utf8')) as { items?: unknown };
    return Array.isArray(earlier.items) ? (earlier.items as NewsItem[]) : [];
  } catch {
    return [];
  }
}

async function main() {
  const outPath = path.resolve(process.cwd(), 'src/data/news.json');
  const earlierItems = readEarlierItems(outPath);
  const results = await Promise.all(CANDIDATE_NEWS_FEEDS.map((f) => fetchFeed(f)));
  const sourcesOk: string[] = [];
  const sourcesFailed: string[] = [];
  const allItems: NewsItem[] = [];

  results.forEach((r, idx) => {
    const feed = CANDIDATE_NEWS_FEEDS[idx];
    if (r.ok && r.items.length > 0) {
      sourcesOk.push(feed.name);
      allItems.push(...r.items);
    } else if (r.ok) {
      sourcesOk.push(feed.name);
    } else {
      sourcesFailed.push(feed.name);
    }
  });

  const withCarried = carryForwardFailedFeeds(allItems, earlierItems, sourcesFailed);
  if (withCarried.length > allItems.length) {
    console.log(`[fetch-news] Kept ${withCarried.length - allItems.length} earlier items from feeds that failed this run.`);
  }
  const { ranked, duplicates } = rankNewsItemsWithReport(withCarried);
  console.log(`[fetch-news] Dropped ${duplicates.length} same-story duplicates across sources.`);
  for (const { dropped, keptAs } of duplicates) {
    console.log(`[fetch-news]   dropped "${dropped.title}" (${dropped.source}); kept "${keptAs.title}" (${keptAs.source})`);
  }
  const journal = buildJournalLayout(ranked, { sourcesOk, sourcesFailed });

  mkdirSync(path.dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(journal, null, 2)}\n`, 'utf8');
  console.log(
    `[fetch-news] Wrote ${ranked.length} ranked items (${sourcesOk.length} feeds ok, ${sourcesFailed.length} failed) -> ${outPath}`,
  );
}

main().catch((err) => {
  console.error('[fetch-news] Unexpected error:', err);
  process.exitCode = 1;
});
