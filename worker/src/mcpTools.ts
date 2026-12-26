import { siteAddress } from '../../site-address.mjs';
import { cachedForGeneration } from './cache.js';
import { catalogBody, type Projection } from './catalog.js';
import { canonicalCatalogSearch, DEFAULT_LIMIT, MAX_LIMIT, MODULE_TYPES, parseCatalogQuery, SORT_KEYS } from './catalogQuery.js';
import { MAX_ID_LENGTH, resourceBody } from './resources.js';

const { appUrl } = siteAddress();

const MAX_DESCRIPTION = 280;
// Search pages stop at 100 compact records and a full record is a few KB, so this is
// only ever reached by a malformed catalog row.
const MAX_TOOL_TEXT = 256 * 1024;

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

const stringList = (description: string, items: Record<string, unknown> = {}) => ({
  type: 'array',
  description,
  items: { type: 'string', minLength: 1, maxLength: 100, ...items },
  maxItems: 50,
});

const SEARCH_PROPERTIES = {
  q: {
    type: 'string',
    maxLength: 200,
    description:
      'Case-insensitive substring matched against name, description, owner, author, contributors, topics, category and category group.',
  },
  categoryGroup: stringList('Category group slugs (from list_filter_values); matches any.'),
  category: stringList('Category slugs (from list_filter_values); matches any.'),
  ue: stringList('Unreal Engine version labels such as "UE5" or "5.4" (from list_filter_values); matches any.'),
  license: stringList('SPDX license identifiers such as "MIT" (from list_filter_values); matches any.'),
  moduleType: stringList('Module types: runtime, editor, both or unknown; matches any.', { enum: [...MODULE_TYPES] }),
  showArchived: { type: 'boolean', default: false, description: 'Include archived repositories. Hidden by default.' },
  sort: { type: 'string', enum: [...SORT_KEYS], default: 'popular', description: 'Sort order, as on the catalog page.' },
  dir: { type: 'string', enum: ['asc', 'desc'], description: 'Sort direction; defaults per sort key. Ignored without sort.' },
  limit: { type: 'integer', minimum: 1, maximum: MAX_LIMIT, default: DEFAULT_LIMIT, description: 'Results per page.' },
  offset: { type: 'integer', minimum: 0, maximum: 100_000, default: 0, description: 'Results to skip, for paging.' },
} as const;

export const TOOLS = [
  {
    name: 'search_catalog',
    title: 'Search the Awesome Unreal catalog',
    description:
      'Search open-source Unreal Engine plugins, tools and learning resources. Takes the same filters, sorts and paging ' +
      'as GET /api/catalog and returns {"total","offset","limit","resources"}, each resource compacted to id, name, ' +
      `description (at most ${MAX_DESCRIPTION} characters), url (its catalog page), subjectUrl (its repository or site), ` +
      'categorySlug, categoryGroupSlug, license, moduleType, ueVersions, githubStars, isArchived and lastActivityAt. ' +
      'Use get_resource for a full record and list_filter_values for valid filter values.',
    inputSchema: { type: 'object', properties: SEARCH_PROPERTIES, additionalProperties: false },
    annotations: { title: 'Search the catalog', ...READ_ONLY },
  },
  {
    name: 'get_resource',
    title: 'Get one catalog resource',
    description:
      'Get one resource by its id (from search_catalog), as GET /api/resources/{id} returns it: {"resource","images"}, ' +
      'where resource is the full catalog record (repository metadata, UE versions, .uplugin details, release, ' +
      'contributors, funding links) and images are its screenshots.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', minLength: 1, maxLength: MAX_ID_LENGTH, description: 'The resource id.' } },
      required: ['id'],
      additionalProperties: false,
    },
    annotations: { title: 'Get a resource', ...READ_ONLY },
  },
  {
    name: 'list_filter_values',
    title: 'List catalog filter values',
    description:
      'List the values search_catalog filters accept, as used by the catalog now: category groups and categories ' +
      '(slug, name, count), UE versions, licenses and module types (value, count), and the sort keys. Counts include ' +
      'archived resources.',
    inputSchema: { type: 'object', additionalProperties: false },
    annotations: { title: 'List filter values', ...READ_ONLY },
  },
] as const;

export type ToolName = (typeof TOOLS)[number]['name'];

export interface ToolOutcome {
  isError: boolean;
  text: string;
}

const toolError = (text: string): ToolOutcome => ({ isError: true, text });

// The compact record, built by D1 so the Worker never parses the full records.
const COMPACT_RECORD: Projection = {
  sql: `json_object(
    'id', r.id,
    'name', r.name,
    'description', CASE WHEN length(r.description) > ${MAX_DESCRIPTION}
      THEN substr(r.description, 1, ${MAX_DESCRIPTION - 1}) || '…' ELSE r.description END,
    'url', ?2 || 'resources/' || r.id,
    'subjectUrl', r.subject_url,
    'categorySlug', r.category_slug,
    'categoryGroupSlug', r.category_group_slug,
    'license', r.license,
    'moduleType', r.module_type,
    'ueVersions', json(r.ue_versions_json),
    'githubStars', r.github_stars,
    'isArchived', json(CASE WHEN r.is_archived THEN 'true' ELSE 'false' END),
    'lastActivityAt', coalesce(nullif(r.default_branch_committed_at, ''), r.last_pushed_at)
  )`,
  params: [appUrl],
};

const VISIBLE = "curation_status IS NOT 'rejected'";

interface CategoryRow {
  groupSlug: string | null;
  groupName: string | null;
  slug: string;
  name: string;
  count: number;
}

interface ValueRow {
  value: string;
  count: number;
}

