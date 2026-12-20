import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { D1Database } from '@cloudflare/workers-types';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestHarness, type TestHarness } from 'wrangler';

const workerDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wranglerBin = path.join(workerDir, 'node_modules/wrangler/bin/wrangler.js');

const STAGE2_TABLES = ['admin_actions', 'resource_images', 'resources', 'resources_fts', 'submissions'];
const STAGE3_TABLES = [
  'reviews', 'code_reviews', 'stacks', 'profiles', 'watches', 'feeds', 'discord_webhooks',
  'github_links', 'author_meta', 'accounts', 'role_grants', 'ops_scopes', 'entitlements',
  'cohorts', 'item_maintainers', 'petitions', 'did_moderation',
];
const NOW = '2026-12-20T00:00:00Z';

// A copy of the Worker project, so the harness and wrangler never share local state
// with the working tree or with the acceptance tests that stage .assets there.
function copyWorkerProject(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'worker-d1-'));
  for (const entry of ['wrangler.jsonc', 'src', 'migrations']) {
    cpSync(path.join(workerDir, entry), path.join(root, entry), { recursive: true });
  }
  mkdirSync(path.join(root, '.assets'));
  return root;
}

function wrangler(cwd: string, args: string[]): string {
  return execFileSync(process.execPath, [wranglerBin, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' },
  });
}

