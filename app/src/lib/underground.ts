import type { NewsItem } from './news.js';
import type { CatalogResource, SubmittedBy } from './types.js';

export type UndergroundKind = 'site' | 'release' | 'update' | 'review' | 'news';

export const UNDERGROUND_KIND_LABELS: Record<UndergroundKind, string> = {
  site: 'Site Update',
  release: 'Plugin Release',
  update: 'Repo Update',
  review: 'Code Review',
  news: 'News',
};

export interface UndergroundEntry {
  id: string;
  kind: UndergroundKind;
  kindLabel: string;
  title: string;
  body: string[];
  /** ISO timestamp, or a bare YYYY-MM-DD when the source only has a date. */
  at: string;
  by: string;
  href: string;
  links: Array<{ label: string; href: string }>;
  submittedBy?: SubmittedBy | null;
}

export interface ChangelogRelease {
  version: string;
  url: string;
  date: string;
  sections: Array<{ heading: string; items: string[] }>;
}

function markdownToText(line: string): string {
  return line
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .trim();
}

/** Release notes markdown as plain lines: no markup, fences, HTML or blank lines. */
export function releaseNotesToLines(notes: string): string[] {
  return notes
    .split(/\r?\n/)
    .filter((line) => !/^\s*(```|~~~)/.test(line))
    .map((line) =>
      markdownToText(
        line
          .replace(/<[^>]+>/g, '')
          .replace(/^\s*#{1,6}\s+/, '')
          .replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '')
          .replace(/`([^`]+)`/g, '$1'),
      ),
    )
    .filter(Boolean);
}

export function parseReleasePleaseChangelog(markdown: string): ChangelogRelease[] {
  const releases: ChangelogRelease[] = [];
  let current: ChangelogRelease | null = null;
  for (const line of markdown.split(/\r?\n/)) {
    const version = line.match(/^##\s+\[([^\]]+)\]\(([^)]+)\)\s+\((\d{4}-\d{2}-\d{2})\)/);
    if (version) {
      current = { version: version[1], url: version[2], date: version[3], sections: [] };
      releases.push(current);
      continue;
    }
    if (!current) continue;
    const heading = line.match(/^###\s+(.+?)\s*$/);
    if (heading) {
      current.sections.push({ heading: heading[1], items: [] });
      continue;
    }
    const item = line.match(/^\s*[*-]\s+(.+)$/);
    const section = current.sections[current.sections.length - 1];
    if (item && section) section.items.push(markdownToText(item[1]));
  }
  return releases;
}

interface JournalLike {
  items?: NewsItem[];
  lead?: NewsItem;
  featured?: NewsItem[];
  spotlight?: NewsItem[];
  moreFeatured?: NewsItem[];
  sections?: Array<{ items?: NewsItem[] }>;
}

const hasWebLink = (item: NewsItem) => /^https?:\/\//i.test(item.url);

/** Every stored news item; journals written before items were stored fall back to their picks. */
export function storedNewsItems(journal: JournalLike): NewsItem[] {
  if (Array.isArray(journal.items)) return journal.items.filter(hasWebLink);
  const picks = [
    journal.lead,
    ...(journal.featured ?? []),
    ...(journal.spotlight ?? []),
    ...(journal.moreFeatured ?? []),
    ...(journal.sections ?? []).flatMap((s) => s.items ?? []),
  ].filter((i): i is NewsItem => Boolean(i) && hasWebLink(i as NewsItem));
  return [...new Map(picks.map((i) => [i.url, i])).values()];
}

function ownerOf(r: CatalogResource): string {
  return r.githubOwner || r.upluginMeta?.createdBy || 'unknown';
}

function resourceEntries(r: CatalogResource, base: string): UndergroundEntry[] {
  const page = { label: r.name, href: `${base}/resources/${r.id}/` };
  const entries: UndergroundEntry[] = [];

  const release = r.latestRelease;
  if (release?.publishedAt) {
    entries.push({
      id: `release:${r.id}:${release.tagName}`,
      kind: 'release',
      kindLabel: UNDERGROUND_KIND_LABELS.release,
      title: `${r.name} ${release.tagName}`,
      body: release.notes
        ? releaseNotesToLines(release.notes)
        : release.name && release.name !== release.tagName
          ? [release.name]
          : [],
      at: release.publishedAt,
      by: ownerOf(r),
      href: release.url,
      links: [page],
      ...(r.submittedBy ? { submittedBy: r.submittedBy } : {}),
    });
  }

  const updatedAt = r.defaultBranchCommittedAt || r.lastPushedAt;
  if (updatedAt) {
    entries.push({
      id: `update:${r.id}`,
      kind: 'update',
      kindLabel: UNDERGROUND_KIND_LABELS.update,
      title: r.name,
      body: (r.recentCommits ?? []).map((c) => `${c.sha} ${c.headline}`),
      at: updatedAt,
      by: ownerOf(r),
      href: r.sourceType === 'github' ? `${r.subjectUrl}/commits` : r.subjectUrl,
      links: [page],
      ...(r.submittedBy ? { submittedBy: r.submittedBy } : {}),
    });
  }

  const review = r.codeReview;
  if (review?.evaluatedAt) {
    entries.push({
      id: `review:${r.id}`,
      kind: 'review',
      kindLabel: UNDERGROUND_KIND_LABELS.review,
      title: `${r.name} scored ${review.overallScore ?? 0}/100`,
      body: review.buckets?.length
        ? [review.buckets.map((b) => `${b.label} ${b.score}`).join(' · ')]
        : [],
      at: review.evaluatedAt,
      by: 'AwesomeUnreal',
      href: `${base}/code-review/${r.id}/`,
      links: [page],
    });
  }
  return entries;
}

function siteEntry(release: ChangelogRelease): UndergroundEntry {
  return {
    id: `site:${release.version}`,
    kind: 'site',
    kindLabel: UNDERGROUND_KIND_LABELS.site,
    title: `AwesomeUnreal ${release.version}`,
    body: release.sections.flatMap((s) => s.items.map((item) => `${s.heading}: ${item}`)),
    at: release.date,
    by: 'AwesomeUnreal',
    href: release.url,
    links: [],
  };
}

function newsEntry(item: NewsItem): UndergroundEntry {
  return {
    id: `news:${item.url}`,
    kind: 'news',
    kindLabel: UNDERGROUND_KIND_LABELS.news,
    title: item.title,
    body: item.summary ? [item.summary] : [],
    at: item.publishedAt,
    by: item.author && item.author !== item.source ? `${item.author} via ${item.source}` : item.source,
    href: item.url,
    links: [],
  };
}

export function buildUndergroundEntries(input: {
  resources: CatalogResource[];
  newsItems: NewsItem[];
  changelog: ChangelogRelease[];
  base: string;
}): UndergroundEntry[] {
  const entries = [
    ...input.resources.flatMap((r) => resourceEntries(r, input.base)),
    ...input.changelog.map(siteEntry),
    // Release items surfaced into News are already represented as `kind: 'release'` above.
    ...input.newsItems
      .filter((item) => item.section !== 'releases' && !item.id.startsWith('release:'))
      .map(newsEntry),
  ];
  const time = (e: UndergroundEntry) => Date.parse(e.at) || 0;
  return entries.sort((a, b) => time(b) - time(a));
}

export function undergroundAnchorId(entryId: string): string {
  const slug = entryId
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `ug-${slug || 'entry'}`;
}

export const BODY_LINES_BEFORE_MORE = 3;

export function splitBody(
  body: string[],
  limit = BODY_LINES_BEFORE_MORE,
): { shown: string[]; more: string[] } {
  return { shown: body.slice(0, limit), more: body.slice(limit) };
}

const WEEKDAYS =['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatPostedAt(at: string): string {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return at;
  const date = `${WEEKDAYS[d.getUTCDay()]} ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
  if (/^\d{4}-\d{2}-\d{2}$/.test(at)) return date;
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${date} ${hh}:${mm} UTC`;
}
