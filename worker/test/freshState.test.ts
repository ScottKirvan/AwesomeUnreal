import { rmSync } from 'node:fs';
import type { D1Database, R2Bucket } from '@cloudflare/workers-types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestHarness, type TestHarness } from 'wrangler';
import { catalogRecords } from './catalogRecords.js';
import { loadIntoD1 } from './d1Target.js';
import { d1Baseline, emptyBucket } from './freshState.js';
import { copyWorkerProject } from './workerProject.js';

type Dump = Record<string, unknown[]>;

// Every table, FTS shadow tables included, with every row and its rowid where it has one.
async function dump(db: D1Database): Promise<Dump> {
  const tables = (
    await db.prepare(`SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' ORDER BY name`).all<{ name: string; sql: string }>()
  ).results;
  const result: Dump = {};
  for (const { name, sql } of tables) {
    const withoutRowid = /WITHOUT ROWID\s*;?\s*$/i.test(sql) || /^CREATE VIRTUAL TABLE/i.test(sql);
    const query = withoutRowid ? `SELECT * FROM "${name}" ORDER BY 1` : `SELECT rowid AS _rowid, * FROM "${name}" ORDER BY rowid`;
    result[name] = (await db.prepare(query).all()).results;
  }
  return result;
}

const generation = async (db: D1Database) => (await db.prepare('SELECT generation FROM cache_generation WHERE id = 1').first<number>('generation')) ?? 0;
const withoutGeneration = ({ cache_generation: _, ...rest }: Dump) => rest;

describe('given local D1, just migrated, with its baseline taken, and local R2', () => {
  let root: string;
  let server: TestHarness;
  let db: D1Database;
  let bucket: R2Bucket;
  let restore: () => Promise<void>;
  let migrated: Dump;
  let loaded: Dump;
  const records = catalogRecords(30);

  async function changeEveryKindOfRow() {
    await loadIntoD1(db, records);
    await db
      .prepare(
        `INSERT INTO submissions (id, name, name_source, description, submitted_url, subject_url, category, status, created_at, updated_at)
         VALUES ('s1', 'N', 'submitter', 'D', 'https://example.com/a', 'https://example.com/a', 'AI', 'received', '2026-12-27T00:00:00.000Z', '2026-12-27T00:00:00.000Z')`,
      )
      .run();
    await db.prepare(`INSERT INTO accounts (did, created_at) VALUES ('did:plc:a', '2026-12-27T00:00:00.000Z')`).run();
    await db.prepare(`INSERT INTO role_grants (did, role, granted_by_did, granted_at) VALUES ('did:plc:a', 'editor', 'did:plc:owner', '2026-12-27T00:00:00.000Z')`).run();
    await db
      .prepare(
        `INSERT INTO resource_images (id, resource_id, r2_key, alt_text, sort_order, width, height, content_type, bytes, uploaded_by, created_at)
         VALUES ('img', ?, 'images/x.webp', 'alt', 0, 1, 1, 'image/webp', 1, 'a@example.com', '2026-12-27T00:00:00.000Z')`,
      )
      .bind(records[0].id)
      .run();
    await db.prepare(`DELETE FROM resources WHERE id = ?`).bind(records[1].id).run();
  }

  beforeAll(async () => {
    const copy = copyWorkerProject('worker-fresh-state-');
    root = copy.root;
    server = createTestHarness({ root: copy.workerRoot, workers: [{ configPath: './wrangler.jsonc' }] });
    await server.listen();
    const worker = server.getWorker<{ DB: D1Database; BUCKET: R2Bucket }>();
    await worker.applyD1Migrations('DB');
    ({ DB: db, BUCKET: bucket } = await worker.getEnv());
    migrated = await dump(db);
    restore = await d1Baseline(db);
    await loadIntoD1(db, records);
    loaded = await dump(db);
  });

  afterAll(async () => {
    await server?.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('when rows of every kind are changed and the baseline restored, then every table, FTS shadow tables too, is as just migrated', async () => {
    await changeEveryKindOfRow();
    expect(withoutGeneration(await dump(db))).not.toEqual(withoutGeneration(migrated));

    await restore();

    expect(withoutGeneration(await dump(db))).toEqual(withoutGeneration(migrated));
    expect(await db.prepare(`SELECT COUNT(*) AS n FROM resources_fts WHERE resources_fts MATCH 'terrain'`).first('n')).toBe(0);
  });

  it('when the same catalog is loaded after a restore, then it is stored exactly as on the freshly migrated database, rowids included', async () => {
    await changeEveryKindOfRow();
    await restore();

    await loadIntoD1(db, records);

    expect(withoutGeneration(await dump(db))).toEqual(withoutGeneration(loaded));
  });

  it('when the baseline is restored, then the cache generation moves past every generation used before, so no earlier cached response is served', async () => {
    await changeEveryKindOfRow();
    const reached = await generation(db);

    await restore();

    expect(await generation(db)).toBeGreaterThan(reached);
  });

  it('when the bucket is emptied, then it holds no object under any prefix', async () => {
    for (const key of ['images/a/1.webp', 'images/b/2.webp', 'profiles/c.png']) await bucket.put(key, 'bytes');

    await emptyBucket(bucket);

    expect((await bucket.list()).objects).toEqual([]);
  });
});
