import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { D1Database } from '@cloudflare/workers-types';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestHarness, type TestHarness } from 'wrangler';
import { MAX_STATEMENT_BYTES, catalogRecords, loadCatalog, planCatalogLoad } from '../scripts/catalog-load.mjs';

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

// Runs the loader against the harness's local D1 the way `wrangler d1 execute --local
// --file` does: every statement in one db.batch(), which D1 runs as one transaction.
function bindingTarget(db: D1Database) {
  const deletedObjects: string[] = [];
  return {
    deletedObjects,
    async readState() {
      const records = (await db.prepare('SELECT id, record_json FROM resources').all<Row>()).results;
      const images = (await db.prepare('SELECT resource_id, r2_key FROM resource_images').all<Row>()).results;
      return {
        records: records.map((r) => ({ id: String(r.id), recordJson: String(r.record_json) })),
        images: images.map((r) => ({ resourceId: String(r.resource_id), r2Key: String(r.r2_key) })),
      };
    },
    async deleteObjects(keys: string[]) {
      deletedObjects.push(...keys);
    },
    async execute(statements: string[]) {
      const results = await db.batch(statements.map((s) => db.prepare(s)));
      return { rowsWritten: results.reduce((sum, r) => sum + r.meta.rows_written, 0) };
    },
  };
}

function copyWorkerProject(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'worker-load-'));
  for (const entry of ['wrangler.jsonc', 'src', 'migrations']) {
    cpSync(path.join(workerDir, entry), path.join(root, entry), { recursive: true });
  }
  mkdirSync(path.join(root, '.assets'));
  return root;
}

