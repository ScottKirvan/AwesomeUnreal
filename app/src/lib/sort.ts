export type SortKey =
  | 'readme'
  | 'stars'
  | 'updated'
  | 'name'
  | 'author'
  | 'sponsorable'
  | 'forks'
  | 'created';

export type SortDir = 'asc' | 'desc';

export interface SortableItem {
  order: number;
  stars: number;
  forks: number;
  pushedAt: number;
  createdAt: number;
  name: string;
  author: string;
  sponsorable: number;
}

export function defaultDirForKey(key: SortKey): SortDir {
  if (key === 'readme' || key === 'name' || key === 'author') return 'asc';
  return 'desc';
}

export function compareByKey(a: SortableItem, b: SortableItem, key: SortKey, dir: SortDir): number {
  const mult = dir === 'asc' ? 1 : -1;
  switch (key) {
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
