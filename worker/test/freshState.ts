import type { D1Database, D1PreparedStatement, R2Bucket } from '@cloudflare/workers-types';

interface TableRow {
  name: string;
  sql: string;
}

type Row = Record<string, unknown>;

// The cache key of every cached response (src/cache.ts). workerd's cache outlives a
// restore, so the generation never goes back, as in production: a restore moves it past
// every generation used before, and no entry an earlier test cached can be served again.
const CACHE_GENERATION = 'cache_generation';
const BUMP_CACHE_GENERATION = `INSERT INTO ${CACHE_GENERATION} (id, generation) VALUES (1, 1) ON CONFLICT (id) DO UPDATE SET generation = generation + 1`;
// AUTOINCREMENT counters (wrangler's d1_migrations has one), restored after the rows
// whose inserts move them.
const SEQUENCES = 'sqlite_sequence';

// The database as it is now (just migrated), and a restore that brings it back to that
// state in one transaction, in place of restarting workerd before each test: every
// table's rows and counters, and the FTS indexes emptied. Tables are read from
// sqlite_master, so a table a later migration adds is covered.
export async function d1Baseline(db: D1Database): Promise<() => Promise<void>> {
  const tables = (
    await db.prepare(`SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' ORDER BY name`).all<TableRow>()
  ).results;
  if (!tables.some((t) => t.name === CACHE_GENERATION)) throw new Error(`d1Baseline expects the ${CACHE_GENERATION} table`);
  const virtual = tables.filter((t) => /^CREATE VIRTUAL TABLE/i.test(t.sql));
  for (const table of virtual) {
    if (!/USING\s+fts5\s*\(/i.test(table.sql)) throw new Error(`d1Baseline cannot restore the virtual table ${table.name}`);
  }
  const isShadow = (name: string) => virtual.some((v) => name.startsWith(`${v.name}_`));
  const plain = tables.filter((t) => !virtual.includes(t) && !isShadow(t.name) && t.name !== CACHE_GENERATION).map((t) => t.name);
  const snapshot = async (table: string) => (await db.prepare(`SELECT * FROM "${table}"`).all<Row>()).results;
  const rows = new Map<string, Row[]>();
  for (const table of plain) rows.set(table, await snapshot(table));
  const hasSequences = (await db.prepare(`SELECT 1 FROM sqlite_master WHERE name = '${SEQUENCES}'`).first()) !== null;
  const sequences = hasSequences ? await snapshot(SEQUENCES) : [];

  const insert = (table: string, row: Row) => {
    const columns = Object.keys(row);
    return db.prepare(`INSERT INTO "${table}" (${columns.map((c) => `"${c}"`).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).bind(...Object.values(row));
  };

  return async () => {
    const statements: D1PreparedStatement[] = [db.prepare('PRAGMA defer_foreign_keys = ON')];
    for (const table of virtual) {
      // An external-content or contentless FTS5 table is emptied with its delete-all command.
      statements.push(/content\s*=/i.test(table.sql) ? db.prepare(`INSERT INTO "${table.name}" ("${table.name}") VALUES ('delete-all')`) : db.prepare(`DELETE FROM "${table.name}"`));
    }
    for (const table of plain) statements.push(db.prepare(`DELETE FROM "${table}"`));
    for (const [table, tableRows] of rows) for (const row of tableRows) statements.push(insert(table, row));
    if (hasSequences) {
      statements.push(db.prepare(`DELETE FROM ${SEQUENCES}`));
      for (const row of sequences) statements.push(insert(SEQUENCES, row));
    }
    statements.push(db.prepare(BUMP_CACHE_GENERATION));
    await db.batch(statements);
  };
}

// Every object deleted, as a fresh local R2 bucket has none.
export async function emptyBucket(bucket: R2Bucket): Promise<void> {
  let listed = await bucket.list();
  while (listed.objects.length > 0) {
    await bucket.delete(listed.objects.map((o) => o.key));
    listed = await bucket.list();
  }
}
