import { Buffer } from 'node:buffer';

// D1's "Maximum SQL statement length" (https://developers.cloudflare.com/d1/platform/limits/).
export const MAX_STATEMENT_BYTES = 100_000;

/** @typedef {{ id: string, subjectUrl: string, [field: string]: unknown }} CatalogRecord */
/**
 * @typedef {{
 *   records: { id: string, recordJson: string }[],
 *   pendingKeys: string[],
 * }} DatabaseState
 */
/**
 * @typedef {{
 *   inserts: string[],
 *   updates: string[],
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
export const FTS_COLUMNS = 'name, description, topics_json, github_owner, author, category, category_group';

/**
 * resources_fts is an external-content table, so the load keeps it in step itself. A
 * 'delete' must pass the values that were indexed, so it reads them from the row before
 * the row changes. Every statement is conditional on the row's current state, so
 * replaying a plan is a no-op.
 * @param {string} id
 * @param {string} recordJson
 * @returns {string[]}
 */
function upsertStatements(id, recordJson) {
  const idSql = sqlText(id);
  const jsonSql = sqlText(recordJson);
  return [
    `INSERT INTO resources_fts(resources_fts, rowid, ${FTS_COLUMNS}) ` +
      `SELECT 'delete', rowid, ${FTS_COLUMNS} FROM resources WHERE id = ${idSql} AND record_json IS NOT ${jsonSql}`,
    `INSERT INTO resources (id, record_json) VALUES (${idSql}, ${jsonSql}) ` +
      'ON CONFLICT(id) DO UPDATE SET record_json = excluded.record_json ' +
      'WHERE resources.record_json IS NOT excluded.record_json',
    // changes() is the upsert's count: 1 when it inserted or updated the row, 0 when the
    // row already held this record.
    `INSERT INTO resources_fts(rowid, ${FTS_COLUMNS}) ` +
      `SELECT rowid, ${FTS_COLUMNS} FROM resources WHERE id = ${idSql} AND changes() = 1`,
  ];
}

/**
 * The row's image keys are queued in r2_pending_deletes in the same transaction that
 * deletes the row (and, by cascade, its resource_images), so every image the row has at
 * that moment is queued, including one added since the load read the database.
 * @param {string} id
 * @returns {string[]}
 */
function deleteStatements(id) {
  const idSql = sqlText(id);
  return [
    `INSERT INTO resources_fts(resources_fts, rowid, ${FTS_COLUMNS}) ` +
      `SELECT 'delete', rowid, ${FTS_COLUMNS} FROM resources WHERE id = ${idSql}`,
    'INSERT INTO r2_pending_deletes (r2_key, queued_at) ' +
      `SELECT r2_key, strftime('%Y-%m-%dT%H:%M:%SZ', 'now') FROM resource_images WHERE resource_id = ${idSql}`,
    `DELETE FROM resources WHERE id = ${idSql}`,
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
 * The writes that bring the database to the catalog: only rows whose record_json differs.
 * @param {CatalogRecord[]} records
 * @param {DatabaseState} state
 * @returns {LoadPlan}
 */
export function planCatalogLoad(records, state) {
  const stored = new Map(state.records.map((r) => [r.id, r.recordJson]));
  const inCatalog = new Set(records.map((r) => r.id));

  const deletes = [...stored.keys()].filter((id) => !inCatalog.has(id));
  /** @type {string[]} */
  const statements = deletes.flatMap((id) => withinStatementLimit(id, deleteStatements(id)));

  /** @type {string[]} */
  const inserts = [];
  /** @type {string[]} */
  const updates = [];
  for (const record of records) {
    const recordJson = JSON.stringify(record);
    const current = stored.get(record.id);
    if (current === recordJson) continue;
    (current === undefined ? inserts : updates).push(record.id);
    statements.push(...withinStatementLimit(record.id, upsertStatements(record.id, recordJson)));
  }
  return { inserts, updates, deletes, statements };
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
 * @param {{ records: CatalogRecord[], target: CatalogTarget }} options
 * @returns {Promise<{ inserted: number, updated: number, deleted: number, objectsDeleted: number, rowsWritten: number | null }>}
 */
export async function loadCatalog({ records, target }) {
  const state = await target.readState();
  const plan = planCatalogLoad(records, state);

  let rowsWritten = await drainPending(target, state.pendingKeys);
  let objectsDeleted = state.pendingKeys.length;

  if (plan.statements.length > 0) rowsWritten = addRows(rowsWritten, (await target.execute(plan.statements)).rowsWritten);

  if (plan.deletes.length > 0) {
    const queued = await target.readPendingKeys();
    rowsWritten = addRows(rowsWritten, await drainPending(target, queued));
    objectsDeleted += queued.length;
  }

  return {
    inserted: plan.inserts.length,
    updated: plan.updates.length,
    deleted: plan.deletes.length,
    objectsDeleted,
    rowsWritten,
  };
}
