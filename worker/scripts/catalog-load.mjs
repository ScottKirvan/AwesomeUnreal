import { Buffer } from 'node:buffer';
import { catalogSearchFields } from '../../app/src/lib/catalogSearch.js';
import { computeDevRanks, computePluginPopularityRanks } from '../../app/src/lib/devRank.js';
import { LISTED_STATUSES } from '../../app/src/lib/submittedListings.js';

// D1's "Maximum SQL statement length" (https://developers.cloudflare.com/d1/platform/limits/).
export const MAX_STATEMENT_BYTES = 100_000;

/** @typedef {{ id: string, subjectUrl: string, [field: string]: unknown }} CatalogRecord */
/**
 * @typedef {{
 *   records: { id: string, recordJson: string, searchJson: string, catalogOrder: number }[],
 *   pendingKeys: string[],
 *   protectedIds?: string[],
 *   latestDevRanks?: Record<string, number>,
 *   latestPluginRanks?: Record<string, number>,
 * }} DatabaseState
 */
/**
 * @typedef {{
 *   inserts: string[],
 *   updates: string[],
 *   reorders: string[],
 *   deletes: string[],
 *   statements: string[],
 * }} LoadPlan
 */
/**
 * Where a load goes. `execute` must apply all of its statements as one transaction, and
 * `deleteObjects` must treat a key that is already gone as deleted.
 * @typedef {{
 *   readState: () => Promise<DatabaseState>,
 *   readPendingKeys: () => Promise<string[]>,
 *   deleteObjects: (keys: string[]) => Promise<void>,
 *   execute: (statements: string[]) => Promise<{ rowsWritten: number | null }>,
 * }} CatalogTarget
 */

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The resources of a catalog.json, checked for what the load relies on.
 * @param {unknown} catalog
 * @returns {CatalogRecord[]}
 */
export function catalogRecords(catalog) {
  if (!isObject(catalog) || !Array.isArray(catalog.resources)) {
    throw new Error('The catalog has no "resources" array');
  }
  const ids = new Set();
  const subjectUrls = new Set();
  for (const [i, resource] of catalog.resources.entries()) {
    if (!isObject(resource)) throw new Error(`resources[${i}] is not an object`);
    if (typeof resource.id !== 'string' || resource.id === '') throw new Error(`resources[${i}] has no string id`);
    if (typeof resource.subjectUrl !== 'string') throw new Error(`resources[${i}] has no string subjectUrl`);
    if (ids.has(resource.id)) throw new Error(`The catalog has a duplicate id "${resource.id}"`);
    if (subjectUrls.has(resource.subjectUrl)) {
      throw new Error(`The catalog has a duplicate subjectUrl "${resource.subjectUrl}"`);
    }
    ids.add(resource.id);
    subjectUrls.add(resource.subjectUrl);
  }
  return /** @type {CatalogRecord[]} */ (catalog.resources);
}

/**
 * A SQL text literal. Hex keeps record text from interacting with SQL quoting or with
 * wrangler's statement splitter, which rewrites a file containing "BEGIN TRANSACTION"
 * even inside a quoted string.
 * @param {string} text
 * @returns {string}
 */
export function sqlText(text) {
  return `CAST(X'${Buffer.from(text, 'utf8').toString('hex')}' AS TEXT)`;
}

// resources_fts's columns, in order (0001_stage2.sql).
export const FTS_COLUMNS =
  'search_name, search_desc, search_owner, search_author, search_contributors, search_topics, search_category, search_category_group';

/**
 * resources_fts is an external-content table, so the load keeps it in step itself. A
 * 'delete' must pass the values that were indexed, so it reads them from the row before
 * the row changes. Every statement is conditional on the row's current state, so
 * replaying a plan is a no-op.
 * @param {string} id
 * @param {string} recordJson
 * @param {string} searchJson
 * @param {number} catalogOrder
 * @returns {string[]}
 */
