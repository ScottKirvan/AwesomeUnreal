import { describe, expect, it } from 'vitest';
import { defaultDirForKey, sortItems, ueVersionScore, type SortableItem } from '../src/lib/sort.js';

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

  it('scores UE versions numerically', () => {
    expect(ueVersionScore(['UE5', '5.7'])).toBe(507);
    expect(ueVersionScore(['UE5'])).toBe(500);
    expect(ueVersionScore(['UE4', '4.27'])).toBe(427);
    expect(ueVersionScore([])).toBe(-1);
  });

  it('provides sensible default directions', () => {
    expect(defaultDirForKey('readme')).toBe('asc');
    expect(defaultDirForKey('name')).toBe('asc');
    expect(defaultDirForKey('stars')).toBe('desc');
    expect(defaultDirForKey('sponsorable')).toBe('desc');
  });
});
