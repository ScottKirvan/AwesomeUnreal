import { matchesCatalogQuery } from './catalogSearch.js';
import {
  DEFAULT_SORT,
  defaultDirForKey,
  matchesActiveTimeframe,
  sortItems,
  ueVersionScore,
  type ActiveTimeframe,
  type SortableItem,
  type SortDir,
  type SortKey,
} from './sort.js';

/** A card's `data-*` attributes, as `HTMLElement.dataset` gives them. */
type CardData = Readonly<Record<string, string | undefined>>;

export type RailView = 'home' | 'plugins' | 'resources' | 'catalog';

export const RESOURCE_GROUPS: readonly string[] = [
  'tools-and-integrations',
  'templates-and-sample-projects',
  'assets-and-media',
  'documentation-and-learning',
];

export const FILTER_INPUT = {
  group: 'catalog-filter-group',
  category: 'catalog-filter-cat',
  ue: 'catalog-filter-ue',
  module: 'catalog-filter-module',
  license: 'catalog-filter-license',
  active: 'catalog-filter-active',
  archived: 'catalog-filter-archived',
} as const;

export interface CatalogFilters {
  groups: ReadonlySet<string>;
  categories: ReadonlySet<string>;
  ues: ReadonlySet<string>;
  modules: ReadonlySet<string>;
  licenses: ReadonlySet<string>;
  activeWithin: ActiveTimeframe | '';
  showArchived: boolean;
}

export interface CatalogSort {
  key: SortKey;
  dir: SortDir;
}

export const DEFAULT_CATALOG_SORT: CatalogSort = { key: DEFAULT_SORT, dir: defaultDirForKey(DEFAULT_SORT) };

const SORT_KEYS: ReadonlySet<string> = new Set<SortKey>([
  'popular',
  'readme',
  'stars',
  'updated',
  'name',
  'author',
  'sponsorable',
  'forks',
  'created',
  'ue',
]);

function isSortKey(value: string | null): value is SortKey {
  return value !== null && SORT_KEYS.has(value);
}

export function parseActiveWithin(value: string | null | undefined): ActiveTimeframe | '' {
  return value === '3mo' || value === '6mo' || value === '1yr' ? value : '';
}

/** The sort for a field chosen in the sort control: its default direction, or the default sort for an unknown field. */
export function sortForChoice(value: string): CatalogSort {
  const key = isSortKey(value) ? value : DEFAULT_SORT;
  return { key, dir: defaultDirForKey(key) };
}

export function reversedSort(sort: CatalogSort): CatalogSort {
  return { key: sort.key, dir: sort.dir === 'asc' ? 'desc' : 'asc' };
}

export function sortDirControl(dir: SortDir): { text: string; label: string } {
  return dir === 'asc' ? { text: '↑', label: 'Sort ascending' } : { text: '↓', label: 'Sort descending' };
}

export function catalogSortableItem(data: CardData): SortableItem {
  return {
    order: Number(data.order || '0'),
    stars: Number(data.stars || '0'),
    starsLastYear: data.starsYear ? Number(data.starsYear) : undefined,
    forks: Number(data.forks || '0'),
    pushedAt: Number(data.pushed || '0'),
    createdAt: Number(data.created || '0'),
    ueScore: ueVersionScore((data.ueList ?? '').split(',').filter(Boolean)),
    name: data.name ?? '',
    author: data.author ?? '',
    sponsorable: Number(data.sponsorable || '0'),
    isArchived: data.archived === '1',
    popularityMultiplier: data.popularityMultiplier ? Number(data.popularityMultiplier) : undefined,
  };
}

/** Sorted copy; ties keep catalog order. */
export function sortCatalogItems<T extends SortableItem>(items: readonly T[], sort: CatalogSort): T[] {
  return sortItems([...items], sort.key, sort.dir);
}