function upsertStatements(id, recordJson, searchJson, catalogOrder) {
  const idSql = sqlText(id);
  const jsonSql = sqlText(recordJson);
  const searchSql = sqlText(searchJson);
  const differs = `(record_json IS NOT ${jsonSql} OR search_json IS NOT ${searchSql})`;
  return [
    `INSERT INTO resources_fts(resources_fts, rowid, ${FTS_COLUMNS}) ` +
      `SELECT 'delete', rowid, ${FTS_COLUMNS} FROM resources WHERE id = ${idSql} AND ${differs}`,
    `INSERT INTO resources (id, record_json, search_json, catalog_order) VALUES (${idSql}, ${jsonSql}, ${searchSql}, ${catalogOrder}) ` +
      'ON CONFLICT(id) DO UPDATE SET record_json = excluded.record_json, search_json = excluded.search_json, ' +
      'catalog_order = excluded.catalog_order ' +
      'WHERE resources.record_json IS NOT excluded.record_json OR resources.search_json IS NOT excluded.search_json',
    // changes() is the upsert's count: 1 when it inserted the row or changed its record or
    // search text, 0 when the row already held both.
    `INSERT INTO resources_fts(rowid, ${FTS_COLUMNS}) ` +
      `SELECT rowid, ${FTS_COLUMNS} FROM resources WHERE id = ${idSql} AND changes() = 1`,
  ];
}

const LISTED_STATUSES_SQL = LISTED_STATUSES.map((status) => `'${status}'`).join(', ');

// The listings of published submissions (app/src/lib/submittedListings.ts). A load never
// deletes one: it stays until an editor unpublishes it, even if a catalog.json lacks it.
export const PROTECTED_IDS_SQL =
  `SELECT DISTINCT resource_id FROM submissions WHERE resource_id IS NOT NULL AND status IN (${LISTED_STATUSES_SQL})`;

/** @param {string} idSql */
const notListedSubmission = (idSql) =>
  `NOT EXISTS (SELECT 1 FROM submissions WHERE resource_id = ${idSql} AND status IN (${LISTED_STATUSES_SQL}))`;

/**
 * The row's image keys are queued in r2_pending_deletes in the same transaction that
 * deletes the row (and, by cascade, its resource_images), so every image the row has at
 * that moment is queued, including one added since the load read the database. Each
 * statement also skips a row that became a published submission's since then.
 * @param {string} id
 * @returns {string[]}
 */
function deleteStatements(id) {
  const idSql = sqlText(id);
  const keep = notListedSubmission(idSql);
  return [
    `INSERT INTO resources_fts(resources_fts, rowid, ${FTS_COLUMNS}) ` +
      `SELECT 'delete', rowid, ${FTS_COLUMNS} FROM resources WHERE id = ${idSql} AND ${keep}`,
    'INSERT INTO r2_pending_deletes (r2_key, queued_at) ' +
      `SELECT r2_key, strftime('%Y-%m-%dT%H:%M:%SZ', 'now') FROM resource_images WHERE resource_id = ${idSql} AND ${keep}`,
    `DELETE FROM resources WHERE id = ${idSql} AND ${keep}`,
  ];
}

/**
 * @param {string} id
 * @param {string[]} statements
 * @returns {string[]}
 */
function withinStatementLimit(id, statements) {
  for (const statement of statements) {
    const bytes = Buffer.byteLength(statement, 'utf8');
    if (bytes > MAX_STATEMENT_BYTES) {
      throw new Error(
        `Resource "${id}" needs a ${bytes}-byte SQL statement; D1 allows ${MAX_STATEMENT_BYTES} bytes. Nothing was loaded.`,
      );
    }
  }
  return statements;
}

/**
 * A row that kept its record but moved in the catalog only has its position rewritten;
 * its search entries don't change.
 * @param {string} id
 * @param {number} catalogOrder
 * @returns {string}
 */
function reorderStatement(id, catalogOrder) {
  return `UPDATE resources SET catalog_order = ${catalogOrder} WHERE id = ${sqlText(id)} AND catalog_order IS NOT ${catalogOrder}`;
}

/**
 * Indexes of a longest strictly increasing subsequence of the defined values.
 * @param {(number | undefined)[]} values
 * @returns {Set<number>}
 */
