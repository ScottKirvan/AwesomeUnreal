import { readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { D1Database } from '@cloudflare/workers-types';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestHarness, type TestHarness } from 'wrangler';
import { MAX_STATEMENT_BYTES, READ_STATE_SQL, catalogRecords, loadCatalog, planCatalogLoad, storedRecords } from '../scripts/catalog-load.mjs';
import { copyWorkerProject } from './workerProject.js';

const workerDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NOW = '2026-12-20T00:00:00Z';

type Rec = Record<string, unknown> & { id: string; subjectUrl: string };

function record(id: string, overrides: Record<string, unknown> = {}): Rec {
  return {
    id,
    subjectUrl: `https://github.com/a/${id}`,
    name: id,
    category: 'Ability System',
    categorySlug: 'ability-system',
    description: `About ${id}`,
    sourceType: 'github',
    githubStars: 1,
    githubForks: 0,
    lastPushedAt: null,
    repoCreatedAt: null,
    isArchived: false,
    license: null,
    headSha: null,
    topics: [],
    fundingLinks: [],
    ueVersions: [],
    upluginMeta: null,
    moduleType: 'unknown',
    hasBuildCs: false,
    aiReviewSummary: { status: 'stub', summary: null },
    readmeHtmlPath: null,
    updatedAt: NOW,
    ...overrides,
  };
}

const fixtureCatalog = JSON.parse(readFileSync(path.join(workerDir, 'test/fixtures/app-public/catalog.json'), 'utf8'));

// A catalog of 50 resources: the committed fixture, a staging entry, an external entry
// and generated GitHub entries with nested fields.
function catalog(): Rec[] {
  const generated = Array.from({ length: 47 }, (_, i) =>
    record(`gen-${i}`, {
      topics: [`topic-${i}`],
      fundingLinks: [{ platform: 'github', url: `https://github.com/sponsors/gen-${i}` }],
      codeReview: { scope: 'tree', evaluatedAt: NOW, buckets: [{ id: 'safety', label: 'Safety', score: i, findings: [] }] },
    }),
  );
  return [
    ...catalogRecords(fixtureCatalog),
    record('staged', { isStaging: true, description: 'Awaiting review in staging' }),
    record('ext', { sourceType: 'external', subjectUrl: 'https://example.com/tool', githubStars: 0 }),
    ...generated,
  ];
}

interface Row {
  [column: string]: unknown;
}

interface Faults {
  // Runs once the loader has read the database, as if an admin acted mid-run.
  afterReadState?: () => Promise<void>;
  // 1-based calls that throw instead of running.
  failExecuteCall?: number;
  failDeleteObjectsCall?: number;
}

// Runs the loader against the harness's local D1 the way `wrangler d1 execute --local
// --file` does: every statement in one db.batch(), which D1 runs as one transaction.
// `bucket` stands in for R2, holding the keys of the objects that exist; deleting a key
// that is already gone succeeds.
function bindingTarget(db: D1Database, bucket: Set<string>, faults: Faults = {}) {
  const deletedObjects: string[] = [];
  let executeCalls = 0;
  let deleteCalls = 0;

  async function pendingKeys(): Promise<string[]> {
    const rows = (await db.prepare('SELECT r2_key FROM r2_pending_deletes').all<Row>()).results;
    return rows.map((r) => String(r.r2_key));
  }

  return {
    deletedObjects,
    async readState() {
      const records = (await db.prepare(READ_STATE_SQL).all<Row>()).results;
      const state = {
        records: storedRecords(records),
        pendingKeys: await pendingKeys(),
      };
      await faults.afterReadState?.();
      return state;
    },
    readPendingKeys: pendingKeys,
    async deleteObjects(keys: string[]) {
      if (++deleteCalls === faults.failDeleteObjectsCall) throw new Error('R2 unavailable');
      for (const key of keys) bucket.delete(key);
      deletedObjects.push(...keys);
    },
    async execute(statements: string[]) {
      if (++executeCalls === faults.failExecuteCall) throw new Error('D1 unavailable');
      const results = await db.batch(statements.map((s) => db.prepare(s)));
      return { rowsWritten: results.reduce((sum, r) => sum + r.meta.rows_written, 0) };
    },
  };
}

