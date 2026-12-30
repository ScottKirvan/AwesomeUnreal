import { describe, expect, it } from 'vitest';
import {
  activeTimeframe,
  computeDevMeterScore,
  DEFAULT_SORT,
  defaultDirForKey,
  matchesActiveTimeframe,
  popularScore,
  sortItems,
  sortUeVersionsDesc,
  ueVersionScore,
  type SortableItem,
} from '../src/lib/sort.js';

const items: SortableItem[] = [
  {
    order: 0,
    stars: 50,
    forks: 5,
    pushedAt: 1000,
    createdAt: 500,
    ueScore: 504,
    name: 'beta',
    author: 'zack',
    sponsorable: 0,
  },
  {
    order: 1,
    stars: 200,
    forks: 20,
    pushedAt: 3000,
    createdAt: 200,
    ueScore: 507,
    name: 'alpha',
    author: 'alice',
    sponsorable: 1,
  },
  {
    order: 2,
    stars: 200,
    forks: 40,
    pushedAt: 2000,
    createdAt: 900,
    ueScore: -1,
    name: 'gamma',
    author: '',
    sponsorable: 0,
  },
];

describe('sortItems', () => {
  it('sorts by primary key asc and desc', () => {
    expect(sortItems(items, 'stars', 'desc').map((i) => i.order)).toEqual([1, 2, 0]);
    expect(sortItems(items, 'stars', 'asc').map((i) => i.order)).toEqual([0, 1, 2]);
    expect(sortItems(items, 'name', 'asc').map((i) => i.name)).toEqual(['alpha', 'beta', 'gamma']);
    expect(sortItems(items, 'forks', 'desc').map((i) => i.forks)).toEqual([40, 20, 5]);
    expect(sortItems(items, 'created', 'desc').map((i) => i.createdAt)).toEqual([900, 500, 200]);
  });

  it('applies secondary tie-breaker (e.g. sponsorable desc, then stars desc)', () => {
    expect(sortItems(items, 'stars', 'desc', 'sponsorable', 'desc').map((i) => i.order)).toEqual([
      1, 2, 0,
    ]);
    expect(sortItems(items, 'stars', 'desc', 'forks', 'desc').map((i) => i.order)).toEqual([
      2, 1, 0,
    ]);
  });

  it('pushes empty authors and unknown UE versions to the end regardless of direction', () => {
    expect(sortItems(items, 'author', 'asc').map((i) => i.order)).toEqual([1, 0, 2]);
    expect(sortItems(items, 'author', 'desc').map((i) => i.order)).toEqual([0, 1, 2]);
    expect(sortItems(items, 'ue', 'desc').map((i) => i.order)).toEqual([1, 0, 2]);
    expect(sortItems(items, 'ue', 'asc').map((i) => i.order)).toEqual([0, 1, 2]);
  });

  it('scores UE versions numerically with 5.0 above UE5', () => {
    expect(ueVersionScore(['UE5', '5.7'])).toBe(507.5);
    expect(ueVersionScore(['5.0'])).toBe(500.5);
    expect(ueVersionScore(['UE5'])).toBe(500);
    expect(ueVersionScore(['UE4', '4.27'])).toBe(427.5);
    expect(ueVersionScore([])).toBe(-1);
  });

  it('given no sort chosen, then the homepage sorts by Recently Updated, newest first', () => {
    expect(DEFAULT_SORT).toBe('updated');
    expect(defaultDirForKey(DEFAULT_SORT)).toBe('desc');
  });

  it('provides sensible default directions', () => {
    expect(defaultDirForKey('popular')).toBe('desc');
    expect(defaultDirForKey('readme')).toBe('asc');
    expect(defaultDirForKey('name')).toBe('asc');
    expect(defaultDirForKey('stars')).toBe('desc');
    expect(defaultDirForKey('sponsorable')).toBe('desc');
  });

  it('caps mega-repo stars and gives UE5 entries a 1.2x bonus in popularScore', () => {
    const now = Date.UTC(2026, 11, 21);
    const megaUe4: SortableItem = {
      order: 0,
      stars: 6284,
      forks: 872,
      pushedAt: now,
      createdAt: 0,
      ueScore: 422,
      name: 'puerts',
      author: 'tencent',
      sponsorable: 0,
    };
    const nativeUe5: SortableItem = {
      order: 1,
      stars: 800,
      forks: 100,
      pushedAt: now,
      createdAt: 0,
      ueScore: 505,
      name: 'native',
      author: 'dev',
      sponsorable: 0,
    };
    const cappedClone: SortableItem = { ...megaUe4, stars: 1500, forks: 300 };

    expect(popularScore(megaUe4, now)).toBeCloseTo(popularScore(cappedClone, now), 6);
    expect(popularScore(nativeUe5, now)).toBeGreaterThan(popularScore(megaUe4, now));
    expect(popularScore({ ...nativeUe5, popularityMultiplier: 0.25 }, now)).toBeCloseTo(
      popularScore(nativeUe5, now) * 0.25,
      6,
    );
  });

  it('sorts UE versions descending with 5.9 on top and UE5 under 5.0', () => {
    expect(sortUeVersionsDesc(['4.27', 'UE5', '5.5', '5.9', '5.0', 'UE4'])).toEqual([
      '5.9',
      '5.5',
      '5.0',
      'UE5',
      '4.27',
      'UE4',
    ]);
  });

  it('rewards multi-repo contributors in computeDevMeterScore', () => {
    const now = Date.UTC(2026, 11, 22);
    const singleRepo = computeDevMeterScore(
      {
        maintainedStars: 100,
        contributedStars: 0,
        maintainedCount: 1,
        contributedCount: 0,
        latestPushedAt: now,
      },
      now,
    );
    const multiRepoContrib = computeDevMeterScore(
      {
        maintainedStars: 100,
        contributedStars: 150,
        maintainedCount: 1,
        contributedCount: 2,
        latestPushedAt: now,
      },
      now,
    );
    expect(multiRepoContrib).toBeGreaterThan(singleRepo + 2.5);
  });

  it('classifies activeTimeframe into 3mo, 6mo, 1yr, or null from defaultBranchCommittedAt || lastPushedAt', () => {
    const now = Date.UTC(2026, 11, 30);
    const daysAgo = (d: number) => new Date(now - d * 86_400_000).toISOString();

    expect(activeTimeframe({ defaultBranchCommittedAt: daysAgo(10), lastPushedAt: daysAgo(200) }, now)).toBe('3mo');
    expect(activeTimeframe({ defaultBranchCommittedAt: null, lastPushedAt: daysAgo(90) }, now)).toBe('3mo');
    expect(activeTimeframe({ lastPushedAt: daysAgo(91) }, now)).toBe('6mo');
    expect(activeTimeframe({ lastPushedAt: daysAgo(180) }, now)).toBe('6mo');
    expect(activeTimeframe({ lastPushedAt: daysAgo(181) }, now)).toBe('1yr');
    expect(activeTimeframe({ lastPushedAt: daysAgo(365) }, now)).toBe('1yr');
    expect(activeTimeframe({ lastPushedAt: daysAgo(366) }, now)).toBeNull();
    expect(activeTimeframe({ defaultBranchCommittedAt: null, lastPushedAt: null }, now)).toBeNull();

    expect(matchesActiveTimeframe(now - 30 * 86_400_000, '3mo', now)).toBe(true);
    expect(matchesActiveTimeframe(now - 100 * 86_400_000, '3mo', now)).toBe(false);
    expect(matchesActiveTimeframe(now - 100 * 86_400_000, '6mo', now)).toBe(true);
    expect(matchesActiveTimeframe(now - 250 * 86_400_000, '1yr', now)).toBe(true);
    expect(matchesActiveTimeframe(0, '1yr', now)).toBe(false);
    expect(matchesActiveTimeframe(0, '', now)).toBe(true);
  });
});