function longestIncreasing(values) {
  /** @type {number[]} */
  const tails = []; // tails[k]: index ending the best run of length k + 1
  /** @type {number[]} */
  const previous = [];
  values.forEach((value, i) => {
    if (value === undefined) return;
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (/** @type {number} */ (values[tails[mid]]) < value) lo = mid + 1;
      else hi = mid;
    }
    previous[i] = lo > 0 ? tails[lo - 1] : -1;
    tails[lo] = i;
  });
  const kept = new Set();
  for (let i = tails.at(-1) ?? -1; i >= 0; i = previous[i]) kept.add(i);
  return kept;
}

/**
 * catalog_order values that put the records in catalog order while rewriting as few rows
 * as possible. Only the relative order matters (the API ranks by it), so the longest run
 * of rows whose stored values already increase keeps them, and every other row gets a
 * value spaced between its kept neighbours. Removing a record therefore rewrites no
 * other row, and inserting or moving one rewrites only that row. Rows being written
 * anyway (new or changed records) are placed rather than kept. If repeated placing in
 * one gap ever runs out of floating-point room, every row is renumbered.
 * @param {(number | undefined)[]} keepable each record's stored value, or undefined
 * @returns {number[]}
 */
export function catalogOrders(keepable) {
  const kept = longestIncreasing(keepable);
  const orders = keepable.map((value, i) => (kept.has(i) ? /** @type {number} */ (value) : NaN));
  for (let start = 0; start < orders.length; ) {
    if (!Number.isNaN(orders[start])) {
      start += 1;
      continue;
    }
    let end = start;
    while (end < orders.length && Number.isNaN(orders[end])) end += 1;
    const lo = start > 0 ? orders[start - 1] : undefined;
    const hi = end < orders.length ? orders[end] : undefined;
    const count = end - start;
    for (let k = 1; k <= count; k += 1) {
      orders[start + k - 1] =
        lo !== undefined && hi !== undefined ? lo + ((hi - lo) * k) / (count + 1)
          : lo !== undefined ? lo + k
            : hi !== undefined ? hi - (count + 1 - k)
              : k - 1;
    }
    start = end;
  }
  const increasing = orders.every((value, i) => i === 0 || orders[i - 1] < value);
  return increasing ? orders : orders.map((_, i) => i);
}

/**
 * The writes that bring the database to the catalog: only rows whose record_json differs,
 * plus the fewest catalog_order rewrites that keep the rows in catalog order.
 * @param {CatalogRecord[]} records
 * @param {DatabaseState} state
 * @returns {LoadPlan}
 */
export function planCatalogLoad(records, state) {
  const stored = new Map(state.records.map((r) => [r.id, r]));
  const inCatalog = new Set(records.map((r) => r.id));
  const kept = new Set(state.protectedIds ?? []);

  const deletes = [...stored.keys()].filter((id) => !inCatalog.has(id) && !kept.has(id));
  /** @type {string[]} */
  const statements = deletes.flatMap((id) => withinStatementLimit(id, deleteStatements(id)));

  const recordJsons = records.map((record) => JSON.stringify(record));
  // The app's search text, so a change to how the app derives it reaches rows whose
  // records didn't change.
  const searchJsons = records.map((record) =>
    JSON.stringify(catalogSearchFields(/** @type {import('../../app/src/lib/types.js').CatalogResource} */ (/** @type {unknown} */ (record)))),
  );
  const unchanged = records.map((record, i) => {
    const current = stored.get(record.id);
    return current?.recordJson === recordJsons[i] && current.searchJson === searchJsons[i];
  });
  const orders = catalogOrders(records.map((record, i) => (unchanged[i] ? stored.get(record.id)?.catalogOrder : undefined)));

  /** @type {string[]} */
  const inserts = [];
  /** @type {string[]} */
  const updates = [];
  /** @type {string[]} */
  const reorders = [];
  for (const [i, record] of records.entries()) {
    if (unchanged[i]) {
      if (stored.get(record.id)?.catalogOrder === orders[i]) continue;
      reorders.push(record.id);
      statements.push(reorderStatement(record.id, orders[i]));
      continue;
    }
    (stored.has(record.id) ? updates : inserts).push(record.id);
    statements.push(...withinStatementLimit(record.id, upsertStatements(record.id, recordJsons[i], searchJsons[i], orders[i])));
  }
  return { inserts, updates, reorders, deletes, statements };
}

