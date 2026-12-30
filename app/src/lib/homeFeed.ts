import { formatNewsDate, type NewsItem } from './news.js';
import type { NewsJournalData } from './newsIngestor.js';
import { buildExampleReviews } from './reviews.js';
import { socialGraphicDataUri } from './socialGraphic.js';
import { sortUeVersionsDesc } from './sort.js';
import type { CatalogOutput, CatalogResource } from './types.js';
import { undergroundAnchorId, type UndergroundEntry } from './underground.js';

export type FeedCardKind =
  | 'resource'
  | 'news'
  | 'review'
  | 'quiet-gem'
  | 'stack'
  | 'creator'
  | 'underground';
export type HomeRowLayout = 'poster-row' | 'mixed-bento' | 'stacks-row' | 'creators-row';
export type HomeRowAudience = 'all' | 'signed-in' | 'signed-out';

export interface FeedCardStats {
  upvotes: number;
  comments: number;
  impressions: string;
}

export interface FeedCardItem {
  id: string;
  kind: FeedCardKind;
  resourceType?: 'plugin' | 'resource';
  title: string;
  excerpt?: string;
  detailHref: string;
  externalUrl?: string;
  subjectUrl?: string;
  authorName: string;
  authorHandle?: string;
  authorAvatarUrl?: string | null;
  tags: string[];
  metaText: string;
  imageUrl?: string | null;
  collageImages?: string[];
  rating?: number | null;
  compatStatus?: string | null;
  score?: number | null;
  ueVersion?: string | null;
  stats: FeedCardStats;
  reason: string;
  span?: 'wide' | 'normal';
  undergroundHeadlines?: Array<{ title: string; href: string }>;
}

export interface HomeRowConfig {
  id: string;
  title: string;
  actionLabel?: string;
  actionHref?: string;
  layout: HomeRowLayout;
  audience: HomeRowAudience;
  items: FeedCardItem[];
}

export interface BentoTile {
  item: FeedCardItem;
  colStart: number;
  colSpan: number;
  rowStart: number;
  rowSpan: number;
}

const CORPORATE_ORGS = new Set([
  'epicgames',
  'microsoft',
  'google',
  'nvidia',
  'tencent',
  'unity',
  'unity-technologies',
  'meta',
  'facebook',
  'amazon',
  'aws',
  'valvesoftware',
  'autodesk',
  'sidefx',
  'unrealengine',
  'jetbrains',
  'intel',
  'amd',
  'adobe',
  'sony',
  'cloudflare',
  'github',
  'oculus',
  'qualcomm',
  'arm',
  'apple',
  'oracle',
  'ibm',
  'samsung',
  'ea',
  'ubisoft',
  'activision',
  'blizzard',
  'riotgames',
  'crytek',
  'rebellion',
  'embark-studios',
  'spatialos',
  'improbable',
  'sentry',
  'getsentry',
  'datadog',
]);

const CORPORATE_SUFFIX_RE =
  /\b(inc\.?|llc|ltd\.?|corp\.?|corporation|gmbh|pty|plc|s\.a\.|co\.?,?\s*ltd\.?|technologies|interactive|entertainment)\b/i;

/** Returns true when a GitHub owner or plugin creator looks like a corporate org. */
export function isCorporateCreator(login: string, resources: CatalogResource[]): boolean {
  const lowerLogin = login.trim().toLowerCase();
  if (CORPORATE_ORGS.has(lowerLogin)) return true;
  if (CORPORATE_SUFFIX_RE.test(login)) return true;

  for (const r of resources) {
    const owner = r.githubOwner?.trim();
    if (owner && (CORPORATE_ORGS.has(owner.toLowerCase()) || CORPORATE_SUFFIX_RE.test(owner))) {
      return true;
    }
    const createdBy = r.upluginMeta?.createdBy?.trim();
    if (createdBy && CORPORATE_SUFFIX_RE.test(createdBy)) {
      return true;
    }
    const profileName = r.memberProfile?.name?.trim();
    if (profileName && CORPORATE_SUFFIX_RE.test(profileName)) {
      return true;
    }
  }
  return false;
}

