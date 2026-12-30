export type SortKey =
  | 'popular'
  | 'readme'
  | 'stars'
  | 'updated'
  | 'name'
  | 'author'
  | 'sponsorable'
  | 'forks'
  | 'created'
  | 'ue';

export type SortDir = 'asc' | 'desc';

export interface SortableItem {
  order: number;
  stars: number;
  starsLastYear?: number;
  forks: number;
  pushedAt: number;
  createdAt: number;
  ueScore: number;
  name: string;
  author: string;
  sponsorable: number;
  isArchived?: boolean;
  popularityMultiplier?: number;
}

export function popularScore(item: SortableItem, nowMs = Date.now()): number {
  const effectiveStars = Math.min(Math.max(0, item.starsLastYear ?? item.stars), 1500);
  const effectiveForks = Math.min(Math.max(0, item.forks), 300);
  const starBase = Math.log10(effectiveStars + 1) + 0.3 * Math.log10(effectiveForks + 1);
  const daysSinceUpdate = item.pushedAt > 0 ? Math.max(0, (nowMs - item.pushedAt) / 86_400_000) : 3650;
  const recency = Math.pow(0.5, daysSinceUpdate / 45);
  const ue5Bonus = item.ueScore >= 500 ? 1.2 : 1;
  const archivedPenalty = item.isArchived ? 0.1 : 1;
  const nerf = item.popularityMultiplier !== undefined ? Math.max(0, item.popularityMultiplier) : 1;
  return starBase * recency * ue5Bonus * archivedPenalty * nerf;
}

export function ueVersionScore(ueVersions: string[]): number {
  let best = -1;
  for (const v of ueVersions) {
    const minorMatch = v.match(/^(\d+)\.(\d+)$/);
    if (minorMatch) {
      const score = Number(minorMatch[1]) * 100 + Number(minorMatch[2]) + 0.5;
      if (score > best) best = score;
      continue;
    }
    const majorMatch = v.match(/^UE(\d+)$/i);
    if (majorMatch) {
      const score = Number(majorMatch[1]) * 100;
      if (score > best) best = score;
    }
  }
  return best;
}

export function sortUeVersionsDesc(versions: string[]): string[] {
  return [...versions].sort((a, b) => {
    const diff = ueVersionScore([b]) - ueVersionScore([a]);
    if (diff !== 0) return diff;
    return b.localeCompare(a);
  });
}

export const DEFAULT_SORT: SortKey = 'updated';

export function defaultDirForKey(key: SortKey): SortDir {
  if (key === 'readme' || key === 'name' || key === 'author') return 'asc';
  return 'desc';
}

export function compareByKey(a: SortableItem, b: SortableItem, key: SortKey, dir: SortDir): number {
  const mult = dir === 'asc' ? 1 : -1;
  switch (key) {
    case 'popular':
      return (popularScore(a) - popularScore(b)) * mult;
    case 'readme':
      return (a.order - b.order) * mult;
    case 'stars':
      return (a.stars - b.stars) * mult;
    case 'forks':
      return (a.forks - b.forks) * mult;
    case 'updated':
      return (a.pushedAt - b.pushedAt) * mult;
    case 'created':
      return (a.createdAt - b.createdAt) * mult;
    case 'sponsorable':
      return (a.sponsorable - b.sponsorable) * mult;
    case 'ue': {
      if (a.ueScore < 0 && b.ueScore < 0) return 0;
      if (a.ueScore < 0) return 1;
      if (b.ueScore < 0) return -1;
      return (a.ueScore - b.ueScore) * mult;
    }
    case 'name':
      return a.name.localeCompare(b.name) * mult;
    case 'author': {
      if (!a.author && !b.author) return 0;
      if (!a.author) return 1;
      if (!b.author) return -1;
      return a.author.localeCompare(b.author) * mult;
    }
  }
}

export function sortItems<T extends SortableItem>(
  items: T[],
  primaryKey: SortKey,
  primaryDir: SortDir,
  thenKey?: SortKey | '',
  thenDir?: SortDir,
): T[] {
  const secondaryKey = thenKey || '';
  const secondaryDir = thenDir ?? (secondaryKey ? defaultDirForKey(secondaryKey) : 'desc');

  return [...items].sort((a, b) => {
    const primary = compareByKey(a, b, primaryKey, primaryDir);
    if (primary !== 0) return primary;
    if (secondaryKey && secondaryKey !== primaryKey) {
      const secondary = compareByKey(a, b, secondaryKey, secondaryDir);
      if (secondary !== 0) return secondary;
    }
    return a.order - b.order;
  });
}

export type ActiveTimeframe = '3mo' | '6mo' | '1yr';

const DAY_MS = 86_400_000;

/** Classifies a resource's recent activity window from defaultBranchCommittedAt or lastPushedAt. */
export function activeTimeframe(
  r: { defaultBranchCommittedAt?: string | null; lastPushedAt?: string | null },
  nowMs = Date.now(),
): ActiveTimeframe | null {
  const raw = r.defaultBranchCommittedAt || r.lastPushedAt;
  if (!raw) return null;
  const ts = Date.parse(raw);
  if (Number.isNaN(ts)) return null;
  const ageDays = (nowMs - ts) / DAY_MS;
  if (ageDays <= 90) return '3mo';
  if (ageDays <= 180) return '6mo';
  if (ageDays <= 365) return '1yr';
  return null;
}

export function matchesActiveTimeframe(
  pushedMs: number,
  within: ActiveTimeframe | '',
  nowMs = Date.now(),
): boolean {
  if (!within) return true;
  if (!(pushedMs > 0)) return false;
  const ageDays = (nowMs - pushedMs) / DAY_MS;
  if (within === '3mo') return ageDays <= 90;
  if (within === '6mo') return ageDays <= 180;
  if (within === '1yr') return ageDays <= 365;
  return true;
}

export interface DevMeterInput {
  maintainedStars: number;
  contributedStars: number;
  maintainedCount: number;
  contributedCount: number;
  latestPushedAt: number;
}

export function computeDevMeterScore(input: DevMeterInput, nowMs = Date.now()): number {
  const recencyBoost =
    input.latestPushedAt > 0
      ? Math.exp(-(nowMs - input.latestPushedAt) / (45 * 86_400_000))
      : 0;
  const multiRepoBreadthBonus =
    input.contributedCount >= 2 ? 1.2 : input.contributedCount === 1 && input.maintainedCount >= 1 ? 0.5 : 0;
  return (
    Math.log10(1 + input.maintainedStars + input.contributedStars * 0.25) * 1.4 +
    input.maintainedCount * 0.6 +
    input.contributedCount * 0.85 +
    multiRepoBreadthBonus +
    recencyBoost
  );
}