async function filterValuesBody(db: D1Database): Promise<string> {
  const [categories, ue, licenses, moduleTypes] = await db.batch<Record<string, unknown>>([
    db.prepare(
      `SELECT category_group_slug AS groupSlug, category_group AS groupName, category_slug AS slug, category AS name, count(*) AS count
      FROM resources WHERE ${VISIBLE} GROUP BY category_slug, category_group_slug ORDER BY min(catalog_order)`,
    ),
    db.prepare(
      `SELECT v.value AS value, count(DISTINCT r.rowid) AS count FROM resources r, json_each(r.ue_versions_json) v
      WHERE r.${VISIBLE} GROUP BY v.value ORDER BY v.value`,
    ),
    db.prepare(
      `SELECT license AS value, count(*) AS count FROM resources WHERE ${VISIBLE} AND license IS NOT NULL
      GROUP BY license ORDER BY count DESC, license`,
    ),
    db.prepare(`SELECT module_type AS value, count(*) AS count FROM resources WHERE ${VISIBLE} GROUP BY module_type ORDER BY count DESC, module_type`),
  ]);

  const categoryRows = categories.results as unknown as CategoryRow[];
  const groups = new Map<string, { slug: string; name: string; count: number }>();
  for (const row of categoryRows) {
    if (row.groupSlug === null) continue;
    const group = groups.get(row.groupSlug) ?? { slug: row.groupSlug, name: row.groupName ?? row.groupSlug, count: 0 };
    group.count += row.count;
    groups.set(row.groupSlug, group);
  }
  return JSON.stringify({
    categoryGroups: [...groups.values()],
    categories: categoryRows.map(({ slug, name, groupSlug, count }) => ({ slug, name, groupSlug, count })),
    ueVersions: ue.results as unknown as ValueRow[],
    licenses: licenses.results as unknown as ValueRow[],
    moduleTypes: moduleTypes.results as unknown as ValueRow[],
    sorts: SORT_KEYS,
  });
}

type Arguments = Record<string, unknown>;

function unknownArgument(args: Arguments, allowed: readonly string[]): string | null {
  const extra = Object.keys(args).find((key) => !allowed.includes(key));
  return extra === undefined ? null : `unknown argument: ${extra}; accepted: ${allowed.join(', ') || 'none'}`;
}

// The tool's arguments as /api/catalog's query string, so parseCatalogQuery gives the
// API's own validation, defaults and messages.
function searchParams(args: Arguments): URLSearchParams | string {
  const unknown = unknownArgument(args, Object.keys(SEARCH_PROPERTIES));
  if (unknown) return unknown;
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(args)) {
    if (value === undefined || value === null) continue;
    const schema = SEARCH_PROPERTIES[name as keyof typeof SEARCH_PROPERTIES];
    if (schema.type === 'array') {
      if (!Array.isArray(value) || !value.every((v) => typeof v === 'string')) return `${name} must be an array of strings`;
      for (const v of value) params.append(name, v);
    } else if (schema.type === 'boolean') {
      if (typeof value !== 'boolean') return `${name} must be a boolean`;
      params.set(name, value ? '1' : '0');
    } else if (schema.type === 'integer') {
      if (typeof value !== 'number') return `${name} must be an integer`;
      params.set(name, String(value));
    } else {
      if (typeof value !== 'string') return `${name} must be a string`;
      params.set(name, value);
    }
  }
  return params;
}

interface ToolContext {
  db: D1Database;
  ctx: ExecutionContext;
  cache: Cache;
  origin: string;
}

async function cachedText(context: ToolContext, tool: ToolName, search: string, body: () => Promise<string | null>): Promise<string | null> {
  const response = await cachedForGeneration(context.db, context.ctx, context.cache, new URL(`/mcp/${tool}`, context.origin), search, async () => {
    const text = await body();
    return new Response(text, { status: text === null ? 404 : 200 });
  });
  return response.status === 200 ? response.text() : null;
}

async function run(name: ToolName, args: Arguments, context: ToolContext): Promise<ToolOutcome> {
  switch (name) {
    case 'search_catalog': {
      const params = searchParams(args);
      if (typeof params === 'string') return toolError(params);
      const parsed = parseCatalogQuery(params);
      if (!parsed.ok) return toolError(parsed.message);
      const search = canonicalCatalogSearch(parsed.query);
      const text = await cachedText(context, name, search, () => catalogBody(context.db, parsed.query, COMPACT_RECORD));
      return { isError: false, text: text ?? '' };
    }
    case 'get_resource': {
      const unknown = unknownArgument(args, ['id']);
      if (unknown) return toolError(unknown);
      const { id } = args;
      if (typeof id !== 'string' || id.length === 0 || id.length > MAX_ID_LENGTH) {
        return toolError(`id must be a string of 1 to ${MAX_ID_LENGTH} characters`);
      }
      const text = await cachedText(context, name, new URLSearchParams({ id }).toString(), () => resourceBody(context.db, id));
      return text === null ? toolError(`No resource has the id "${id}". Find ids with search_catalog.`) : { isError: false, text };
    }
    case 'list_filter_values': {
      const unknown = unknownArgument(args, []);
      if (unknown) return toolError(unknown);
      const text = await cachedText(context, name, '', () => filterValuesBody(context.db));
      return { isError: false, text: text ?? '' };
    }
  }
}

export function isToolName(name: unknown): name is ToolName {
  return TOOLS.some((tool) => tool.name === name);
}

export async function callTool(name: ToolName, args: Arguments, context: ToolContext): Promise<ToolOutcome> {
  const outcome = await run(name, args, context);
  if (outcome.text.length > MAX_TOOL_TEXT) {
    return toolError(`The result is over ${MAX_TOOL_TEXT} characters; narrow the query or lower limit.`);
  }
  return outcome;
}