function getBentoTileSpan(
  item: FeedCardItem,
  rowCount: number,
): { colSpan: number; rowSpan: number } {
  let colSpan = 1;
  let rowSpan = 1;

  if (item.kind === 'news' && item.span === 'wide') {
    colSpan = 2;
    rowSpan = 2;
  } else if (item.kind === 'review' || item.kind === 'news') {
    colSpan = 2;
    rowSpan = 1;
  } else if (item.kind === 'resource' || item.kind === 'stack') {
    colSpan = 1;
    rowSpan = 2;
  }

  return {
    colSpan,
    rowSpan: Math.min(rowSpan, Math.max(1, rowCount)),
  };
}

/** Packs mixed feed cards left-to-right into a deterministic 2D grid of `rowCount` rows. */
export function packBentoTiles(items: FeedCardItem[], rowCount = 4): BentoTile[] {
  const rows = Math.max(1, Math.floor(rowCount));
  const occupied = new Set<string>();
  const tiles: BentoTile[] = [];

  const isFree = (colStart: number, rowStart: number, colSpan: number, rowSpan: number) => {
    if (rowStart + rowSpan - 1 > rows) return false;
    for (let c = colStart; c < colStart + colSpan; c += 1) {
      for (let r = rowStart; r < rowStart + rowSpan; r += 1) {
        if (occupied.has(`${c},${r}`)) return false;
      }
    }
    return true;
  };

  const markOccupied = (colStart: number, rowStart: number, colSpan: number, rowSpan: number) => {
    for (let c = colStart; c < colStart + colSpan; c += 1) {
      for (let r = rowStart; r < rowStart + rowSpan; r += 1) {
        occupied.add(`${c},${r}`);
      }
    }
  };

  for (const item of items) {
    const { colSpan, rowSpan } = getBentoTileSpan(item, rows);
    let placed = false;
    for (let col = 1; !placed; col += 1) {
      for (let row = 1; row <= rows - rowSpan + 1; row += 1) {
        if (isFree(col, row, colSpan, rowSpan)) {
          markOccupied(col, row, colSpan, rowSpan);
          tiles.push({ item, colStart: col, colSpan, rowStart: row, rowSpan });
          placed = true;
          break;
        }
      }
    }
  }

  return tiles;
}

export interface HomeFeedOptions {
  rowOrder?: string[];
  signedIn?: boolean;
  undergroundEntries?: UndergroundEntry[];
  pinUndergroundFirst?: boolean;
}

export interface CodeReviewStandout {
  id: string;
  name: string;
  score: number;
  lang: string;
  license: string | null;
  detailHref: string;
}

export interface UndergroundSpotlight {
  id: string;
  title: string;
  excerpt: string;
  href: string;
  imageUrl?: string | null;
}

export function buildCodeReviewStandouts(
  catalog: CatalogOutput,
  base: string,
  limit = 4,
): CodeReviewStandout[] {
  const cleanBase = base.replace(/\/+$/, '');
  return catalog.resources
    .filter((r) => !r.isArchived && typeof r.codeReview?.overallScore === 'number')
    .sort(
      (a, b) =>
        (b.codeReview?.overallScore ?? 0) - (a.codeReview?.overallScore ?? 0) ||
        b.githubStars - a.githubStars,
    )
    .slice(0, limit)
    .map((r) => ({
      id: r.id,
      name: r.name,
      score: Math.round(r.codeReview!.overallScore!),
      lang: r.hasBuildCs
        ? 'C++'
        : r.moduleType === 'editor'
          ? 'Editor'
          : r.moduleType === 'runtime'
            ? 'Runtime'
            : 'UE5',
      license: r.license || null,
      detailHref: `${cleanBase}/resources/${r.id}/`,
    }));
}

