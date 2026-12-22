import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  NEWS_FEATURED,
  NEWS_LEAD,
  NEWS_QUOTE,
  NEWS_SECTIONS,
  NEWS_SPOTLIGHT,
  type NewsItem,
} from '../src/lib/news.js';
import {
  CANDIDATE_NEWS_FEEDS,
  buildJournalLayout,
  parseFeedXml,
  rankNewsItems,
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
    const xml = await res.text();
    const items = parseFeedXml(xml, feed);
    console.log(`[fetch-news] ${feed.id}: ${items.length} items`);
    return { ok: true, items };
  } catch (err) {
    console.warn(`[fetch-news] ${feed.id}: ${err instanceof Error ? err.message : String(err)}`);
    return { ok: false, items: [] };
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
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

  const ranked = rankNewsItems(allItems);
  const journal = buildJournalLayout(
    ranked,
    {
      lead: NEWS_LEAD,
      featured: NEWS_FEATURED,
      quote: NEWS_QUOTE,
      spotlight: NEWS_SPOTLIGHT,
      sections: NEWS_SECTIONS,
    },
    { sourcesOk, sourcesFailed },
  );

  const outPath = path.resolve(process.cwd(), 'src/data/news.json');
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
