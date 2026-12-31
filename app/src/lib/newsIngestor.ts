import type { NewsItem, NewsQuote, NewsSectionGroup, NewsSectionId } from './news.js';
import type { CatalogResource } from './types.js';

export interface NewsFeedSource {
  id: string;
  name: string;
  url: string;
  format?: 'rss' | 'ghost';
  section: NewsSectionId;
  sectionLabel: string;
  filterUnrealKeyword?: boolean;
  /** Route YouTube Shorts (`/shorts/...`) to Underground instead of headline news. */
  sendShortsToUnderground?: boolean;
  sourceWeight: number;
}

export interface NewsJournalData {
  generatedAt: string;
  sourcesOk: string[];
  sourcesFailed: string[];
  lead: NewsItem | null;
  featured: NewsItem[];
  quote: NewsQuote | null;
  spotlight: NewsItem[];
  moreFeatured?: NewsItem[];
  sections: NewsSectionGroup[];
  /** Every ranked item, not just the ones laid out on the news page. */
  items?: NewsItem[];
}

export const NEWS_SECTION_HEADINGS: Array<Omit<NewsSectionGroup, 'items'>> = [
  {
    id: 'official',
    title: 'Official & Engine',
    subtitle: 'Release notes, roadmap posts, and Epic Dev Community threads.',
  },
  {
    id: 'tutorials',
    title: 'C++, UI & Tutorials',
    subtitle: 'High-signal technical articles and video breakdowns.',
  },
  {
    id: 'industry',
    title: 'Industry & Press',
    subtitle: 'Unreal-filtered headlines from across game development.',
  },
  {
    id: 'underground',
    title: 'Unreal Underground',
    subtitle: 'Text-only community tips, rumors, and fast-moving links (chronological).',
  },
];