export function buildUndergroundSpotlight(
  entries: UndergroundEntry[],
  catalog: CatalogOutput,
  news: NewsJournalData,
  base: string,
): UndergroundSpotlight | null {
  if (!entries.length) return null;
  const cleanBase = base.replace(/\/+$/, '');
  const entry = entries[0];

  let imageUrl: string | null | undefined;
  const parts = entry.id.split(':');
  if (parts.length >= 2) {
    const matchedResource = catalog.resources.find((r) => r.id === parts[1]);
    if (matchedResource?.imageUrl) {
      imageUrl = matchedResource.imageUrl;
    }
  }
  if (!imageUrl && entry.kind === 'news') {
    const matchedNews = [news.lead, ...news.featured, ...(news.items ?? [])].find(
      (n) => n.title === entry.title || entry.links.some((l) => l.href === n.url),
    );
    imageUrl = matchedNews?.imageUrl;
  }
  if (!imageUrl) {
    imageUrl =
      catalog.resources.find((r) => !r.isArchived && Boolean(r.imageUrl))?.imageUrl ??
      news.lead.imageUrl ??
      null;
  }

  return {
    id: entry.id,
    title: entry.title,
    excerpt:
      entry.body[0] ||
      'Latest dispatches, releases, and code-review highlights from the Awesome Unreal community.',
    href: `${cleanBase}/underground/#${undergroundAnchorId(entry.id)}`,
    imageUrl,
  };
}

function formatImpressions(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(n);
}

function activityMs(r: CatalogResource): number {
  const raw = r.defaultBranchCommittedAt || r.lastPushedAt || '';
  return raw ? Date.parse(raw) || 0 : 0;
}

