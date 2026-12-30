import { formatNewsDate, type NewsItem } from './news.js';
import type { NewsJournalData } from './newsIngestor.js';
import { buildExampleReviews } from './reviews.js';
import { sortUeVersionsDesc } from './sort.js';
import type { CatalogOutput, CatalogResource } from './types.js';
import type { UndergroundEntry } from './underground.js';

export type FeedCardKind =
  | 'resource'
  | 'news'
  | 'review'
  | 'quiet-gem'
  | 'stack'
  | 'creator'
  | 'underground';
export type HomeRowLayout =
  | 'poster-row'
  | 'mixed-bento'
  | 'stacks-row'
  | 'creators-row'
  | 'underground-picks';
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
  stats: FeedCardStats;
  reason: string;
  span?: 'wide' | 'normal';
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

export interface HomeFeedOptions {
  rowOrder?: string[];
  signedIn?: boolean;
  undergroundEntries?: UndergroundEntry[];
  pinUndergroundFirst?: boolean;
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

export function pickCodeReviewStandouts(resources: CatalogResource[], limit = 3): CatalogResource[] {
  return resources
    .filter(
      (r) =>
        !r.isArchived &&
        (r.categoryGroupSlug === 'plugins' || Boolean(r.upluginMeta)) &&
        r.codeReview?.scope === 'full' &&
        typeof r.codeReview.overallScore === 'number',
    )
    .sort(
      (a, b) =>
        (b.codeReview?.overallScore ?? 0) - (a.codeReview?.overallScore ?? 0) ||
        (b.githubStars || 0) - (a.githubStars || 0) ||
        activityMs(b) - activityMs(a),
    )
    .slice(0, limit);
}

export function pickActiveCreators(
  resources: CatalogResource[],
  base: string,
  limit = 6,
): FeedCardItem[] {
  const cleanBase = base.replace(/\/+$/, '');
  const byOwner = new Map<
    string,
    {
      owner: string;
      slug: string;
      displayName: string;
      bio: string | null;
      avatarUrl: string;
      hasSponsors: boolean;
      totalStars: number;
      resources: CatalogResource[];
    }
  >();

  for (const r of resources) {
    if (r.isArchived || !r.githubOwner) continue;
    const slug = r.githubOwner.toLowerCase();
    const displayCandidate = r.memberProfile?.name || r.upluginMeta?.createdBy || r.githubOwner;
    const avatarCandidate =
      r.memberProfile?.avatarUrl || `https://github.com/${r.githubOwner}.png?size=64`;
    const hasSponsors = Boolean(r.memberProfile?.hasSponsorsListing || r.fundingLinks.length > 0);
    const existing = byOwner.get(slug);
    if (existing) {
      existing.resources.push(r);
      existing.totalStars += r.githubStars || 0;
      if (r.memberProfile?.name) existing.displayName = r.memberProfile.name;
      if (!existing.bio && r.memberProfile?.bio) existing.bio = r.memberProfile.bio;
      if (r.memberProfile?.avatarUrl) existing.avatarUrl = r.memberProfile.avatarUrl;
      if (hasSponsors) existing.hasSponsors = true;
    } else {
      byOwner.set(slug, {
        owner: r.githubOwner,
        slug,
        displayName: displayCandidate,
        bio: r.memberProfile?.bio ?? null,
        avatarUrl: avatarCandidate,
        hasSponsors,
        totalStars: r.githubStars || 0,
        resources: [r],
      });
    }
  }

  return Array.from(byOwner.values())
    .sort(
      (a, b) =>
        b.totalStars - a.totalStars ||
        b.resources.length - a.resources.length ||
        a.slug.localeCompare(b.slug),
    )
    .slice(0, limit)
    .map((creator) => {
      const topPlugin = creator.resources
        .slice()
        .sort((a, b) => (b.githubStars || 0) - (a.githubStars || 0) || activityMs(b) - activityMs(a))[0];
      const categories = Array.from(new Set(creator.resources.map((r) => r.category).filter(Boolean))).slice(0, 2);
      const pluginCountLabel = `${creator.resources.length} ${creator.resources.length === 1 ? 'plugin' : 'plugins'}`;
      const tags = [
        ...categories,
        pluginCountLabel,
        ...(creator.hasSponsors ? ['Sponsor'] : []),
      ];

      return {
        id: `creator-${creator.slug}`,
        kind: 'creator',
        title: creator.displayName,
        excerpt:
          creator.bio ||
          `Maintains ${creator.resources.length} open-source Unreal ${creator.resources.length === 1 ? 'project' : 'projects'}.`,
        detailHref: `${cleanBase}/members/${creator.slug}/`,
        authorName: creator.displayName,
        authorHandle: `@${creator.owner}`,
        authorAvatarUrl: creator.avatarUrl,
        tags,
        metaText: `Top: ${topPlugin.name}`,
        stats: {
          upvotes: creator.totalStars || 12,
          comments: creator.resources.length,
          impressions: formatImpressions(Math.max(420, (creator.totalStars || 15) * 28)),
        },
        reason: 'Active Unreal Engine creator & maintainer',
      };
    });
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
    imageUrl: r.imageUrl ?? null,
    score: r.codeReview?.scope === 'full' ? (r.codeReview.overallScore ?? null) : null,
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
  const top = entries.slice(0, 3);
  const kindLabels = Array.from(new Set(top.map((e) => e.kindLabel))).slice(0, 2);
  const excerpt =
    top.length > 0
      ? top.map((e) => e.title).join(' · ')
      : 'Latest site updates, plugin releases, repo updates, code reviews, and news.';

  return {
    id: 'ue-underground-top',
    kind: 'underground',
    title: 'UE Underground',
    excerpt,
    detailHref: `${base}/underground/`,
    authorName: 'AwesomeUnreal',
    authorHandle: '@ueunderground.bsky.social',
    tags: ['UE Underground', ...kindLabels],
    metaText: top[0] ? `${shortDate(top[0].at)} · ${entries.length} dispatches` : 'Underground feed',
    stats: {
      upvotes: Math.max(12, entries.length),
      comments: entries.length,
      impressions: formatImpressions(Math.max(420, entries.length * 85)),
    },
    reason: 'Top dispatches from Unreal Underground',
  };
}

function codeReviewStandoutToCard(r: CatalogResource, base: string): FeedCardItem {
  const baseCard = resourceToCard(
    r,
    base,
    'resource',
    'Code Review Standout: full code-review score',
  );
  const langTag = r.hasBuildCs ? 'C++' : null;
  const moduleTag = r.moduleType && r.moduleType !== 'unknown' ? r.moduleType : null;
  const tags = [langTag, moduleTag, r.license, r.category].filter((t): t is string => Boolean(t));
  const metaParts = [
    moduleTag,
    r.license,
    shortDate(r.codeReview?.evaluatedAt || r.defaultBranchCommittedAt || r.lastPushedAt),
  ].filter(Boolean);

  return {
    ...baseCard,
    id: `standout-${r.id}`,
    resourceType: 'plugin',
    tags,
    metaText: metaParts.join(' · '),
    score: r.codeReview?.overallScore ?? null,
  };
}

function undergroundEntryToCard(entry: UndergroundEntry, base: string): FeedCardItem {
  const handle = entry.by?.startsWith('@') ? entry.by : '@ueunderground.bsky.social';
  return {
    id: `ug-pick-${entry.id}`,
    kind: 'underground',
    title: entry.title,
    excerpt: entry.body[0] || `${entry.kindLabel} dispatch from Unreal Underground.`,
    detailHref: `${base}/underground/`,
    authorName: entry.by || 'AwesomeUnreal',
    authorHandle: handle,
    tags: ['Underground', entry.kindLabel].filter(Boolean),
    metaText: `${shortDate(entry.at)} · ${entry.kindLabel}`,
    stats: {
      upvotes: 14,
      comments: Math.max(1, entry.links.length),
      impressions: '680',
    },
    reason: `From the Underground (${entry.kindLabel})`,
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

  const quietGems = pickQuietGems(active, 2).map((r) =>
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
    .slice(0, 3)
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
          imageUrl: r.imageUrl ?? null,
          rating: rev.rating,
          compatStatus: rev.compatStatus,
          stats: {
            upvotes: Math.max(8, rev.rating * 7),
            comments: 3,
            impressions: formatImpressions(1850 + rev.rating * 240),
          },
          reason: `Recent ${rev.ueVersion ?? 'UE5'} compatibility review`,
        })),
    )
    .slice(0, 2);

  const recentReleases = active
    .filter((r) => activityMs(r) > 0)
    .slice()
    .sort((a, b) => activityMs(b) - activityMs(a))
    .slice(0, 2)
    .map((r) => resourceToCard(r, cleanBase, 'resource', 'Recently updated repository'));

  const mixedItems: FeedCardItem[] = [
    newsToCard(news.lead, cleanBase, 'wide'),
    ...recentReleases.slice(0, 1),
    ...reviewCards.slice(0, 1),
    ...quietGems.slice(0, 1),
    ...(news.featured[0] ? [newsToCard(news.featured[0], cleanBase)] : []),
    ...recentReleases.slice(1, 2),
    ...reviewCards.slice(1, 2),
  ];

  const pickStack = (re: RegExp) => {
    const matched = active.filter((r) => re.test(`${r.category} ${r.name} ${r.description}`));
    return (matched.length > 0 ? matched : active).slice(0, 3);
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

  const stackCards: FeedCardItem[] = stackDefs.map((s) => ({
    id: s.id,
    kind: 'stack',
    title: s.title,
    excerpt: s.items.map((x) => x.name).join(' · '),
    detailHref: `${cleanBase}/preview/dashboard/#stacks`,
    authorName: s.curator,
    authorHandle: s.curator,
    tags: ['Project Stack', `${s.items.length} plugins`],
    metaText: 'Curated Stack',
    collageImages: s.items.map((x) => x.imageUrl).filter((u): u is string => Boolean(u)),
    stats: {
      upvotes: s.items.reduce((sum, x) => sum + (x.githubStars || 10), 0),
      comments: 6,
      impressions: '4.2K',
    },
    reason: 'Popular community project stack',
  }));

  const creatorCards = pickActiveCreators(active, cleanBase, 6);

  const standoutCards = pickCodeReviewStandouts(active, 3).map((r) =>
    codeReviewStandoutToCard(r, cleanBase),
  );
  const undergroundEntries = options.undergroundEntries ?? [];
  const undergroundPickCards =
    undergroundEntries.length > 0
      ? undergroundEntries.slice(0, 3).map((e) => undergroundEntryToCard(e, cleanBase))
      : [buildUndergroundCard([], cleanBase)];
  const undergroundPicksItems: FeedCardItem[] = [...standoutCards, ...undergroundPickCards];

  const rows: HomeRowConfig[] = [
    {
      id: 'spotlight',
      title: 'Spotlight & New This Week',
      actionLabel: 'Browse Catalog →',
      actionHref: `${cleanBase}/preview/home/`,
      layout: 'poster-row',
      audience: 'all',
      items: spotlight,
    },
    {
      id: 'mixed-feed',
      title: 'Community Feed',
      actionLabel: 'All News →',
      actionHref: `${cleanBase}/news/`,
      layout: 'mixed-bento',
      audience: 'all',
      items: mixedItems,
    },
    {
      id: 'stacks',
      title: 'Popular Project Stacks',
      actionLabel: 'Build a Stack →',
      actionHref: `${cleanBase}/preview/dashboard/`,
      layout: 'stacks-row',
      audience: 'all',
      items: stackCards,
    },
    {
      id: 'creators',
      title: 'Active Creators & Maintainers',
      actionLabel: 'All Creators →',
      actionHref: `${cleanBase}/members/`,
      layout: 'creators-row',
      audience: 'all',
      items: creatorCards,
    },
    {
      id: 'underground-picks',
      title: 'Underground & Code-Reviewed Picks',
      actionLabel: 'Explore Underground →',
      actionHref: `${cleanBase}/underground/`,
      layout: 'underground-picks',
      audience: 'all',
      items: undergroundPicksItems,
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