describe('given a migrated local D1 database', () => {
  let root: string;
  let server: TestHarness;
  let db: D1Database;
  let bucket: Set<string>;

  function d1Target(faults: Faults = {}) {
    return bindingTarget(db, bucket, faults);
  }

  async function all(sql: string, ...params: unknown[]): Promise<Row[]> {
    return (await db.prepare(sql).bind(...params).all<Row>()).results;
  }

  async function storedRecords(): Promise<Map<string, string>> {
    const rows = await all('SELECT id, record_json FROM resources');
    return new Map(rows.map((r) => [String(r.id), String(r.record_json)]));
  }

  async function search(query: string): Promise<unknown[]> {
    const rows = await all(
      `SELECT r.id FROM resources_fts JOIN resources r ON r.rowid = resources_fts.rowid
       WHERE resources_fts MATCH ? ORDER BY r.id`,
      query,
    );
    return rows.map((r) => r.id);
  }

  // FTS5's own check that the index matches the content table exactly.
  async function expectSearchIndexInSync(): Promise<void> {
    await db.prepare(`INSERT INTO resources_fts(resources_fts, rank) VALUES ('integrity-check', 1)`).run();
  }

  // Uploads the object, then records it, as the admin upload will.
  async function insertImage(id: string, resourceId: string): Promise<string> {
    const key = `images/${resourceId}/${id}.webp`;
    bucket.add(key);
    await db
      .prepare(
        `INSERT INTO resource_images (id, resource_id, r2_key, alt_text, content_type, bytes, uploaded_by, created_at)
         VALUES (?, ?, ?, 'A screenshot', 'image/webp', 1024, 'admin@example.com', ?)`,
      )
      .bind(id, resourceId, key, NOW)
      .run();
    return key;
  }

  async function pending(): Promise<unknown[]> {
    return (await all('SELECT r2_key FROM r2_pending_deletes ORDER BY r2_key')).map((r) => r.r2_key);
  }

  // No image row points at a deleted object, and every object is either an image's or
  // queued for deletion, so none is orphaned for good.
  async function expectImagesAndBucketConsistent(): Promise<void> {
    const imageKeys = (await all('SELECT r2_key FROM resource_images')).map((r) => String(r.r2_key));
    for (const key of imageKeys) expect(bucket, `image row ${key} points at a deleted object`).toContain(key);
    const accounted = new Set([...imageKeys, ...((await pending()) as string[])]);
    for (const key of bucket) expect(accounted, `object ${key} is orphaned`).toContain(key);
  }

  async function snapshot(): Promise<unknown> {
    return {
      resources: await all('SELECT rowid, id, record_json FROM resources ORDER BY id'),
      images: await all('SELECT * FROM resource_images ORDER BY id'),
      pending: await pending(),
      bucket: [...bucket].sort(),
    };
  }

  beforeAll(async () => {
    const copy = copyWorkerProject('worker-load-');
    root = copy.root;
    server = createTestHarness({ root: copy.workerRoot, workers: [{ configPath: './wrangler.jsonc' }] });
    await server.listen();
  });

  beforeEach(async () => {
    const worker = server.getWorker<{ DB: D1Database }>();
    await worker.applyD1Migrations('DB');
    db = (await worker.getEnv()).DB;
    bucket = new Set();
  });

  afterEach(async () => {
    await server.reset();
  });

  afterAll(async () => {
    await server?.close();
    rmSync(root, { recursive: true, force: true });
  });

  describe('when the loader runs on a catalog', () => {
    it('then every resource is a row whose record_json is that resource exactly, staging entries included', async () => {
      const records = catalog();
      const result = await loadCatalog({ records, target: d1Target() });
      console.log(`[rows_written] first load of ${records.length} resources: ${result.rowsWritten}`);

      const stored = await storedRecords();
      expect(stored.size).toBe(records.length);
      for (const r of records) {
        expect(stored.get(r.id)).toBe(JSON.stringify(r));
        expect(JSON.parse(stored.get(r.id)!)).toEqual(r);
      }
      expect(await all('SELECT id FROM resources WHERE is_staging = 1 ORDER BY id')).toEqual([{ id: 'example-org-pendingtoolkit-0b8b0f' }, { id: 'staged' }]);
      expect(result).toMatchObject({ inserted: records.length, updated: 0, deleted: 0 });
      expect(result.rowsWritten).toBeGreaterThan(0);
      await expectSearchIndexInSync();
      expect(await search('staging')).toEqual(['staged']);
    });
  });

  describe('when the same catalog is loaded again with nothing changed', () => {
    it('then no rows are written', async () => {
      await loadCatalog({ records: catalog(), target: d1Target() });
      const before = await snapshot();

      const result = await loadCatalog({ records: catalog(), target: d1Target() });
      console.log(`[rows_written] no-change reload: ${result.rowsWritten}`);

      expect(result).toEqual({ inserted: 0, updated: 0, reordered: 0, deleted: 0, objectsDeleted: 0, rowsWritten: 0 });
      expect(await snapshot()).toEqual(before);
    });
  });

  describe('when one resource changed', () => {
    it('then only that row and its search entries are rewritten, and search finds the new text', async () => {
      await loadCatalog({ records: catalog(), target: d1Target() });
      const before = await all('SELECT rowid, id, record_json FROM resources ORDER BY id');

      const changed = catalog().map((r) => (r.id === 'gen-3' ? { ...r, description: 'Now with marching cubes' } : r));
      const result = await loadCatalog({ records: changed, target: d1Target() });
      console.log(`[rows_written] one-change reload: ${result.rowsWritten}`);

      expect(result).toMatchObject({ inserted: 0, updated: 1, deleted: 0 });
      const after = await all('SELECT rowid, id, record_json FROM resources ORDER BY id');
      const differing = after.filter((row, i) => JSON.stringify(row) !== JSON.stringify(before[i]));
      expect(differing.map((r) => r.id)).toEqual(['gen-3']);
      expect(after.find((r) => r.id === 'gen-3')!.rowid).toBe(before.find((r) => r.id === 'gen-3')!.rowid);
      expect(result.rowsWritten).toBeGreaterThan(0);
      expect(result.rowsWritten).toBeLessThan(20);
      expect(await search('marching')).toEqual(['gen-3']);
      // Trigram search matches substrings, so gen-30 to gen-39 still match the old text.
      expect(await search('"About gen-3"')).not.toContain('gen-3');
      await expectSearchIndexInSync();
    });
  });

  describe('when the catalog is reordered', () => {
    async function positions(): Promise<string[]> {
      return (await all('SELECT id FROM resources ORDER BY catalog_order')).map((r) => String(r.id));
    }

    it('then each row holds its position, a move rewrites only the moved positions, and reloading it writes nothing', async () => {
      const first = catalog();
      await loadCatalog({ records: first, target: d1Target() });
      expect(await positions()).toEqual(first.map((r) => r.id));
      const before = await all('SELECT rowid, id, record_json FROM resources ORDER BY id');

      // gen-5 moves up three places: only its position is rewritten.
      const from = first.findIndex((r) => r.id === 'gen-5');
      const moved = [...first];
      const [item] = moved.splice(from, 1);
      moved.splice(from - 3, 0, item);
      const result = await loadCatalog({ records: moved, target: d1Target() });
      console.log(`[rows_written] moving one resource up three places: ${result.rowsWritten}`);

      expect(result).toMatchObject({ inserted: 0, updated: 0, reordered: 1, deleted: 0 });
      expect(await positions()).toEqual(moved.map((r) => r.id));
      expect(await all('SELECT rowid, id, record_json FROM resources ORDER BY id')).toEqual(before);
      expect(result.rowsWritten).toBeLessThanOrEqual(2);
      await expectSearchIndexInSync();

      const again = await loadCatalog({ records: moved, target: d1Target() });
      expect(again).toEqual({ inserted: 0, updated: 0, reordered: 0, deleted: 0, objectsDeleted: 0, rowsWritten: 0 });
    });
  });

  describe('when a resource is no longer in the catalog', () => {
    it('then its row and resource_images rows are deleted, and its R2 keys are handed to the bucket', async () => {
      await loadCatalog({ records: catalog(), target: d1Target() });
      await insertImage('img-1', 'gen-5');
      await insertImage('img-2', 'gen-5');
      await insertImage('img-3', 'gen-6');

      const target = d1Target();
      const result = await loadCatalog({ records: catalog().filter((r) => r.id !== 'gen-5'), target });

      console.log(`[rows_written] removing one resource with two images: ${result.rowsWritten}`);

      expect(result).toMatchObject({ inserted: 0, updated: 0, deleted: 1, objectsDeleted: 2 });
      expect(target.deletedObjects).toEqual(['images/gen-5/img-1.webp', 'images/gen-5/img-2.webp']);
      expect(await all(`SELECT id FROM resources WHERE id = 'gen-5'`)).toEqual([]);
      expect(await all('SELECT id FROM resource_images ORDER BY id')).toEqual([{ id: 'img-3' }]);
      expect(await pending()).toEqual([]);
      expect([...bucket]).toEqual(['images/gen-6/img-3.webp']);
      expect(await search('"About gen-5"')).toEqual([]);
      await expectSearchIndexInSync();
    });

    it('and an image was added after the loader read the database, then its object is deleted with the others', async () => {
      await loadCatalog({ records: catalog(), target: d1Target() });
      await insertImage('img-1', 'gen-5');
      const target = d1Target({ afterReadState: async () => void (await insertImage('img-late', 'gen-5')) });

      await loadCatalog({ records: catalog().filter((r) => r.id !== 'gen-5'), target });

      expect(await all(`SELECT id FROM resources WHERE id = 'gen-5'`)).toEqual([]);
      expect(await all('SELECT id FROM resource_images')).toEqual([]);
      expect(target.deletedObjects.sort()).toEqual(['images/gen-5/img-1.webp', 'images/gen-5/img-late.webp']);
      expect(bucket.size).toBe(0);
      expect(await pending()).toEqual([]);
    });

    it('and the database write fails, then nothing has changed in the database or the bucket', async () => {
      await loadCatalog({ records: catalog(), target: d1Target() });
      await insertImage('img-1', 'gen-5');
      const before = await snapshot();

      const target = d1Target({ failExecuteCall: 1 });
      await expect(loadCatalog({ records: catalog().filter((r) => r.id !== 'gen-5'), target })).rejects.toThrow('D1 unavailable');

      expect(await snapshot()).toEqual(before);
      expect(target.deletedObjects).toEqual([]);
      await expectImagesAndBucketConsistent();
    });

    it('and the run stops after the database commits but before the R2 deletes, then the next run deletes the objects and clears the queue', async () => {
      await loadCatalog({ records: catalog(), target: d1Target() });
      const keys = [await insertImage('img-1', 'gen-5'), await insertImage('img-2', 'gen-5')];
      const records = catalog().filter((r) => r.id !== 'gen-5');

      await expect(loadCatalog({ records, target: d1Target({ failDeleteObjectsCall: 1 }) })).rejects.toThrow('R2 unavailable');
      expect(await all(`SELECT id FROM resources WHERE id = 'gen-5'`)).toEqual([]);
      expect(await all('SELECT id FROM resource_images')).toEqual([]);
      expect(await pending()).toEqual(keys);
      expect([...bucket].sort()).toEqual(keys);
      await expectImagesAndBucketConsistent();

      const next = d1Target();
      const result = await loadCatalog({ records, target: next });
      expect(result).toMatchObject({ inserted: 0, updated: 0, deleted: 0, objectsDeleted: 2 });
      expect(next.deletedObjects).toEqual(keys);
      expect(await pending()).toEqual([]);
      expect(bucket.size).toBe(0);
    });

    it('and the run stops after the R2 deletes but before the queue is cleared, then the next run deletes the already-gone keys again and clears them', async () => {
      await loadCatalog({ records: catalog(), target: d1Target() });
      const keys = [await insertImage('img-1', 'gen-5')];
      const records = catalog().filter((r) => r.id !== 'gen-5');

      await expect(loadCatalog({ records, target: d1Target({ failExecuteCall: 2 }) })).rejects.toThrow('D1 unavailable');
      expect(await pending()).toEqual(keys);
      expect(bucket.size).toBe(0);
      await expectImagesAndBucketConsistent();

      const next = d1Target();
      await loadCatalog({ records, target: next });
      expect(next.deletedObjects).toEqual(keys);
      expect(await pending()).toEqual([]);
    });

    it('and it returns to the catalog after a run stopped before the R2 deletes, then it comes back without images and no image row points at a deleted object', async () => {
      await loadCatalog({ records: catalog(), target: d1Target() });
      await insertImage('img-1', 'gen-5');
      await expect(
        loadCatalog({ records: catalog().filter((r) => r.id !== 'gen-5'), target: d1Target({ failDeleteObjectsCall: 1 }) }),
      ).rejects.toThrow('R2 unavailable');

      const result = await loadCatalog({ records: catalog(), target: d1Target() });

      expect(result).toMatchObject({ inserted: 1, objectsDeleted: 1 });
      expect(await all(`SELECT id FROM resources WHERE id = 'gen-5'`)).toEqual([{ id: 'gen-5' }]);
      expect(await all('SELECT id FROM resource_images')).toEqual([]);
      expect(await pending()).toEqual([]);
      expect(bucket.size).toBe(0);
      await expectImagesAndBucketConsistent();
      await expectSearchIndexInSync();
    });
  });

  describe('when a resource with images is updated', () => {
    it('then its images and rowid are kept', async () => {
      await loadCatalog({ records: catalog(), target: d1Target() });
      await insertImage('img-1', 'gen-7');
      const [before] = await all(`SELECT rowid FROM resources WHERE id = 'gen-7'`);

      const changed = catalog().map((r) => (r.id === 'gen-7' ? { ...r, githubStars: 99 } : r));
      const target = d1Target();
      await loadCatalog({ records: changed, target });

      expect(await all(`SELECT rowid, github_stars FROM resources WHERE id = 'gen-7'`)).toEqual([
        { rowid: before.rowid, github_stars: 99 },
      ]);
      expect(await all('SELECT id, resource_id FROM resource_images')).toEqual([{ id: 'img-1', resource_id: 'gen-7' }]);
      expect(target.deletedObjects).toEqual([]);
    });
  });

  describe('when a plan is applied to a database that already has it', () => {
    it('then every statement is a no-op and the search index stays in sync', async () => {
      await loadCatalog({ records: catalog(), target: d1Target() });
      const changed = catalog().map((r) => (r.id === 'gen-1' ? { ...r, name: 'Renamed' } : r)).filter((r) => r.id !== 'gen-2');
      const plan = planCatalogLoad(changed, await d1Target().readState());

      await d1Target().execute(plan.statements);
      const once = await snapshot();
      const replay = await d1Target().execute(plan.statements);

      expect(replay.rowsWritten).toBe(0);
      expect(await snapshot()).toEqual(once);
      expect(await search('renamed')).toEqual(['gen-1']);
      await expectSearchIndexInSync();
    });
  });

  describe('when the load fails partway', () => {
    it('then no change from that load is left in the database', async () => {
      await loadCatalog({ records: catalog(), target: d1Target() });
      await insertImage('img-1', 'gen-0');
      const before = await snapshot();

      const broken = [
        ...catalog().filter((r) => r.id !== 'gen-0').map((r) => (r.id === 'gen-1' ? { ...r, name: 'Changed' } : r)),
        record('new-one'),
        record('bad', { moduleType: 'not-a-module-type' }),
      ];
      await expect(loadCatalog({ records: broken, target: d1Target() })).rejects.toThrow(/CHECK constraint/);

      expect(await snapshot()).toEqual(before);
      await expectSearchIndexInSync();
    });
  });

  describe('when a record is too large for one D1 statement', () => {
    it('then the loader fails before writing anything', async () => {
      await loadCatalog({ records: catalog(), target: d1Target() });
      const before = await snapshot();
      const records = [...catalog(), record('huge', { description: 'x'.repeat(MAX_STATEMENT_BYTES) })];

      await expect(loadCatalog({ records, target: d1Target() })).rejects.toThrow(/"huge"/);
      expect(await snapshot()).toEqual(before);
    });
  });
});