function shortDate(iso: string | null | undefined): string {
  if (!iso) return 'Recent';
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return 'Recent';
  return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function pickQuietGems(resources: CatalogResource[], limit = 3): CatalogResource[] {
  return resources
    .filter(
      (r) =>
        !r.isArchived &&
        r.sourceType === 'github' &&
        r.githubStars < 150 &&
        Boolean(r.upluginMeta) &&
        Boolean(r.license),
    )
    .sort((a, b) => {
      const scoreA = (a.codeReview?.overallScore ?? 60) * 10 + (a.hasBuildCs ? 50 : 0) + a.githubStars;
      const scoreB = (b.codeReview?.overallScore ?? 60) * 10 + (b.hasBuildCs ? 50 : 0) + b.githubStars;
      return scoreB - scoreA || activityMs(b) - activityMs(a);
    })
    .slice(0, limit);
}

function resourceToCard(
  r: CatalogResource,
  base: string,
  kind: 'resource' | 'quiet-gem',
  reason: string,
): FeedCardItem {
  const topUe = sortUeVersionsDesc(r.ueVersions)[0];
  const tags = [
    r.category,
    ...(topUe ? [`UE ${topUe}`] : []),
    ...(r.topics ?? []).slice(0, 2),
  ].filter(Boolean);
  const author = r.upluginMeta?.createdBy || r.githubOwner || 'Community';
  const avatar =
    r.memberProfile?.avatarUrl ||
    (r.githubOwner ? `https://github.com/${r.githubOwner}.png?size=64` : null);
  const dateLabel = shortDate(r.defaultBranchCommittedAt || r.lastPushedAt);
  const relLabel = r.latestRelease?.tagName ? ` · ${r.latestRelease.tagName}` : '';

  const resourceType: 'plugin' | 'resource' =
    r.categoryGroupSlug === 'plugins' || Boolean(r.upluginMeta) ? 'plugin' : 'resource';

  return {
    id: `${kind}-${r.id}`,
    kind,
    resourceType,
    title: r.name,
    excerpt: r.description,
    detailHref: `${base}/resources/${r.id}/`,
    externalUrl: r.subjectUrl,
    subjectUrl: r.subjectUrl,
    authorName: author,
    authorHandle: r.githubOwner ? `@${r.githubOwner}` : undefined,
    authorAvatarUrl: avatar,
    tags,
    metaText: `${dateLabel}${relLabel}`,
    imageUrl:
      r.imageUrl ||
      socialGraphicDataUri({
        id: r.id,
        name: r.name,
        category: r.category,
        categoryGroupSlug: r.categoryGroupSlug,
      }),
    score: r.codeReview?.scope === 'full' ? (r.codeReview.overallScore ?? null) : null,
    ueVersion: topUe ?? null,
    stats: {
      upvotes: r.githubStars || 12,
      comments: buildExampleReviews(r).length,
      impressions: formatImpressions(Math.max(420, (r.githubStars || 25) * 42)),
    },
    reason,
  };
}

function newsToCard(item: NewsItem, base: string, span: 'wide' | 'normal' = 'normal'): FeedCardItem {
  return {
    id: `news-${item.id}`,
    kind: 'news',
    title: item.title,
    excerpt: item.summary,
    detailHref: `${base}/news/#${encodeURIComponent(item.id)}`,
    externalUrl: item.url,
    authorName: item.author || item.source,
    tags: [item.sectionLabel, item.source].filter(Boolean),
    metaText: `${formatNewsDate(item.publishedAt)} · News`,
    imageUrl: item.imageUrl ?? null,
    stats: {
      upvotes: item.hearts || 18,
      comments: Math.max(2, Math.round((item.hearts || 10) / 4)),
      impressions: formatImpressions((item.hearts || 20) * 180),
    },
    reason: `Featured in ${item.sectionLabel}`,
    span,
  };
}

function buildUndergroundCard(entries: UndergroundEntry[], base: string): FeedCardItem {
  const undergroundHeadlines = entries.slice(0, 10).map((e) => ({
    title: e.title,
    href: `${base}/underground/#${undergroundAnchorId(e.id)}`,
  }));

  return {
    id: 'ue-underground-top',
    kind: 'underground',
    title: 'UE Underground',
    excerpt: undefined,
    detailHref: `${base}/underground/`,
    authorName: 'Au',
    authorHandle: 'Au',
    tags: [],
    metaText: '',
    stats: {
      upvotes: 0,
      comments: 0,
      impressions: '0',
    },
    reason: 'Top dispatches from Unreal Underground',
    undergroundHeadlines,
  };
}

export function buildHomeRows(
  catalog: CatalogOutput,
  news: NewsJournalData,
  base: string,
  options: HomeFeedOptions = {},
): HomeRowConfig[] {
  const cleanBase = base.replace(/\/+$/, '');
  const active = catalog.resources.filter((r) => !r.isArchived);

  const spotlightBase = active
    .slice()
    .sort((a, b) => {
      const sA = a.githubStars + (a.imageUrl ? 350 : 0) + (a.latestRelease ? 150 : 0);
      const sB = b.githubStars + (b.imageUrl ? 350 : 0) + (b.latestRelease ? 150 : 0);
      return sB - sA || activityMs(b) - activityMs(a);
    })
    .slice(0, 8)
    .map((r) => resourceToCard(r, cleanBase, 'resource', 'Trending in Awesome Unreal'));

  const undergroundCard = buildUndergroundCard(options.undergroundEntries ?? [], cleanBase);
  const spotlight = options.pinUndergroundFirst
    ? [undergroundCard, ...spotlightBase.slice(0, 7)]
    : spotlightBase.length > 0
      ? [spotlightBase[0], undergroundCard, ...spotlightBase.slice(1, 7)]
      : [undergroundCard];

  const quietGems = pickQuietGems(active, 4).map((r) =>
    resourceToCard(
      r,
      cleanBase,
      'quiet-gem',
      'Quiet Gem: low star count with strong .uplugin and code-review signals',
    ),
  );

  const reviewCards: FeedCardItem[] = active
    .slice()
    .sort((a, b) => b.githubStars - a.githubStars)
    .slice(0, 6)
    .flatMap((r) =>
      buildExampleReviews(r)
        .slice(0, 1)
        .map((rev) => ({
          id: `review-${r.id}`,
          kind: 'review' as const,
          title: `${rev.authorHandle} reviewed ${r.name}`,
          excerpt: `“${rev.title}” — ${rev.body}`,
          detailHref: `${cleanBase}/resources/${r.id}/#community-reviews`,
          externalUrl: r.subjectUrl,
          subjectUrl: r.subjectUrl,
          authorName: rev.authorHandle,
          authorHandle: rev.authorHandle,
          tags: [r.category, ...(rev.ueVersion ? [`UE ${rev.ueVersion}`] : [])],
          metaText: shortDate(rev.createdAt),
          imageUrl:
            r.imageUrl ||
            socialGraphicDataUri({
              id: r.id,
              name: r.name,
              category: r.category,
              categoryGroupSlug: r.categoryGroupSlug,
            }),
          rating: rev.rating,
          compatStatus: rev.compatStatus,
          ueVersion: rev.ueVersion ?? null,
          stats: {
            upvotes: Math.max(8, rev.rating * 7),
            comments: 3,
            impressions: formatImpressions(1850 + rev.rating * 240),
          },
          reason: `Recent ${rev.ueVersion ?? 'UE5'} compatibility review`,
        })),
    )
    .slice(0, 4);

  const recentReleases = active
    .filter((r) => activityMs(r) > 0)
    .slice()
    .sort((a, b) => activityMs(b) - activityMs(a))
    .slice(0, 4)
    .map((r) => resourceToCard(r, cleanBase, 'resource', 'Recently updated repository'));

  const extraNews = [...news.featured, ...(news.items ?? [])]
    .filter((n) => n.id !== news.lead.id)
    .slice(0, 5)
    .map((n, idx) => newsToCard(n, cleanBase, idx === 2 ? 'wide' : 'normal'));

  const mixedItems: FeedCardItem[] = [
    newsToCard(news.lead, cleanBase, 'wide'),
    ...reviewCards.slice(0, 1),
    ...extraNews.slice(0, 1),
    ...recentReleases.slice(0, 1),
    ...quietGems.slice(0, 1),
    ...quietGems.slice(1, 2),
    ...reviewCards.slice(1, 2),
    ...extraNews.slice(1, 2),
    ...recentReleases.slice(1, 2),
    ...extraNews.slice(2, 3),
    ...reviewCards.slice(2, 3),
    ...recentReleases.slice(2, 3),
    ...quietGems.slice(2, 3),
    ...extraNews.slice(3, 5),
    ...reviewCards.slice(3, 4),
    ...recentReleases.slice(3, 4),
    ...quietGems.slice(3, 4),
  ];

  const pickStack = (re: RegExp) => {
    const matched = active.filter((r) => re.test(`${r.category} ${r.name} ${r.description}`));
    return (matched.length > 0 ? matched : active).slice(0, 5);
  };

  const stackDefs = [
    {
      id: 'stack-gameplay',
      title: 'UE5 Gameplay & AI Starter',
      curator: '@scottkirvan.com',
      items: pickStack(/ability|gameplay|ai|dialogue|movement/i),
    },
    {
      id: 'stack-multiplayer',
      title: 'Multiplayer & Backend Kit',
      curator: '@sandboxen.bsky.social',
      items: pickStack(/network|online|session|http|rest|socket/i),
    },
    {
      id: 'stack-automation',
      title: 'AI Agents & Editor Automation',
      curator: '@ueunderground.bsky.social',
      items: pickStack(/mcp|ai|editor|automation|script/i),
    },
  ];

  const stackCards: FeedCardItem[] = stackDefs.map((s) => {
    const topUe = s.items.flatMap((x) => sortUeVersionsDesc(x.ueVersions))[0];
    return {
      id: s.id,
      kind: 'stack',
      title: s.title,
      excerpt: s.items.map((x) => x.name).join(' · '),
      detailHref: `${cleanBase}/stacks/?stack=${encodeURIComponent(s.id)}`,
      authorName: s.curator,
      authorHandle: s.curator,
      tags: ['Project Stack', `${s.items.length} plugins`, ...(topUe ? [`UE ${topUe}+`] : [])],
      metaText: `${s.items.length} plugins${topUe ? ` · UE ${topUe}+` : ''}`,
      collageImages: s.items.map(
        (x) =>
          x.imageUrl ||
          socialGraphicDataUri({
            id: x.id,
            name: x.name,
            category: x.category,
            categoryGroupSlug: x.categoryGroupSlug,
          }),
      ),
      ueVersion: topUe ?? null,
      stats: {
        upvotes: s.items.reduce((sum, x) => sum + (x.githubStars || 10), 0),
        comments: 6,
        impressions: '4.2K',
      },
      reason: 'Popular community project stack',
    };
  });

  const creatorMap = new Map<
    string,
    {
      login: string;
      resources: CatalogResource[];
      totalStars: number;
    }
  >();
  for (const r of active) {
    const login = r.memberProfile?.login || r.githubOwner;
    if (!login) continue;
    const key = login.toLowerCase();
    const existing = creatorMap.get(key);
    if (existing) {
      existing.resources.push(r);
      existing.totalStars += r.githubStars || 0;
    } else {
      creatorMap.set(key, {
        login,
        resources: [r],
        totalStars: r.githubStars || 0,
      });
    }
  }

  const allCreators = Array.from(creatorMap.values());
  const indieCreators = allCreators.filter((c) => !isCorporateCreator(c.login, c.resources));
  const selectedCreators = indieCreators.length > 0 ? indieCreators : allCreators;

  const creatorCards: FeedCardItem[] = selectedCreators
    .sort((a, b) => {
      const hasProfA = a.resources.some((r) => Boolean(r.memberProfile)) ? 1 : 0;
      const hasProfB = b.resources.some((r) => Boolean(r.memberProfile)) ? 1 : 0;
      return hasProfB - hasProfA || b.totalStars - a.totalStars;
    })
    .slice(0, 8)
    .map(({ login, resources, totalStars }) => {
      const sorted = resources.slice().sort((a, b) => b.githubStars - a.githubStars);
      const top = sorted[0];
      const profile = sorted.find((r) => r.memberProfile)?.memberProfile;
      const displayName = profile?.name || top.upluginMeta?.createdBy || login;
      const hasSponsor = Boolean(profile?.hasSponsorsListing || sorted.some((r) => r.fundingLinks.length > 0));
      return {
        id: `creator-${login.toLowerCase()}`,
        kind: 'creator',
        title: displayName,
        excerpt: profile?.bio || top.description,
        detailHref: `${cleanBase}/resources/${top.id}/`,
        externalUrl: top.subjectUrl,
        subjectUrl: top.subjectUrl,
        authorName: displayName,
        authorHandle: `@${login}`,
        authorAvatarUrl: profile?.avatarUrl || `https://github.com/${login}.png?size=64`,
        tags: [...(hasSponsor ? ['Sponsor'] : []), top.category].filter(Boolean),
        metaText: `Top: ${top.name}`,
        stats: {
          upvotes: Math.max(12, totalStars),
          comments: resources.length,
          impressions: formatImpressions(Math.max(420, totalStars * 35)),
        },
        reason: 'Active Unreal Engine plugin maintainer',
      };
    });

  const rows: HomeRowConfig[] = [
    {
      id: 'spotlight',
      title: 'Spotlight & New This Week',
      actionLabel: 'View All →',
      actionHref: `${cleanBase}/preview/home/`,
      layout: 'poster-row',
      audience: 'all',
      items: spotlight,
    },
    {
      id: 'mixed-feed',
      title: 'Mixed Community Feed',
      actionLabel: 'View All →',
      actionHref: `${cleanBase}/news/`,
      layout: 'mixed-bento',
      audience: 'all',
      items: mixedItems,
    },
    {
      id: 'stacks',
      title: 'Popular Project Stacks',
      actionLabel: 'View All →',
      actionHref: `${cleanBase}/stacks/`,
      layout: 'stacks-row',
      audience: 'all',
      items: stackCards,
    },
    {
      id: 'creators',
      title: 'Active Creators & Maintainers',
      actionLabel: 'View All →',
      actionHref: `${cleanBase}/network/`,
      layout: 'creators-row',
      audience: 'all',
      items: creatorCards,
    },
  ];

  const filtered = rows.filter((row) => {
    if (row.audience === 'all') return true;
    return options.signedIn ? row.audience === 'signed-in' : row.audience === 'signed-out';
  });

  if (options.rowOrder && options.rowOrder.length > 0) {
    const rank = new Map(options.rowOrder.map((id, i) => [id, i]));
    return filtered.slice().sort((a, b) => (rank.get(a.id) ?? 999) - (rank.get(b.id) ?? 999));
  }

  return filtered;
}
