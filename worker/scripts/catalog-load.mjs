import { Buffer } from 'node:buffer';

// D1's "Maximum SQL statement length" (https://developers.cloudflare.com/d1/platform/limits/).
export const MAX_STATEMENT_BYTES = 100_000;

/** @typedef {{ id: string, subjectUrl: string, [field: string]: unknown }} CatalogRecord */
/**
 * @typedef {{
 *   records: { id: string, recordJson: string }[],
 *   images: { resourceId: string, r2Key: string }[],
 * }} DatabaseState
 */
/**
 * @typedef {{
 *   inserts: string[],
 *   updates: string[],
 *   deletes: { id: string, r2Keys: string[] }[],
 *   statements: string[],
 * }} LoadPlan
 */
/**
 * Where a load goes. `execute` must apply all of its statements as one transaction.
 * @typedef {{
 *   readState: () => Promise<DatabaseState>,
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

const FTS_COLUMNS = 'name, description, topics_json';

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
 * The row goes only if it still has no images beyond the ones whose R2 objects the load
 * deleted. An image added since the load read the database keeps the row, and the next
 * run deletes it with all of its objects.
 * @param {string} id
 * @param {string[]} r2Keys
 * @returns {string[]}
 */
function deleteStatements(id, r2Keys) {
  const idSql = sqlText(id);
  const otherImages = r2Keys.length > 0 ? ` AND r2_key NOT IN (${r2Keys.map(sqlText).join(', ')})` : '';
  const guard = `NOT EXISTS (SELECT 1 FROM resource_images WHERE resource_id = ${idSql}${otherImages})`;
  return [
    `INSERT INTO resources_fts(resources_fts, rowid, ${FTS_COLUMNS}) ` +
      `SELECT 'delete', rowid, ${FTS_COLUMNS} FROM resources WHERE id = ${idSql} AND ${guard}`,
    `DELETE FROM resources WHERE id = ${idSql} AND ${guard}`,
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

  const deletes = [...stored.keys()]
    .filter((id) => !inCatalog.has(id))
    .map((id) => ({ id, r2Keys: state.images.filter((i) => i.resourceId === id).map((i) => i.r2Key) }));
  /** @type {string[]} */
  const statements = deletes.flatMap(({ id, r2Keys }) => withinStatementLimit(id, deleteStatements(id, r2Keys)));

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
 * Loads the catalog into the target. R2 objects go first, while their resource_images
 * rows still record them, so a failure at any point leaves what the next run needs to
 * finish the job. The database writes are one transaction.
 * @param {{ records: CatalogRecord[], target: CatalogTarget }} options
 * @returns {Promise<{ inserted: number, updated: number, deleted: number, objectsDeleted: number, rowsWritten: number | null }>}
 */
export async function loadCatalog({ records, target }) {
  const plan = planCatalogLoad(records, await target.readState());
  const keys = plan.deletes.flatMap((d) => d.r2Keys);
  if (keys.length > 0) await target.deleteObjects(keys);
  const { rowsWritten } = plan.statements.length > 0 ? await target.execute(plan.statements) : { rowsWritten: 0 };
  return {
    inserted: plan.inserts.length,
    updated: plan.updates.length,
    deleted: plan.deletes.length,
    objectsDeleted: keys.length,
    rowsWritten,
  };
}