export const CANDIDATE_NEWS_FEEDS: NewsFeedSource[] = [
  {
    id: 'unreal-engine-rss',
    name: 'Unreal Engine News',
    url: 'https://www.unrealengine.com/en-US/rss',
    section: 'official',
    sectionLabel: 'Official & Engine',
    sourceWeight: 1.8,
  },
  ...[
    ['announcements', 'general/announcements/49', 'Official & Engine'],
    ['roadmap', 'general/roadmap/238', 'Official & Engine'],
    ['pipeline-plugins', 'development-discussion/pipeline-plugins/147', 'Official & Engine'],
    ['showcase', 'community/showcase/154', 'Showcase'],
  ].map(
    ([key, path, sectionLabel]): NewsFeedSource => ({
      id: `epic-dev-forums-${key}`,
      name: 'Epic Dev Forums',
      url: `https://forums.unrealengine.com/c/${path}.rss`,
      section: 'official',
      sectionLabel,
      sourceWeight: 0.45,
    }),
  ),
  {
    id: 'unreal-source',
    name: 'Unreal Source',
    // The site's advertised RSS feed returns 404, so this reads Ghost's Content API with the
    // public read-only key the site embeds in every page.
    url: 'https://unrealsource.com/ghost/api/content/posts/?key=55973ad455ed63f3438e025384&limit=15&include=authors&fields=title,url,published_at,custom_excerpt,excerpt,feature_image',
    format: 'ghost',
    section: 'industry',
    sectionLabel: 'Industry & Press',
    sourceWeight: 1.2,
  },
  {
    id: 'tom-looman',
    name: 'Tom Looman',
    url: 'https://www.tomlooman.com/?feed=rss2',
    section: 'tutorials',
    sectionLabel: 'C++ & Architecture',
    sourceWeight: 1.3,
  },
  {
    id: 'ben-ui',
    name: 'Ben UI',
    url: 'https://benui.ca/feed.xml',
    section: 'tutorials',
    sectionLabel: 'UI & Slate',
    sourceWeight: 1.25,
  },
  {
    id: 'orfeas-cpp',
    name: 'Orfeas Eleftheriou',
    url: 'https://orfeasel.com/feed',
    section: 'tutorials',
    sectionLabel: 'C++ Tutorials',
    sourceWeight: 0.9,
  },
  {
    id: 'unreal-engine-yt',
    name: 'Unreal Engine (YouTube)',
    url: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCBobmJyzsJ6Ll7UbfhI4iwQ',
    section: 'official',
    sectionLabel: 'Official & Engine',
    sendShortsToUnderground: true,
    sourceWeight: 1.5,
  },
  {
    id: 'william-faucher-yt',
    name: 'William Faucher (YouTube)',
    url: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCGKjGGjdl-GzEcFPf1EQwqw',
    section: 'tutorials',
    sectionLabel: 'Tutorials & Video',
    sourceWeight: 1.3,
  },
  {
    id: 'unreal-sensei-yt',
    name: 'Unreal Sensei (YouTube)',
    url: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCue7TFlrt9FxXarpsl872Dg',
    section: 'tutorials',
    sectionLabel: 'Tutorials & Video',
    sourceWeight: 1.25,
  },
  {
    id: 'gamefromscratch-yt',
    name: 'Gamefromscratch',
    url: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCr-5TdGkKszdbboXXsFZJTQ',
    section: 'tutorials',
    sectionLabel: 'Video & Digests',
    filterUnrealKeyword: true,
    sourceWeight: 1.2,
  },
  {
    id: 'gamesindustry-biz',
    name: 'GamesIndustry.biz',
    url: 'https://www.gamesindustry.biz/feed/news',
    section: 'industry',
    sectionLabel: 'Industry & Press',
    filterUnrealKeyword: true,
    sourceWeight: 1.1,
  },
  {
    id: 'game-developer',
    name: 'Game Developer',
    url: 'https://www.gamedeveloper.com/rss.xml',
    section: 'industry',
    sectionLabel: 'Industry & Press',
    filterUnrealKeyword: true,
    sourceWeight: 1.1,
  },
  {
    id: 'gamedev-net',
    name: 'GameDev.net',
    url: 'https://gamedev.net/news/rss/',
    section: 'industry',
    sectionLabel: 'Industry & Press',
    filterUnrealKeyword: true,
    sourceWeight: 1.0,
  },
];

const UNREAL_KEYWORD_RE = /\b(unreal(?:\s*engine)?|ue[45]|epic\s*games|nanite|lumen|fab)\b/i;

function decodeXmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function stripHtmlAndTruncate(raw: string, maxLen = 195): string {
  const decoded = decodeXmlEntities(raw);
  const text = decoded
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length <= maxLen) return text;
  const slice = text.slice(0, maxLen);
  const lastSpace = slice.lastIndexOf(' ');
  return `${(lastSpace > 80 ? slice.slice(0, lastSpace) : slice).trim()}…`;
}

function extractTag(block: string, tagName: string): string | null {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const m = block.match(re);
  return m ? decodeXmlEntities(m[1]).trim() : null;
}

function httpUrlOrNull(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  try {
    const { protocol } = new URL(trimmed);
    return protocol === 'http:' || protocol === 'https:' ? trimmed : null;
  } catch {
    return null;
  }
}

function extractImageUrl(block: string): string | undefined {
  return httpUrlOrNull(findImageUrl(block)) ?? undefined;
}

