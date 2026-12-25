import { normalizeCatalogQuery } from '../../app/src/lib/catalogSearch.js';
import { defaultDirForKey, type SortDir, type SortKey } from '../../app/src/lib/sort.js';

export const SORT_KEYS: readonly SortKey[] = [
  'popular', 'readme', 'stars', 'updated', 'name', 'author', 'sponsorable', 'forks', 'created', 'ue',
];
export const MODULE_TYPES = ['runtime', 'editor', 'both', 'unknown'] as const;
export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 100;
const MAX_OFFSET = 100_000;
const MAX_Q_LENGTH = 200;
const MAX_VALUES = 50;
const MAX_VALUE_LENGTH = 100;

const MULTI_PARAMS = ['categoryGroup', 'category', 'ue', 'license', 'moduleType'] as const;
type MultiParam = (typeof MULTI_PARAMS)[number];

export type CatalogQuery = Record<MultiParam, string[]> & {
  q: string;
  showArchived: boolean;
  sort: SortKey;
  dir: SortDir;
  limit: number;
  offset: number;
};

export type ParseResult =
  | { ok: true; query: CatalogQuery }
  | { ok: false; parameter: string; message: string };

class InvalidParameter extends Error {
  constructor(readonly parameter: string, message: string) {
    super(message);
  }
}

function single(params: URLSearchParams, name: string): string | null {
  const values = params.getAll(name);
  if (values.length > 1) throw new InvalidParameter(name, `${name} may be given only once`);
  return values[0] ?? null;
}

// The app's own URL reading: repeated parameters and comma lists both work.
function multi(params: URLSearchParams, name: MultiParam): string[] {
  const values = [
    ...new Set(params.getAll(name).flatMap((v) => v.split(',')).map((v) => v.trim()).filter(Boolean)),
  ];
  if (values.length > MAX_VALUES) throw new InvalidParameter(name, `${name} takes at most ${MAX_VALUES} values`);
  const tooLong = values.find((v) => v.length > MAX_VALUE_LENGTH);
  if (tooLong) throw new InvalidParameter(name, `each ${name} value is at most ${MAX_VALUE_LENGTH} characters`);
  return values;
}

function wholeNumber(params: URLSearchParams, name: string, min: number, max: number, fallback: number): number {
  const raw = single(params, name);
  if (raw === null) return fallback;
  if (!/^\d+$/.test(raw) || Number(raw) < min || Number(raw) > max) {
    throw new InvalidParameter(name, `${name} must be a whole number from ${min} to ${max}`);
  }
  return Number(raw);
}

function oneOf<T extends string>(name: string, value: string, allowed: readonly T[]): T {
  if (!(allowed as readonly string[]).includes(value)) {
    throw new InvalidParameter(name, `${name} must be one of: ${allowed.join(', ')}`);
  }
  return value as T;
}

export function parseCatalogQuery(params: URLSearchParams): ParseResult {
  try {
    const q = normalizeCatalogQuery(single(params, 'q') ?? '');
    if (q.length > MAX_Q_LENGTH) throw new InvalidParameter('q', `q is at most ${MAX_Q_LENGTH} characters`);

    const lists = Object.fromEntries(MULTI_PARAMS.map((name) => [name, multi(params, name)])) as Record<MultiParam, string[]>;
    for (const value of lists.moduleType) oneOf('moduleType', value, MODULE_TYPES);

    const showArchivedRaw = single(params, 'showArchived');
    const showArchived = showArchivedRaw === null ? false : oneOf('showArchived', showArchivedRaw, ['0', '1']) === '1';

    const sortRaw = single(params, 'sort');
    const sort = sortRaw === null ? 'popular' : oneOf('sort', sortRaw, SORT_KEYS);
    const dirRaw = single(params, 'dir');
    const dirGiven = dirRaw === null ? null : oneOf<SortDir>('dir', dirRaw, ['asc', 'desc']);
    // As in the app, dir applies only alongside sort; without it the order is popular, descending.
    const dir = dirGiven !== null && sortRaw !== null ? dirGiven : defaultDirForKey(sort);

    return {
      ok: true,
      query: {
        q,
        ...lists,
        showArchived,
        sort,
        dir,
        limit: wholeNumber(params, 'limit', 1, MAX_LIMIT, DEFAULT_LIMIT),
        offset: wholeNumber(params, 'offset', 0, MAX_OFFSET, 0),
      },
    };
  } catch (error) {
    if (error instanceof InvalidParameter) return { ok: false, parameter: error.parameter, message: error.message };
    throw error;
  }
}

// One spelling per query, so equivalent requests share a cache entry.
export function canonicalCatalogSearch(query: CatalogQuery): string {
  const params = new URLSearchParams();
  if (query.q) params.set('q', query.q);
  for (const name of MULTI_PARAMS) {
    if (query[name].length > 0) params.set(name, [...query[name]].sort().join(','));
  }
  if (query.showArchived) params.set('showArchived', '1');
  params.set('sort', query.sort);
  params.set('dir', query.dir);
  params.set('limit', String(query.limit));
  params.set('offset', String(query.offset));
  return params.toString();
}