/** Whether a catalog card shows for the normalized search `q` and the filters; `pushedAt` is its last push in ms, 0 if never. */
export function catalogCardMatches(
  card: CardData,
  pushedAt: number,
  filters: CatalogFilters,
  q: string,
  nowMs = Date.now(),
): boolean {
  const matchesQ = matchesCatalogQuery(
    {
      name: card.name ?? '',
      desc: card.desc ?? '',
      owner: card.owner ?? '',
      author: card.author ?? '',
      contributors: card.contributors ?? '',
      topics: card.topics ?? '',
      categoryName: card.categoryName ?? '',
      categoryGroupName: card.categoryGroupName ?? '',
    },
    q,
  );
  const { groups, categories, ues, modules, licenses } = filters;
  return (
    matchesQ &&
    (groups.size === 0 || groups.has(card.categoryGroup ?? '')) &&
    (categories.size === 0 || categories.has(card.category ?? '')) &&
    (ues.size === 0 || (card.ue ?? '').split(',').some((v) => ues.has(v))) &&
    (modules.size === 0 || modules.has(card.module ?? '')) &&
    (licenses.size === 0 || licenses.has(card.license ?? '')) &&
    matchesActiveTimeframe(pushedAt, filters.activeWithin, nowMs) &&
    (filters.showArchived || card.archived !== '1')
  );
}

function searchFinds(fields: Array<string | undefined>, q: string): boolean {
  return Boolean(q) && fields.some((field) => (field ?? '').includes(q));
}

export function maintainerMatches(card: CardData, q: string): boolean {
  return searchFinds([card.owner, card.name, card.bio, card.company, card.location], q);
}

export function newsMatches(card: CardData, q: string): boolean {
  return searchFinds([card.title, card.summary, card.source, card.author, card.section], q);
}

export interface CatalogResultCounts {
  resources: number;
  maintainers: number;
  news: number;
}

const foundBesideResources = (counts: CatalogResultCounts) => counts.maintainers > 0 || counts.news > 0;

export function catalogCountText(q: string, counts: CatalogResultCounts): string {
  if (q && foundBesideResources(counts)) {
    const total = counts.resources + counts.maintainers + counts.news;
    return `${total} result${total === 1 ? '' : 's'}`;
  }
  return `${counts.resources} resource${counts.resources === 1 ? '' : 's'}`;
}

/** The heading over the resources when a search also found maintainers or news; null hides it. */
export function resourcesHeadingText(q: string, counts: CatalogResultCounts): string | null {
  return q && counts.resources > 0 && foundBesideResources(counts) ? `Plugins & Resources (${counts.resources})` : null;
}

export function showsEmptyMessage(counts: CatalogResultCounts): boolean {
  return counts.resources === 0 && counts.maintainers === 0 && counts.news === 0;
}

export function activeFilterCount(filters: CatalogFilters): number {
  return (
    filters.groups.size +
    filters.categories.size +
    filters.ues.size +
    filters.modules.size +
    filters.licenses.size +
    (filters.activeWithin ? 1 : 0) +
    (filters.showArchived ? 1 : 0)
  );
}

export interface FilterChip {
  label: string;
  value: string;
  /** The filter input the chip clears. */
  name: string;
}

export function activeFilterChips(filters: CatalogFilters): FilterChip[] {
  const chipsFor = (values: ReadonlySet<string>, label: string, name: string) =>
    Array.from(values).map((value) => ({ label, value, name }));
  const chips: FilterChip[] = [
    ...chipsFor(filters.groups, 'Type', FILTER_INPUT.group),
    ...chipsFor(filters.categories, 'Category', FILTER_INPUT.category),
    ...chipsFor(filters.ues, 'UE', FILTER_INPUT.ue),
    ...chipsFor(filters.modules, 'Scope', FILTER_INPUT.module),
    ...chipsFor(filters.licenses, 'License', FILTER_INPUT.license),
  ];
  if (filters.activeWithin) {
    chips.push({ label: 'Active within', value: filters.activeWithin, name: FILTER_INPUT.active });
  }
  if (filters.showArchived) {
    chips.push({ label: 'Status', value: 'Archived', name: FILTER_INPUT.archived });
  }
  return chips;
}