function findImageUrl(block: string): string | undefined {
  const ytVideoId = extractTag(block, 'yt:videoId');
  if (ytVideoId) {
    return `https://i.ytimg.com/vi/${ytVideoId}/hqdefault.jpg`;
  }

  const mediaThumb = block.match(/<media:thumbnail\b[^>]*\burl=["']([^"']+)["']/i);
  if (mediaThumb) return decodeXmlEntities(mediaThumb[1]).trim();

  const mediaContent = block.match(
    /<media:content\b[^>]*\burl=["'](https?:\/\/[^"']+\.(?:png|jpe?g|webp|gif)[^"']*)["']/i,
  );
  if (mediaContent) return decodeXmlEntities(mediaContent[1]).trim();

  const enclosure = block.match(
    /<enclosure\b[^>]*\btype=["']image\/[^"']+["'][^>]*\burl=["']([^"']+)["']/i,
  );
  if (enclosure) return decodeXmlEntities(enclosure[1]).trim();

  const rawHtml = decodeXmlEntities(block);
  for (const m of rawHtml.matchAll(/<img\b[^>]*\bsrc=["'](https?:\/\/[^"']+)["']/gi)) {
    const src = m[1].trim();
    if (!/(?:pixel|1x1|gravatar|shields\.io|badge|\.svg(?:\?|$))/i.test(src)) {
      return src;
    }
  }
  return undefined;
}

export function isYouTubeShortUrl(url: string): boolean {
  try {
    const u = new URL(url.trim());
    const host = u.hostname.toLowerCase();
    return (
      (host === 'youtube.com' || host.endsWith('.youtube.com')) &&
      /^\/shorts(?:\/|$)/i.test(u.pathname)
    );
  } catch {
    return false;
  }
}

export function canonicalNewsUrl(url: string): string {
  try {
    const u = new URL(url.trim());
    for (const key of Array.from(u.searchParams.keys())) {
      if (key.startsWith('utm_')) u.searchParams.delete(key);
    }
    return `${u.origin}${u.pathname.replace(/\/+$/, '')}${u.search}`;
  } catch {
    return url.trim();
  }
}

