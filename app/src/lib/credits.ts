import { CANDIDATE_NEWS_FEEDS, type NewsFeedSource } from './newsIngestor.js';

export interface Credit {
  name: string;
  href: string;
  note?: string;
}

export interface CreditGroup {
  title: string;
  credits: Credit[];
}

export function newsSourceHomepage(feed: NewsFeedSource): string {
  const url = new URL(feed.url);
  const channel = url.hostname.endsWith('youtube.com') ? url.searchParams.get('channel_id') : null;
  return channel ? `https://www.youtube.com/channel/${channel}` : `${url.origin}/`;
}

export function buildSiteCredits(base: string, feeds: NewsFeedSource[] = CANDIDATE_NEWS_FEEDS): CreditGroup[] {
  const news = new Map<string, Credit>();
  for (const feed of feeds) {
    if (!news.has(feed.name)) news.set(feed.name, { name: feed.name, href: newsSourceHomepage(feed) });
  }
  return [
    {
      title: 'Catalog',
      credits: [
        {
          name: 'ScottKirvan/awesome-unreal',
          href: 'https://github.com/ScottKirvan/awesome-unreal',
          note: 'The curated list the catalog is built from',
        },
        {
          name: 'insthync/awesome-unreal',
          href: 'https://github.com/insthync/awesome-unreal',
          note: 'The original Awesome Unreal list',
        },
        { name: 'GitHub', href: 'https://github.com', note: 'Repository details, releases and contributors' },
        {
          name: 'Plugin authors & contributors',
          href: `${base}/members/`,
          note: 'Everyone who builds and maintains the listed projects',
        },
      ],
    },
    { title: 'News', credits: [...news.values()] },
    {
      title: 'Inspirations',
      credits: [
        {
          name: 'Advanced Graph View',
          href: 'https://github.com/n23eos/advanced_graph_view',
          note: 'Ideas behind the Au Universe graph',
        },
      ],
    },
  ];
}