describe('given a fresh local D1 database, when wrangler applies the migrations', () => {
  let root: string;

  beforeAll(() => {
    root = copyWorkerProject();
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('then 0001_stage2.sql applies cleanly, and a second run has nothing to apply', () => {
    const args = ['d1', 'migrations', 'apply', 'DB', '--local', '--persist-to', path.join(root, 'state')];

    const first = wrangler(root, args);
    expect(first).toMatch(/0001_stage2\.sql\s*│\s*✅/);

    const second = wrangler(root, args);
    expect(second).toMatch(/No migrations to apply/);
    expect(second).not.toMatch(/0001_stage2\.sql/);
  });
});

interface Row {
  [column: string]: unknown;
}

describe('given the Worker test harness with the DB binding', () => {
  let root: string;
  let server: TestHarness;
  let db: D1Database;

  async function all(sql: string, ...params: unknown[]): Promise<Row[]> {
    return (await db.prepare(sql).bind(...params).all<Row>()).results;
  }

  async function run(sql: string, ...params: unknown[]): Promise<void> {
    await db.prepare(sql).bind(...params).run();
  }

  async function insertResource(overrides: Record<string, unknown> = {}): Promise<void> {
    const row: Record<string, unknown> = {
      id: 'res-1',
      subject_url: 'https://github.com/a/one',
      name: 'One',
      category: 'Ability System',
      category_slug: 'ability-system',
      source_type: 'github',
      updated_at: NOW,
      ...overrides,
    };
    const columns = Object.keys(row);
    await run(
      `INSERT INTO resources (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
      ...Object.values(row),
    );
  }

  async function insertSubmission(overrides: Record<string, unknown> = {}): Promise<void> {
    const row: Record<string, unknown> = {
      id: 'sub-1',
      name: 'One',
      description: 'A plugin',
      submitted_url: 'https://github.com/a/one/',
      subject_url: 'https://github.com/a/one',
      category: 'Ability System',
      status: 'opened',
      created_at: NOW,
      updated_at: NOW,
      ...overrides,
    };
    const columns = Object.keys(row);
    await run(
      `INSERT INTO submissions (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
      ...Object.values(row),
    );
  }

  async function insertImage(id: string, resourceId = 'res-1'): Promise<void> {
    await run(
      `INSERT INTO resource_images (id, resource_id, r2_key, alt_text, content_type, bytes, uploaded_by, created_at)
       VALUES (?, ?, ?, 'A screenshot', 'image/webp', 1024, 'admin@example.com', ?)`,
      id, resourceId, `images/${resourceId}/${id}.webp`, NOW,
    );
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

  describe('when the migrations are applied again', () => {
    it('then nothing is re-run and 0001_stage2.sql is recorded once', async () => {
      await server.getWorker<{ DB: D1Database }>().applyD1Migrations('DB');

      const applied = await all('SELECT name FROM d1_migrations');
      expect(applied.map((r) => r.name)).toEqual(['0001_stage2.sql']);
    });
  });

  describe('when the schema is inspected', () => {
    async function tableInfo(table: string) {
      const rows = await all(`PRAGMA table_info(${table})`);
      return rows.map((r) => [r.name, r.type, r.notnull, r.dflt_value, r.pk]);
    }

    it('then exactly the Stage 2 tables exist, and no Stage 3 table does', async () => {
      const rows = await all(
        `SELECT name FROM sqlite_master WHERE type = 'table'
         AND name NOT LIKE 'resources_fts_%' AND name NOT LIKE 'sqlite_%'
         AND name NOT IN ('d1_migrations', '_cf_KV', '_cf_METADATA') ORDER BY name`,
      );
      const names = rows.map((r) => r.name);
      expect(names).toEqual(STAGE2_TABLES);
      for (const table of STAGE3_TABLES) expect(names).not.toContain(table);
    });

    it('then resources has the §4 columns, types, defaults and keys', async () => {
      expect(await tableInfo('resources')).toEqual([
        ['id', 'TEXT', 0, null, 1],
        ['subject_url', 'TEXT', 1, null, 0],
        ['name', 'TEXT', 1, null, 0],
        ['category', 'TEXT', 1, null, 0],
        ['category_slug', 'TEXT', 1, null, 0],
        ['description', 'TEXT', 0, null, 0],
        ['source_type', 'TEXT', 1, null, 0],
        ['github_owner', 'TEXT', 0, null, 0],
        ['github_repo', 'TEXT', 0, null, 0],
        ['github_stars', 'INTEGER', 0, '0', 0],
        ['github_forks', 'INTEGER', 0, '0', 0],
        ['last_pushed_at', 'TEXT', 0, null, 0],
        ['repo_created_at', 'TEXT', 0, null, 0],
        ['is_archived', 'INTEGER', 0, '0', 0],
        ['license', 'TEXT', 0, null, 0],
        ['head_sha', 'TEXT', 0, null, 0],
        ['topics_json', 'TEXT', 0, null, 0],
        ['funding_links_json', 'TEXT', 0, null, 0],
        ['ue_versions_json', 'TEXT', 0, null, 0],
        ['uplugin_meta_json', 'TEXT', 0, null, 0],
        ['module_type', 'TEXT', 1, "'unknown'", 0],
        ['has_build_cs', 'INTEGER', 0, '0', 0],
        ['ai_review_summary', 'TEXT', 0, null, 0],
        ['readme_html_path', 'TEXT', 0, null, 0],
        ['enrichment_status', 'TEXT', 1, "'ok'", 0],
        ['updated_at', 'TEXT', 1, null, 0],
      ]);
    });

    it('then submissions has the §4 columns, types, defaults and keys', async () => {
      expect(await tableInfo('submissions')).toEqual([
        ['id', 'TEXT', 0, null, 1],
        ['submitter_did', 'TEXT', 0, null, 0],
        ['name', 'TEXT', 1, null, 0],
        ['description', 'TEXT', 1, null, 0],
        ['submitted_url', 'TEXT', 1, null, 0],
        ['subject_url', 'TEXT', 1, null, 0],
        ['category', 'TEXT', 1, null, 0],
        ['fork_pr_number', 'INTEGER', 0, null, 0],
        ['upstream_pr_number', 'INTEGER', 0, null, 0],
        ['status', 'TEXT', 1, null, 0],
        ['created_at', 'TEXT', 1, null, 0],
        ['updated_at', 'TEXT', 1, null, 0],
      ]);
    });

    it('then resource_images has the §4 columns, types, defaults and keys', async () => {
      expect(await tableInfo('resource_images')).toEqual([
        ['id', 'TEXT', 0, null, 1],
        ['resource_id', 'TEXT', 1, null, 0],
        ['r2_key', 'TEXT', 1, null, 0],
        ['alt_text', 'TEXT', 1, null, 0],
        ['sort_order', 'INTEGER', 1, '0', 0],
        ['width', 'INTEGER', 0, null, 0],
        ['height', 'INTEGER', 0, null, 0],
        ['content_type', 'TEXT', 1, null, 0],
        ['bytes', 'INTEGER', 1, null, 0],
        ['uploaded_by', 'TEXT', 1, null, 0],
        ['created_at', 'TEXT', 1, null, 0],
      ]);
    });

    it('then admin_actions has the §4 columns, types, defaults and keys', async () => {
      expect(await tableInfo('admin_actions')).toEqual([
        ['id', 'TEXT', 0, null, 1],
        ['actor_email', 'TEXT', 1, null, 0],
        ['action', 'TEXT', 1, null, 0],
        ['target_id', 'TEXT', 0, null, 0],
        ['detail_json', 'TEXT', 0, null, 0],
        ['created_at', 'TEXT', 1, null, 0],
      ]);
    });

    it('then resources_fts is an external-content FTS5 table over resources name and description', async () => {
      const [table] = await all(`SELECT sql FROM sqlite_master WHERE name = 'resources_fts'`);
      expect(String(table.sql).replace(/\s+/g, ' ')).toBe(
        "CREATE VIRTUAL TABLE resources_fts USING fts5( name, description, content='resources', content_rowid='rowid' )",
      );
      expect((await tableInfo('resources_fts')).map(([name]) => name)).toEqual(['name', 'description']);
    });

    it('then subject_url on resources and r2_key on resource_images are unique', async () => {
      const unique = async (table: string) => {
        const indexes = await all(`PRAGMA index_list(${table})`);
        const columns: unknown[] = [];
        for (const index of indexes.filter((i) => i.origin === 'u')) {
          columns.push(...(await all(`PRAGMA index_info(${String(index.name)})`)).map((c) => c.name));
        }
        return columns;
      };
      expect(await unique('resources')).toEqual(['subject_url']);
      expect(await unique('resource_images')).toEqual(['r2_key']);
    });

    it('then resource_images.resource_id references resources(id) with ON DELETE CASCADE', async () => {
      const keys = await all('PRAGMA foreign_key_list(resource_images)');
      expect(keys.map((k) => [k.table, k.from, k.to, k.on_delete])).toEqual([
        ['resources', 'resource_id', 'id', 'CASCADE'],
      ]);
    });

    it('then each Stage 2 index exists with its §4 columns, order, uniqueness and condition', async () => {
      const describeIndex = async (name: string) => {
        const [entry] = await all(`SELECT tbl_name, sql FROM sqlite_master WHERE type = 'index' AND name = ?`, name);
        const columns = (await all(`PRAGMA index_xinfo(${name})`))
          .filter((c) => c.key === 1)
          .map((c) => [c.name, c.desc]);
        return { table: entry?.tbl_name, columns, sql: String(entry?.sql).replace(/\s+/g, ' ') };
      };

      expect(await describeIndex('idx_submissions_pending_subject')).toEqual({
        table: 'submissions',
        columns: [['subject_url', 0]],
        sql: "CREATE UNIQUE INDEX idx_submissions_pending_subject ON submissions(subject_url) WHERE status IN ('opened', 'ci_passed')",
      });
      expect(await describeIndex('idx_submissions_fork_pr')).toEqual({
        table: 'submissions',
        columns: [['fork_pr_number', 0]],
        sql: 'CREATE INDEX idx_submissions_fork_pr ON submissions(fork_pr_number)',
      });
      expect(await describeIndex('idx_resource_images_resource')).toEqual({
        table: 'resource_images',
        columns: [['resource_id', 0], ['sort_order', 0]],
        sql: 'CREATE INDEX idx_resource_images_resource ON resource_images(resource_id, sort_order)',
      });
      expect(await describeIndex('idx_admin_actions_created')).toEqual({
        table: 'admin_actions',
        columns: [['created_at', 1]],
        sql: 'CREATE INDEX idx_admin_actions_created ON admin_actions(created_at DESC)',
      });
    });
  });

  describe('when a resource is inserted with only its required columns', () => {
    it('then the §4 defaults are filled in', async () => {
      await insertResource();

      const [row] = await all(
        `SELECT github_stars, github_forks, is_archived, module_type, has_build_cs, enrichment_status
         FROM resources WHERE id = 'res-1'`,
      );
      expect(row).toEqual({
        github_stars: 0,
        github_forks: 0,
        is_archived: 0,
        module_type: 'unknown',
        has_build_cs: 0,
        enrichment_status: 'ok',
      });
    });
  });

  describe('when a value outside a CHECK list is inserted', () => {
    it.each([
      ['source_type', 'gitlab'],
      ['module_type', 'plugin'],
      ['enrichment_status', 'pending'],
    ])('then resources.%s = %s is rejected', async (column, value) => {
      await expect(insertResource({ [column]: value })).rejects.toThrow(/CHECK constraint failed/);
    });

    it('then submissions.status = closed is rejected', async () => {
      await expect(insertSubmission({ status: 'closed' })).rejects.toThrow(/CHECK constraint failed/);
    });
  });

  describe('when every value in a CHECK list is inserted', () => {
    it('then each is accepted', async () => {
      let n = 0;
      const next = () => ({ id: `res-${++n}`, subject_url: `https://example.com/${n}` });
      for (const source_type of ['github', 'external']) await insertResource({ ...next(), source_type });
      for (const module_type of ['runtime', 'editor', 'both', 'unknown']) await insertResource({ ...next(), module_type });
      for (const enrichment_status of ['ok', 'rate_limited', 'not_found', 'error']) {
        await insertResource({ ...next(), enrichment_status });
      }
      for (const status of ['opened', 'ci_passed', 'merged', 'upstream_pr', 'rejected']) {
        await insertSubmission({ id: `sub-${status}`, subject_url: `https://example.com/${status}`, status });
      }

      expect((await all('SELECT COUNT(*) AS n FROM resources'))[0].n).toBe(10);
      expect((await all('SELECT COUNT(*) AS n FROM submissions'))[0].n).toBe(5);
    });
  });

  describe('given a pending submission for a subject_url', () => {
    it.each(['opened', 'ci_passed'])('when it is %s, then a second pending one for the same URL is rejected', async (status) => {
      await insertSubmission({ status });

      await expect(insertSubmission({ id: 'sub-2', status: 'opened' })).rejects.toThrow(/UNIQUE constraint failed/);
      await expect(insertSubmission({ id: 'sub-3', status: 'ci_passed' })).rejects.toThrow(/UNIQUE constraint failed/);
    });

    it.each(['merged', 'rejected'])('when it becomes %s, then a new pending one for the same URL is accepted', async (status) => {
      await insertSubmission();
      await run(`UPDATE submissions SET status = ? WHERE id = 'sub-1'`, status);

      await insertSubmission({ id: 'sub-2', status: 'opened' });

      expect((await all('SELECT id FROM submissions ORDER BY id')).map((r) => r.id)).toEqual(['sub-1', 'sub-2']);
    });
  });

  describe('given a resource with images', () => {
    beforeEach(async () => {
      await insertResource();
      await insertResource({ id: 'res-2', subject_url: 'https://github.com/a/two' });
      await insertImage('img-1');
      await insertImage('img-2');
      await insertImage('img-3', 'res-2');
    });

    it('when the resource row is deleted, then its resource_images rows are deleted', async () => {
      await run(`DELETE FROM resources WHERE id = 'res-1'`);

      expect((await all('SELECT id FROM resource_images ORDER BY id')).map((r) => r.id)).toEqual(['img-3']);
    });

    it('when the resource row is upserted, then its images are kept', async () => {
      await run(
        `INSERT INTO resources (id, subject_url, name, category, category_slug, source_type, github_stars, updated_at)
         VALUES ('res-1', 'https://github.com/a/one', 'One Renamed', 'Ability System', 'ability-system', 'github', 42, ?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, github_stars = excluded.github_stars,
           updated_at = excluded.updated_at`,
        NOW,
      );

      expect((await all(`SELECT name, github_stars FROM resources WHERE id = 'res-1'`))[0]).toEqual({
        name: 'One Renamed',
        github_stars: 42,
      });
      expect((await all('SELECT id FROM resource_images ORDER BY id')).map((r) => r.id)).toEqual([
        'img-1', 'img-2', 'img-3',
      ]);
    });

    it('when an image names a resource that does not exist, then it is rejected', async () => {
      await expect(insertImage('img-9', 'no-such-resource')).rejects.toThrow(/FOREIGN KEY constraint failed/);
    });
  });

  describe('given resources inserted and resources_fts rebuilt', () => {
    beforeEach(async () => {
      await insertResource({ id: 'gas', name: 'Gameplay Ability Helper', description: 'Utilities for attributes' });
      await insertResource({
        id: 'voxel', subject_url: 'https://github.com/a/voxel', name: 'Voxel Terrain', description: 'Procedural landscapes',
      });
      await insertResource({
        id: 'ink', subject_url: 'https://github.com/a/ink', name: 'Ink Dialogue', description: null,
      });
      await run(`INSERT INTO resources_fts(resources_fts) VALUES ('rebuild')`);
    });

    async function search(query: string): Promise<unknown[]> {
      const rows = await all(
        `SELECT r.id FROM resources_fts JOIN resources r ON r.rowid = resources_fts.rowid
         WHERE resources_fts MATCH ? ORDER BY r.id`,
        query,
      );
      return rows.map((r) => r.id);
    }

    it('when searching a word in a name, then the matching resource is found', async () => {
      expect(await search('voxel')).toEqual(['voxel']);
      expect(await search('dialogue')).toEqual(['ink']);
    });

    it('when searching a word in a description, then the matching resource is found', async () => {
      expect(await search('landscapes')).toEqual(['voxel']);
      expect(await search('attributes')).toEqual(['gas']);
    });

    it('when searching a word in no row, then nothing is found', async () => {
      expect(await search('networking')).toEqual([]);
    });
  });
});