export function parseFeedXml(xml: string, feed: NewsFeedSource): NewsItem[] {
  const cleaned = xml.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
  const isAtom = /<entry[\s>]/i.test(cleaned) && !/<item[\s>]/i.test(cleaned);
  const blocks = isAtom
    ? Array.from(cleaned.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi), (m) => m[1])
    : Array.from(cleaned.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi), (m) => m[1]);

  const items: NewsItem[] = [];
  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    const title = stripHtmlAndTruncate(extractTag(block, 'title') ?? '', 140);
    let rawUrl: string | null = null;
    if (isAtom) {
      const altLink =
        block.match(/<link\b[^>]*\brel=["']alternate["'][^>]*\bhref=["']([^"']+)["']/i) ??
        block.match(/<link\b[^>]*\bhref=["']([^"']+)["']/i);
      rawUrl = altLink ? altLink[1] : null;
    } else {
      rawUrl = extractTag(block, 'link');
    }
    const url = httpUrlOrNull(rawUrl);
    if (!title || !url) continue;

    const rawBody =
      extractTag(block, 'content:encoded') ??
      extractTag(block, 'media:description') ??
      extractTag(block, 'description') ??
      extractTag(block, 'summary') ??
      extractTag(block, 'content') ??
      '';
    const summary = stripHtmlAndTruncate(rawBody, 195);

    if (feed.filterUnrealKeyword && !UNREAL_KEYWORD_RE.test(`${title} ${summary}`)) {
      continue;
    }

    const rawDate =
      extractTag(block, 'pubDate') ??
      extractTag(block, 'published') ??
      extractTag(block, 'updated') ??
      '';

    items.push(
      buildNewsItem(feed, i, {
        title,
        url,
        summary,
        publishedAt: toIsoDate(rawDate),
        author: extractTag(block, 'dc:creator') ?? extractTag(block, 'name'),
        imageUrl: extractImageUrl(block),
      }),
    );
  }
  return items;
}

function toIsoDate(raw: string | null | undefined): string {
  const parsed = Date.parse(raw ?? '');
  return (Number.isNaN(parsed) ? new Date() : new Date(parsed)).toISOString().slice(0, 10);
}

function sectionFor(feed: NewsFeedSource, url: string): Pick<NewsItem, 'section' | 'sectionLabel'> {
  return feed.sendShortsToUnderground && isYouTubeShortUrl(url)
    ? { section: 'underground', sectionLabel: 'Underground' }
    : { section: feed.section, sectionLabel: feed.sectionLabel };
}

function buildNewsItem(
  feed: NewsFeedSource,
  index: number,
  fields: {
    title: string;
    url: string;
    summary: string;
    publishedAt: string;
    author: string | null | undefined;
    imageUrl: string | undefined;
  },
): NewsItem {
  const { title, url, summary, publishedAt, imageUrl } = fields;
  const author = stripHtmlAndTruncate(fields.author ?? feed.name, 48) || feed.name;
  return {
    id: `${feed.id}-${index}`,
    title: /[.?!]$/.test(title) ? title : `${title}.`,
    summary: summary || `Latest update from ${feed.name}.`,
    ...sectionFor(feed, url),
    source: feed.name,
    author,
    publishedAt,
    url,
    ...(imageUrl ? { imageUrl } : {}),
    sourceWeight: feed.sourceWeight,
  };
}

interface GhostPost {
  title?: unknown;
  url?: unknown;
  published_at?: unknown;
  custom_excerpt?: unknown;
  excerpt?: unknown;
  feature_image?: unknown;
  authors?: Array<{ name?: unknown }>;
}

const asString = (value: unknown): string | null => (typeof value === 'string' ? value : null);

export function parseGhostPosts(body: string, feed: NewsFeedSource): NewsItem[] {
  let posts: unknown;
  try {
    posts = (JSON.parse(body) as { posts?: unknown }).posts;
  } catch {
    return [];
  }
  if (!Array.isArray(posts)) return [];

  const items: NewsItem[] = [];
  (posts as GhostPost[]).forEach((post, i) => {
    const title = stripHtmlAndTruncate(asString(post.title) ?? '', 140);
    const url = httpUrlOrNull(asString(post.url));
    if (!title || !url) return;
    const summary = stripHtmlAndTruncate(
      asString(post.custom_excerpt) ?? asString(post.excerpt) ?? '',
      195,
    );
    if (feed.filterUnrealKeyword && !UNREAL_KEYWORD_RE.test(`${title} ${summary}`)) return;
    items.push(
      buildNewsItem(feed, i, {
        title,
        url,
        summary,
        publishedAt: toIsoDate(asString(post.published_at)),
        author: asString(post.authors?.[0]?.name),
        imageUrl: httpUrlOrNull(asString(post.feature_image)) ?? undefined,
      }),
    );
  });
  return items;
}

export function scoreNewsItem(item: NewsItem, nowMs = Date.now()): number {
  const ts = Date.parse(item.publishedAt);
  const ageDays = Number.isNaN(ts) ? 30 : Math.max(0, (nowMs - ts) / 86_400_000);
  const recency = Math.exp(-ageDays / 21);
  // Reproduces the earlier score of a made-up, rounded heart count exactly, so ranking is unchanged.
  const weightPoints = Math.round((item.sourceWeight ?? 0) * 18 + (item.imageUrl ? 10 : 0));
  const popularity = 1 + weightPoints / 25 + (item.imageUrl ? 0.2 : 0);
  return recency * popularity;
}

export interface NewsDuplicate {
  dropped: NewsItem;
  keptAs: NewsItem;
}

const TITLE_STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'at', 'by', 'for', 'from', 'in', 'is', 'it', 'its', 'now', 'of',
  'on', 'the', 'this', 'to', 'with',
]);
const SAME_STORY_SIMILARITY = 0.6;
const SAME_STORY_MAX_DAYS_APART = 3;

function titleTokens(title: string): Set<string> {
  return new Set(
    title
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t && !TITLE_STOPWORDS.has(t)),
  );
}

function jaccard(a: Set<string>, b: Set<string>): number {
  let shared = 0;
  for (const t of a) if (b.has(t)) shared += 1;
  const union = a.size + b.size - shared;
  return union === 0 ? 0 : shared / union;
}