describe('given a migrated local D1 database', () => {
  let root: string;
  let server: TestHarness;
  let db: D1Database;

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

  async function insertImage(id: string, resourceId: string): Promise<void> {
    await db
      .prepare(
        `INSERT INTO resource_images (id, resource_id, r2_key, alt_text, content_type, bytes, uploaded_by, created_at)
         VALUES (?, ?, ?, 'A screenshot', 'image/webp', 1024, 'admin@example.com', ?)`,
      )
      .bind(id, resourceId, `images/${resourceId}/${id}.webp`, NOW)
      .run();
  }

  async function snapshot(): Promise<unknown> {
    return {
      resources: await all('SELECT rowid, id, record_json FROM resources ORDER BY id'),
      images: await all('SELECT * FROM resource_images ORDER BY id'),
    };
  }

  beforeAll(async () => {
    root = copyWorkerProject();
    server = createTestHarness({ root, workers: [{ configPath: './wrangler.jsonc' }] });
    await server.listen();
  });

  beforeEach(async () => {
    const worker = server.getWorker<{ DB: D1Database }>();
    await worker.applyD1Migrations('DB');
    db = (await worker.getEnv()).DB;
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
      const result = await loadCatalog({ records, target: bindingTarget(db) });
      console.log(`[rows_written] first load of ${records.length} resources: ${result.rowsWritten}`);

      const stored = await storedRecords();
      expect(stored.size).toBe(records.length);
      for (const r of records) {
        expect(stored.get(r.id)).toBe(JSON.stringify(r));
        expect(JSON.parse(stored.get(r.id)!)).toEqual(r);
      }
      expect(await all('SELECT id FROM resources WHERE is_staging = 1')).toEqual([{ id: 'staged' }]);
      expect(result).toMatchObject({ inserted: records.length, updated: 0, deleted: 0 });
      expect(result.rowsWritten).toBeGreaterThan(0);
      await expectSearchIndexInSync();
      expect(await search('staging')).toEqual(['staged']);
    });
  });

  describe('when the same catalog is loaded again with nothing changed', () => {
    it('then no rows are written', async () => {
      await loadCatalog({ records: catalog(), target: bindingTarget(db) });
      const before = await snapshot();

      const result = await loadCatalog({ records: catalog(), target: bindingTarget(db) });
      console.log(`[rows_written] no-change reload: ${result.rowsWritten}`);

      expect(result).toEqual({ inserted: 0, updated: 0, deleted: 0, objectsDeleted: 0, rowsWritten: 0 });
      expect(await snapshot()).toEqual(before);
    });
  });

  describe('when one resource changed', () => {
    it('then only that row and its search entries are rewritten, and search finds the new text', async () => {
      await loadCatalog({ records: catalog(), target: bindingTarget(db) });
      const before = await all('SELECT rowid, id, record_json FROM resources ORDER BY id');

      const changed = catalog().map((r) => (r.id === 'gen-3' ? { ...r, description: 'Now with marching cubes' } : r));
      const result = await loadCatalog({ records: changed, target: bindingTarget(db) });
      console.log(`[rows_written] one-change reload: ${result.rowsWritten}`);

      expect(result).toMatchObject({ inserted: 0, updated: 1, deleted: 0 });
      const after = await all('SELECT rowid, id, record_json FROM resources ORDER BY id');
      const differing = after.filter((row, i) => JSON.stringify(row) !== JSON.stringify(before[i]));
      expect(differing.map((r) => r.id)).toEqual(['gen-3']);
      expect(after.find((r) => r.id === 'gen-3')!.rowid).toBe(before.find((r) => r.id === 'gen-3')!.rowid);
      expect(result.rowsWritten).toBeGreaterThan(0);
      expect(result.rowsWritten).toBeLessThan(20);
      expect(await search('marching')).toEqual(['gen-3']);
      expect(await search('"About gen-3"')).toEqual([]);
      await expectSearchIndexInSync();
    });
  });

  describe('when a resource is no longer in the catalog', () => {
    it('then its row and resource_images rows are deleted, and its R2 keys are handed to the bucket', async () => {
      await loadCatalog({ records: catalog(), target: bindingTarget(db) });
      await insertImage('img-1', 'gen-5');
      await insertImage('img-2', 'gen-5');
      await insertImage('img-3', 'gen-6');

      const target = bindingTarget(db);
      const result = await loadCatalog({ records: catalog().filter((r) => r.id !== 'gen-5'), target });

      expect(result).toMatchObject({ inserted: 0, updated: 0, deleted: 1, objectsDeleted: 2 });
      expect(target.deletedObjects).toEqual(['images/gen-5/img-1.webp', 'images/gen-5/img-2.webp']);
      expect(await all(`SELECT id FROM resources WHERE id = 'gen-5'`)).toEqual([]);
      expect(await all('SELECT id FROM resource_images ORDER BY id')).toEqual([{ id: 'img-3' }]);
      expect(await search('"About gen-5"')).toEqual([]);
      await expectSearchIndexInSync();
    });

    it('and an image was added after the loader read the database, then the row is kept for the next run', async () => {
      await loadCatalog({ records: catalog(), target: bindingTarget(db) });
      await insertImage('img-1', 'gen-5');
      const records = catalog().filter((r) => r.id !== 'gen-5');
      const plan = planCatalogLoad(records, await bindingTarget(db).readState());
      await insertImage('img-late', 'gen-5');

      await bindingTarget(db).execute(plan.statements);

      expect(await all(`SELECT id FROM resources WHERE id = 'gen-5'`)).toEqual([{ id: 'gen-5' }]);
      expect(await all('SELECT id FROM resource_images ORDER BY id')).toEqual([{ id: 'img-1' }, { id: 'img-late' }]);
      await expectSearchIndexInSync();

      const target = bindingTarget(db);
      await loadCatalog({ records, target });
      expect(target.deletedObjects).toEqual(['images/gen-5/img-1.webp', 'images/gen-5/img-late.webp']);
      expect(await all(`SELECT id FROM resources WHERE id = 'gen-5'`)).toEqual([]);
    });
  });

  describe('when a resource with images is updated', () => {
    it('then its images and rowid are kept', async () => {
      await loadCatalog({ records: catalog(), target: bindingTarget(db) });
      await insertImage('img-1', 'gen-7');
      const [before] = await all(`SELECT rowid FROM resources WHERE id = 'gen-7'`);

      const changed = catalog().map((r) => (r.id === 'gen-7' ? { ...r, githubStars: 99 } : r));
      const target = bindingTarget(db);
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
      await loadCatalog({ records: catalog(), target: bindingTarget(db) });
      const changed = catalog().map((r) => (r.id === 'gen-1' ? { ...r, name: 'Renamed' } : r)).filter((r) => r.id !== 'gen-2');
      const plan = planCatalogLoad(changed, await bindingTarget(db).readState());

      await bindingTarget(db).execute(plan.statements);
      const once = await snapshot();
      const replay = await bindingTarget(db).execute(plan.statements);

      expect(replay.rowsWritten).toBe(0);
      expect(await snapshot()).toEqual(once);
      expect(await search('renamed')).toEqual(['gen-1']);
      await expectSearchIndexInSync();
    });
  });

  describe('when the load fails partway', () => {
    it('then no change from that load is left in the database', async () => {
      await loadCatalog({ records: catalog(), target: bindingTarget(db) });
      await insertImage('img-1', 'gen-0');
      const before = await snapshot();

      const broken = [
        ...catalog().filter((r) => r.id !== 'gen-0').map((r) => (r.id === 'gen-1' ? { ...r, name: 'Changed' } : r)),
        record('new-one'),
        record('bad', { moduleType: 'not-a-module-type' }),
      ];
      await expect(loadCatalog({ records: broken, target: bindingTarget(db) })).rejects.toThrow(/CHECK constraint/);

      expect(await snapshot()).toEqual(before);
      await expectSearchIndexInSync();
    });
  });

  describe('when a record is too large for one D1 statement', () => {
    it('then the loader fails before writing anything', async () => {
      await loadCatalog({ records: catalog(), target: bindingTarget(db) });
      const before = await snapshot();
      const records = [...catalog(), record('huge', { description: 'x'.repeat(MAX_STATEMENT_BYTES) })];

      await expect(loadCatalog({ records, target: bindingTarget(db) })).rejects.toThrow(/"huge"/);
      expect(await snapshot()).toEqual(before);
    });
  });
});