const BADGE_FILTER_INPUTS: ReadonlyMap<string, string> = new Map([
  ['categoryGroup', FILTER_INPUT.group],
  ['category', FILTER_INPUT.category],
  ['ue', FILTER_INPUT.ue],
  ['moduleType', FILTER_INPUT.module],
  ['license', FILTER_INPUT.license],
]);

/** The filter input a card badge's `data-filter-key` checks; `activeWithin` is chosen separately. */
export function badgeFilterInputName(key: string): string | undefined {
  return BADGE_FILTER_INPUTS.get(key);
}

const CATALOG_PARAM_KEYS = ['q', 'categoryGroup', 'category', 'ue', 'moduleType', 'license', 'activeWithin', 'showArchived', 'sort', 'dir'];

export function hasCatalogParams(params: URLSearchParams): boolean {
  return CATALOG_PARAM_KEYS.some((key) => params.has(key));
}

/** The address query for the search as typed, the filters and the sort; the default sort is left out. */
export function catalogSearchParams(search: string, filters: CatalogFilters, sort: CatalogSort): URLSearchParams {
  const params = new URLSearchParams();
  const setList = (key: string, values: ReadonlySet<string>) => {
    if (values.size > 0) params.set(key, Array.from(values).join(','));
  };
  if (search.trim()) params.set('q', search.trim());
  setList('categoryGroup', filters.groups);
  setList('category', filters.categories);
  setList('ue', filters.ues);
  setList('moduleType', filters.modules);
  setList('license', filters.licenses);
  if (filters.activeWithin) params.set('activeWithin', filters.activeWithin);
  if (filters.showArchived) params.set('showArchived', '1');
  if (sort.key !== DEFAULT_CATALOG_SORT.key || sort.dir !== DEFAULT_CATALOG_SORT.dir) {
    params.set('sort', sort.key);
    params.set('dir', sort.dir);
  }
  return params;
}

export function catalogAddress(pathname: string, params: URLSearchParams): string {
  const qs = params.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

export interface CatalogAddressState {
  /** The search exactly as the address gives it. */
  search: string;
  groups: string[];
  categories: string[];
  ues: string[];
  modules: string[];
  licenses: string[];
  activeWithin: ActiveTimeframe | '';
  showArchived: boolean;
  /** Null when the address has no known sort, which leaves the sort as it is. */
  sort: CatalogSort | null;
}

export function parseCatalogAddress(params: URLSearchParams): CatalogAddressState {
  const list = (key: string) =>
    (params.get(key) ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  const sortKey = params.get('sort');
  const dir = params.get('dir');
  return {
    search: params.get('q') ?? '',
    groups: list('categoryGroup'),
    categories: list('category'),
    ues: list('ue'),
    modules: list('moduleType'),
    licenses: list('license'),
    activeWithin: parseActiveWithin(params.get('activeWithin')),
    showArchived: params.get('showArchived') === '1',
    sort: isSortKey(sortKey)
      ? { key: sortKey, dir: dir === 'asc' || dir === 'desc' ? dir : defaultDirForKey(sortKey) }
      : null,
  };
}

/** The rail view an address's category groups open. */
export function railViewForGroups(groups: readonly string[]): Exclude<RailView, 'home'> {
  if (groups.length === 1 && groups[0] === 'plugins') return 'plugins';
  if (groups.length === RESOURCE_GROUPS.length && RESOURCE_GROUPS.every((g) => groups.includes(g))) return 'resources';
  return 'catalog';
}

export function catalogViewTitle(view: Exclude<RailView, 'home'>, hasSearch: boolean): string {
  if (view === 'plugins') return 'Plugins';
  if (view === 'resources') return 'Resources';
  return hasSearch ? 'Search Results' : 'Catalog';
}