function isSameStory(a: NewsItem, aTokens: Set<string>, b: NewsItem, bTokens: Set<string>): boolean {
  if (a.source === b.source) return false;
  const daysApart = Math.abs(Date.parse(a.publishedAt) - Date.parse(b.publishedAt)) / 86_400_000;
  if (!(daysApart <= SAME_STORY_MAX_DAYS_APART)) return false;
  return Math.min(aTokens.size, bTokens.size) >= 3 && jaccard(aTokens, bTokens) >= SAME_STORY_SIMILARITY;
}

export function rankNewsItemsWithReport(
  items: NewsItem[],
  nowMs = Date.now(),
): { ranked: NewsItem[]; duplicates: NewsDuplicate[] } {
  const seen = new Set<string>();
  const byUrl: NewsItem[] = [];
  for (const item of items) {
    const key = canonicalNewsUrl(item.url);
    if (seen.has(key)) continue;
    seen.add(key);
    byUrl.push(item);
  }
  byUrl.sort((a, b) => scoreNewsItem(b, nowMs) - scoreNewsItem(a, nowMs));

  const ranked: NewsItem[] = [];
  const rankedTokens: Set<string>[] = [];
  const duplicates: NewsDuplicate[] = [];
  for (const item of byUrl) {
    const tokens = titleTokens(item.title);
    const match = ranked.findIndex((kept, i) => isSameStory(item, tokens, kept, rankedTokens[i]));
    if (match === -1) {
      ranked.push(item);
      rankedTokens.push(tokens);
    } else {
      duplicates.push({ dropped: item, keptAs: ranked[match] });
    }
  }
  return { ranked, duplicates };
}

/**
 * Adds the earlier stories of each feed that failed this run, filed by that feed's current rules;
 * a feed that answered keeps only its fresh stories.
 */
export function carryForwardFailedFeeds(
  fresh: NewsItem[],
  earlier: NewsItem[],
  failedSources: string[],
  feeds: NewsFeedSource[] = CANDIDATE_NEWS_FEEDS,
): NewsItem[] {
  const failedFeeds = new Map(feeds.filter((f) => failedSources.includes(f.name)).map((f) => [f.name, f]));
  const carried = earlier.flatMap((item) => {
    const feed = failedFeeds.get(item.source);
    return feed ? [{ ...item, ...sectionFor(feed, item.url) }] : [];
  });
  return [...fresh, ...carried];
}

export function rankNewsItems(items: NewsItem[], nowMs = Date.now()): NewsItem[] {
  return rankNewsItemsWithReport(items, nowMs).ranked;
}

function pickDiverseItems(
  pool: NewsItem[],
  count: number,
  usedIds: Set<string>,
  requireImage: boolean,
  initialSources: string[] = [],
): NewsItem[] {
  const chosen: NewsItem[] = [];
  const usedSources = new Set<string>(initialSources);

  for (const item of pool) {
    if (chosen.length >= count) break;
    if (usedIds.has(item.id)) continue;
    if (requireImage && !item.imageUrl) continue;
    if (usedSources.has(item.source)) continue;
    chosen.push(item);
    usedIds.add(item.id);
    usedSources.add(item.source);
  }

  for (const item of pool) {
    if (chosen.length >= count) break;
    if (usedIds.has(item.id)) continue;
    if (requireImage && !item.imageUrl) continue;
    chosen.push(item);
    usedIds.add(item.id);
  }
  return chosen;
}