// What planCatalogLoad compares each catalog record against.
export const READ_STATE_SQL = 'SELECT id, record_json, search_json, catalog_order FROM resources';

export const READ_DEVRANK_STATE_SQL =
  'SELECT owner_slug, dev_rank FROM devrank_history WHERE id IN (SELECT MAX(id) FROM devrank_history GROUP BY owner_slug)';

export const READ_PLUGIN_RANK_STATE_SQL =
  'SELECT resource_id, popularity_rank FROM plugin_rank_history WHERE id IN (SELECT MAX(id) FROM plugin_rank_history GROUP BY resource_id)';

/**
 * Emits INSERT statements for `devrank_history` only for owners whose rank changed since
 * their last recorded entry (or who have no prior entry).
 * @param {CatalogRecord[]} records
 * @param {Record<string, number> | undefined} latestDevRanks
 * @param {number} [recordedAtMs] when the rows are recorded
 * @param {number} [rankedAtMs] the moment ranks are computed at; the site's pages use the
 *   same one (rankReferenceTime), so a page and the history it is charted with agree
 * @returns {string[]}
 */
export function planDevRankHistoryStatements(records, latestDevRanks, recordedAtMs = Date.now(), rankedAtMs = recordedAtMs) {
  if (!latestDevRanks) return [];
  const computed = computeDevRanks(
    /** @type {import('../../app/src/lib/types.js').CatalogResource[]} */ (/** @type {unknown} */ (records)),
    rankedAtMs,
  );
  const changed = computed.filter((entry) => latestDevRanks[entry.ownerSlug] !== entry.devRank);
  if (changed.length === 0) return [];

  const statements = [];
  const prefix = 'INSERT INTO devrank_history (owner_slug, dev_rank, score, recorded_at) VALUES ';
  let batch = [];
  let bytes = prefix.length;

  for (const entry of changed) {
    const tuple = `(${sqlText(entry.ownerSlug)}, ${Math.trunc(entry.devRank)}, ${Number(entry.score.toFixed(6))}, ${Math.trunc(recordedAtMs)})`;
    const added = Buffer.byteLength(tuple, 'utf8') + 2;
    if (batch.length > 0 && bytes + added > MAX_STATEMENT_BYTES) {
      statements.push(`${prefix}${batch.join(', ')}`);
      batch = [];
      bytes = prefix.length;
    }
    batch.push(tuple);
    bytes += added;
  }
  if (batch.length > 0) statements.push(`${prefix}${batch.join(', ')}`);
  return statements;
}

/**
 * Emits INSERT statements for `plugin_rank_history` only for resources whose popularity rank
 * changed since their last recorded entry (or who have no prior entry).
 * @param {CatalogRecord[]} records
 * @param {Record<string, number> | undefined} latestPluginRanks
 * @param {number} [recordedAtMs] when the rows are recorded
 * @param {number} [rankedAtMs] the moment ranks are computed at; the site's pages use the
 *   same one (rankReferenceTime), so a page and the history it is charted with agree
 * @returns {string[]}
 */
export function planPluginRankHistoryStatements(records, latestPluginRanks, recordedAtMs = Date.now(), rankedAtMs = recordedAtMs) {
  if (!latestPluginRanks) return [];
  const computed = computePluginPopularityRanks(
    /** @type {import('../../app/src/lib/types.js').CatalogResource[]} */ (/** @type {unknown} */ (records)),
    rankedAtMs,
  );
  const changed = computed.filter((entry) => latestPluginRanks[entry.resourceId] !== entry.popularityRank);
  if (changed.length === 0) return [];

  const statements = [];
  const prefix =
    'INSERT INTO plugin_rank_history (resource_id, popularity_rank, score, stars, recorded_at) VALUES ';
  let batch = [];
  let bytes = prefix.length;

  for (const entry of changed) {
    const tuple = `(${sqlText(entry.resourceId)}, ${Math.trunc(entry.popularityRank)}, ${Number(entry.score.toFixed(6))}, ${Math.trunc(entry.stars)}, ${Math.trunc(recordedAtMs)})`;
    const added = Buffer.byteLength(tuple, 'utf8') + 2;
    if (batch.length > 0 && bytes + added > MAX_STATEMENT_BYTES) {
      statements.push(`${prefix}${batch.join(', ')}`);
      batch = [];
      bytes = prefix.length;
    }
    batch.push(tuple);
    bytes += added;
  }
  if (batch.length > 0) statements.push(`${prefix}${batch.join(', ')}`);
  return statements;
}

