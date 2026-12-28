import { popularScore, sortItems, ueVersionScore, type SortableItem, type SortDir } from '../../app/src/lib/sort.js';
import type { CatalogQuery } from './catalogQuery.js';

// FTS5 trigram queries need at least 3 characters (sqlite.org/fts5.html §4.3.4).
const MIN_TRIGRAM_QUERY = 3;
export const FTS_COLUMNS = [
  'search_name', 'search_desc', 'search_owner', 'search_author', 'search_contributors', 'search_topics',
  'search_category', 'search_category_group',
];

type SortRow = [
  id: string,
  stars: number,
  starsLastYear: number | null,
  forks: number,
  committedAt: string | null,
  pushedAt: string | null,
  createdAt: string | null,
  ueVersionsJson: string,
  name: string,
  author: string | null,
  sponsorable: number,
  archived: number,
];

interface Filter {
  sql: string;
  params: unknown[];
}

function inList(column: string, values: string[]): Filter {
  return { sql: `${column} IN (SELECT value FROM json_each(?1))`, params: [JSON.stringify(values)] };
}

// GLOB is case-sensitive, like the index; [x] makes a wildcard character literal.
function globPattern(q: string): string {
  return `*${q.replace(/[*?[]/g, (c) => `[${c}]`)}*`;
}

// The app matches its lowercased query as part of any one of its lowercased search fields.
// resources_fts holds those fields, so an exact, case-sensitive substring match on one
// column is the app's match. A phrase keeps FTS5 syntax in q literal.
function searchFilter(q: string): Filter {
  const indexed: Filter =
    [...q].length >= MIN_TRIGRAM_QUERY
      ? { sql: 'resources_fts MATCH ?1', params: [`"${q.replace(/"/g, '""')}"`] }
      : { sql: FTS_COLUMNS.map((c) => `${c} GLOB ?1`).join(' OR '), params: [globPattern(q)] };
  return { sql: `r.rowid IN (SELECT rowid FROM resources_fts WHERE ${indexed.sql})`, params: indexed.params };
}

export function catalogFilters(query: CatalogQuery): Filter[] {
  const filters: Filter[] = [{ sql: "r.curation_status IS NOT 'rejected'", params: [] }];
  if (!query.showArchived) filters.push({ sql: 'r.is_archived = 0', params: [] });
  if (query.categoryGroup.length > 0) filters.push(inList('r.category_group_slug', query.categoryGroup));
  if (query.category.length > 0) filters.push(inList('r.category_slug', query.category));
  if (query.license.length > 0) filters.push(inList('r.license', query.license));
  if (query.moduleType.length > 0) filters.push(inList('r.module_type', query.moduleType));
  if (query.ue.length > 0) {
    filters.push({
      sql: 'EXISTS (SELECT 1 FROM json_each(r.ue_versions_json) v WHERE v.value IN (SELECT value FROM json_each(?1)))',
      params: [JSON.stringify(query.ue)],
    });
  }
  if (query.q) filters.push(searchFilter(query.q));
  return filters;
}

function timestamp(value: string | null): number {
  return value ? Date.parse(value) || 0 : 0;
}

// The same fields the app's catalog cards carry into sortItems. order is the row's rank in
// catalog order, which is the app's card index among the cards it renders.
export function sortableItem(row: SortRow, order: number): SortableItem & { id: string } {
  const [id, stars, starsLastYear, forks, committedAt, pushedAt, createdAt, ueVersionsJson, name, author, sponsorable, archived] = row;
  return {
    id,
    order,
    stars,
    starsLastYear: starsLastYear ?? undefined,
    forks,
    pushedAt: timestamp(committedAt || pushedAt),
    createdAt: timestamp(createdAt),
    ueScore: ueVersionScore(JSON.parse(ueVersionsJson) as string[]),
    name: name.toLowerCase(),
    author: (author ?? '').toLowerCase(),
    sponsorable,
    isArchived: archived === 1,
  };
}

// Each filter numbers its parameters from ?1, so they are shifted past the parameters of
// the filters before it.
export function whereClause(filters: Filter[]): { sql: string; params: unknown[] } {
  const params: unknown[] = [];
  const parts = filters.map((filter) => {
    const offset = params.length;
    params.push(...filter.params);
    return filter.sql.replace(/\?(\d+)/g, (_, n: string) => `?${offset + Number(n)}`);
  });
  return { sql: parts.join(' AND '), params };
}

// sortItems(items, 'popular', dir) recomputes popularScore on every comparison, which costs
// about a millisecond of the 10 ms CPU budget at today's catalog size. This is the same
// order (score, then catalog order) with each score computed once.
export function sortByPopularity<T extends SortableItem>(items: T[], dir: SortDir): T[] {
  const mult = dir === 'asc' ? 1 : -1;
  const now = Date.now();
  return items
    .map((item) => ({ item, score: popularScore(item, now) }))
    .sort((a, b) => (a.score - b.score) * mult || a.item.order - b.item.order)
    .map(({ item }) => item);
}

export interface CatalogPage {
  total: number;
  /** Each record's projection as JSON text, in page order. */
  records: string[];
}

/** A JSON text expression over resources r. Its parameters are numbered from ?2. */
export interface Projection {
  sql: string;
  params: unknown[];
}

export const FULL_RECORD: Projection = { sql: 'r.record_json', params: [] };

// The page of a query: every visible match sorted as the app sorts, then sliced.
export async function catalogPage(db: D1Database, query: CatalogQuery, projection = FULL_RECORD): Promise<CatalogPage> {
  const where = whereClause(catalogFilters(query));
  const rows = await db
    .prepare(
      `SELECT r.id, r.github_stars, r.stars_last_year, r.github_forks, r.default_branch_committed_at,
        r.last_pushed_at, r.repo_created_at, r.ue_versions_json, r.name, r.author, r.is_sponsorable, r.is_archived
      FROM resources r WHERE ${where.sql} ORDER BY r.catalog_order, r.rowid`,
    )
    .bind(...where.params)
    .raw<SortRow>();

  const items = rows.map((row, i) => sortableItem(row, i));
  const sorted = query.sort === 'popular' ? sortByPopularity(items, query.dir) : sortItems(items, query.sort, query.dir);
  const page = sorted.slice(query.offset, query.offset + query.limit).map((item) => item.id);

  const records =
    page.length === 0
      ? []
      : (
          await db
            .prepare(
              `SELECT ${projection.sql} FROM json_each(?1) p JOIN resources r ON r.id = p.value ORDER BY p.key`,
            )
            .bind(JSON.stringify(page), ...projection.params)
            .raw<[string]>()
        ).map(([record]) => record);

  return { total: sorted.length, records };
}

// Returns the response body. Records are copied from D1 as text, never parsed, so by
// default the output holds exactly the catalog's objects.
export async function catalogBody(db: D1Database, query: CatalogQuery, projection = FULL_RECORD): Promise<string> {
  const { total, records } = await catalogPage(db, query, projection);
  return `{"total":${total},"offset":${query.offset},"limit":${query.limit},"resources":[${records.join(',')}]}`;
}