export function buildJournalLayout(
  ranked: NewsItem[],
  meta: { sourcesOk: string[]; sourcesFailed: string[]; generatedAt?: string },
): NewsJournalData {
  const usedIds = new Set<string>();
  const headlinePool = ranked.filter((i) => i.section !== 'underground');
  const withImages = headlinePool.filter((i) => Boolean(i.imageUrl));
  const lead = withImages[0] ?? headlinePool[0] ?? null;
  const leadSources = lead ? [lead.source] : [];
  if (lead) usedIds.add(lead.id);

  const featured = pickDiverseItems(headlinePool, 6, usedIds, true, leadSources);
  const spotlight = pickDiverseItems(headlinePool, 6, usedIds, true, [
    ...leadSources,
    ...featured.map((f) => f.source),
  ]);
  const moreFeatured = pickDiverseItems(headlinePool, 6, usedIds, true, [
    ...leadSources,
    ...spotlight.map((s) => s.source),
  ]);

  const quoteItem =
    headlinePool.find((i) => !usedIds.has(i.id) && i.summary.length >= 60) ?? null;
  const quote: NewsQuote | null = quoteItem
    ? {
        quote: `“${quoteItem.summary}”`,
        attribution: `${quoteItem.author} via ${quoteItem.source}`,
        sectionLabel: quoteItem.sectionLabel,
        articleTitle: quoteItem.title.replace(/\.$/, ''),
        url: quoteItem.url,
        ...(quoteItem.imageUrl ? { imageUrl: quoteItem.imageUrl } : {}),
      }
    : null;

  const sections: NewsSectionGroup[] = NEWS_SECTION_HEADINGS.map((heading) => ({
    ...heading,
    items: ranked.filter((i) => i.section === heading.id).slice(0, 3),
  }));

  return {
    generatedAt: meta.generatedAt ?? new Date().toISOString(),
    sourcesOk: meta.sourcesOk,
    sourcesFailed: meta.sourcesFailed,
    lead,
    featured,
    quote,
    spotlight,
    moreFeatured,
    sections,
    items: ranked,
  };
}

function summarizeReleaseNotes(notes: string): string {
  const plain = notes
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/~~~[\s\S]*?~~~/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, '');
  return stripHtmlAndTruncate(plain, 195);
}

/**
 * Surfaces catalog GitHub `latestRelease` entries into News items with a changelog summary.
 * Other repo commit/update churn stays on Underground (`buildUndergroundEntries`), not News.
 */
export function catalogReleasesToNewsItems(
  resources: CatalogResource[],
  limit = 12,
): NewsItem[] {
  const withRelease = resources
    .filter((r) => Boolean(r.latestRelease?.publishedAt && r.latestRelease?.url && r.latestRelease?.tagName))
    .map((r) => ({ resource: r, release: r.latestRelease!, ts: Date.parse(r.latestRelease!.publishedAt!) || 0 }))
    .sort((a, b) => b.ts - a.ts);

  const items: NewsItem[] = [];
  for (const { resource: r, release } of withRelease) {
    if (items.length >= limit) break;
    const url = httpUrlOrNull(release.url);
    if (!url) continue;

    const releaseName = release.name?.trim();
    const titleSuffix =
      releaseName && releaseName !== release.tagName && !releaseName.includes(release.tagName)
        ? ` — ${releaseName}`
        : '';
    const title = stripHtmlAndTruncate(`${r.name} ${release.tagName}${titleSuffix}`, 140);
    const notesSummary = release.notes ? summarizeReleaseNotes(release.notes) : '';
    const summary =
      notesSummary ||
      (releaseName && releaseName !== release.tagName ? stripHtmlAndTruncate(releaseName, 195) : '') ||
      stripHtmlAndTruncate(r.description || `Released ${release.tagName} of ${r.name}.`, 195);

    items.push({
      id: `release:${r.id}:${release.tagName}`,
      title,
      summary,
      section: 'releases',
      sectionLabel: 'Plugin Releases',
      source: 'GitHub Releases',
      author: r.githubOwner || r.upluginMeta?.createdBy || r.name,
      publishedAt: toIsoDate(release.publishedAt),
      url,
      ...(r.imageUrl ? { imageUrl: r.imageUrl } : {}),
    });
  }
  return items;
}