/**
 * @param {Record<string, unknown>[]} rows the rows of READ_STATE_SQL
 * @returns {DatabaseState['records']}
 */
export function storedRecords(rows) {
  return rows.map((r) => ({
    id: String(r.id),
    recordJson: String(r.record_json),
    searchJson: String(r.search_json),
    catalogOrder: Number(r.catalog_order),
  }));
}

/**
 * Statements removing these keys from r2_pending_deletes, each within D1's statement limit.
 * @param {string[]} keys
 * @returns {string[]}
 */
export function clearPendingStatements(keys) {
  const prefix = 'DELETE FROM r2_pending_deletes WHERE r2_key IN (';
  /** @type {string[]} */
  const statements = [];
  /** @type {string[]} */
  let batch = [];
  let bytes = prefix.length + 1;
  for (const key of keys) {
    const literal = sqlText(key);
    const added = Buffer.byteLength(literal, 'utf8') + 2;
    if (batch.length > 0 && bytes + added > MAX_STATEMENT_BYTES) {
      statements.push(`${prefix}${batch.join(', ')})`);
      batch = [];
      bytes = prefix.length + 1;
    }
    batch.push(literal);
    bytes += added;
  }
  if (batch.length > 0) statements.push(`${prefix}${batch.join(', ')})`);
  return statements;
}

/**
 * @param {number | null} total
 * @param {number | null} rows
 * @returns {number | null}
 */
function addRows(total, rows) {
  return total === null || rows === null ? null : total + rows;
}

/**
 * Deletes the queued objects, then their queue rows. A failure leaves the rows queued.
 * @param {CatalogTarget} target
 * @param {string[]} keys
 * @returns {Promise<number | null>} rows written
 */
async function drainPending(target, keys) {
  if (keys.length === 0) return 0;
  await target.deleteObjects(keys);
  const { rowsWritten } = await target.execute(clearPendingStatements(keys));
  return rowsWritten;
}

/**
 * Loads the catalog into the target. Objects left queued by an earlier run are deleted
 * first. The catalog's writes are one transaction, which also queues the image keys of
 * removed resources; those objects are deleted only once it has committed, so no image
 * row ever points at a deleted object, and a run that stops anywhere leaves its queue for
 * the next.
 * @param {{ records: CatalogRecord[], target: CatalogTarget, rankedAtMs?: number }} options
 *   rankedAtMs: the moment the rank history's ranks are computed at (default: now)
 * @returns {Promise<{ inserted: number, updated: number, reordered: number, deleted: number, objectsDeleted: number, rowsWritten: number | null }>}
 */
export async function loadCatalog({ records, target, rankedAtMs }) {
  const state = await target.readState();
  const plan = planCatalogLoad(records, state);
  const recordedAtMs = Date.now();
  const rankedAt = rankedAtMs ?? recordedAtMs;
  const devRankStatements = planDevRankHistoryStatements(records, state.latestDevRanks, recordedAtMs, rankedAt);
  const pluginRankStatements = planPluginRankHistoryStatements(records, state.latestPluginRanks, recordedAtMs, rankedAt);
  const allStatements = [...plan.statements, ...devRankStatements, ...pluginRankStatements];

  let rowsWritten = await drainPending(target, state.pendingKeys);
  let objectsDeleted = state.pendingKeys.length;

  if (allStatements.length > 0) {
    rowsWritten = addRows(rowsWritten, (await target.execute(allStatements)).rowsWritten);
  }

  if (plan.deletes.length > 0) {
    const queued = await target.readPendingKeys();
    rowsWritten = addRows(rowsWritten, await drainPending(target, queued));
    objectsDeleted += queued.length;
  }

  return {
    inserted: plan.inserts.length,
    updated: plan.updates.length,
    reordered: plan.reorders.length,
    deleted: plan.deletes.length,
    objectsDeleted,
    rowsWritten,
  };
}
