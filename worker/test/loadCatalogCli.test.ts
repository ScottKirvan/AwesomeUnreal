import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const workerDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wranglerBin = path.join(workerDir, 'node_modules/wrangler/bin/wrangler.js');
const loaderScript = path.join(workerDir, 'scripts/load-catalog.mjs');
// npm run load-catalog runs the loader with tsx, since it imports the app's TypeScript.
const tsxCli = path.join(workerDir, 'node_modules/tsx/dist/cli.mjs');
// The bucket_name of the BUCKET binding in wrangler.jsonc.
const BUCKET = 'awesome-unreal-images';
// The same binding's bucket_name in the staging environment.
const STAGING_BUCKET = 'awesome-unreal-images-staging';
const NOW = '2026-12-20T00:00:00Z';
const env = { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' };

function record(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id, subjectUrl: `https://github.com/a/${id}`, name: id, category: 'Ability System', categorySlug: 'ability-system',
    description: `About ${id}`, sourceType: 'github', githubStars: 1, githubForks: 0, lastPushedAt: null,
    repoCreatedAt: null, isArchived: false, license: null, headSha: null, topics: [], fundingLinks: [], ueVersions: [],
    upluginMeta: null, moduleType: 'unknown', hasBuildCs: false, aiReviewSummary: { status: 'stub', summary: null },
    readmeHtmlPath: null, updatedAt: NOW, ...overrides,
  };
}

describe('given the load-catalog script, a migrated local D1 database and a local R2 bucket', () => {
  let root: string;
  let state: string;

  function wrangler(args: string[]): string {
    return execFileSync(process.execPath, [wranglerBin, ...args], { cwd: root, encoding: 'utf8', env });
  }

  function query(sql: string): Record<string, unknown>[] {
    const out = wrangler(['d1', 'execute', 'DB', '--local', '--persist-to', state, '--json', '--command', sql]);
    return JSON.parse(out)[0].results;
  }

  function writeCatalog(name: string, resources: unknown[]): string {
    const file = path.join(root, name);
    writeFileSync(file, JSON.stringify({ generatedAt: NOW, sourceRepo: 'x', totalCount: resources.length, categories: [], resources }));
    return file;
  }

  function load(args: string[]) {
    return spawnSync(process.execPath, [tsxCli, loaderScript, ...args], { cwd: root, encoding: 'utf8', env });
  }

  function loadLocal(catalogFile: string) {
    return load(['--local', '--persist-to', state, '--catalog', catalogFile]);
  }

  function objectExists(key: string): boolean {
    const result = spawnSync(
      process.execPath,
      [wranglerBin, 'r2', 'object', 'get', `${BUCKET}/${key}`, '--local', '--persist-to', state, '--pipe'],
      { cwd: root, encoding: 'utf8', env },
    );
    return result.status === 0;
  }

  function putObject(key: string): void {
    const file = path.join(root, 'image.webp');
    writeFileSync(file, 'not really a webp');
    wrangler(['r2', 'object', 'put', `${BUCKET}/${key}`, '--local', '--persist-to', state, '--file', file]);
  }

  function addImage(id: string, resourceId: string): string {
    const key = `images/${resourceId}/${id}.webp`;
    query(
      `INSERT INTO resource_images (id, resource_id, r2_key, alt_text, content_type, bytes, uploaded_by, created_at)
       VALUES ('${id}', '${resourceId}', '${key}', 'Shot', 'image/webp', 17, 'admin@example.com', '${NOW}')`,
    );
    putObject(key);
    return key;
  }

  function records(): Record<string, unknown>[] {
    return query('SELECT id, record_json FROM resources ORDER BY id');
  }

  beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), 'worker-load-cli-'));
    for (const entry of ['wrangler.jsonc', 'src', 'migrations']) {
      cpSync(path.join(workerDir, entry), path.join(root, entry), { recursive: true });
    }
    mkdirSync(path.join(root, '.assets'));
    state = path.join(root, 'state');
    wrangler(['d1', 'migrations', 'apply', 'DB', '--local', '--persist-to', state]);
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('when run without exactly one of --local and --remote, then it fails without touching anything', () => {
    const catalogFile = writeCatalog('args.json', [record('keep')]);
    const neither = load(['--catalog', catalogFile]);
    const both = load(['--local', '--remote', '--catalog', catalogFile]);
    const bucketFlag = load(['--local', '--persist-to', state, '--bucket', 'other', '--catalog', catalogFile]);
    for (const result of [neither, both]) {
      expect(result.status).not.toBe(0);
      expect(result.stderr).toMatch(/exactly one of --local or --remote/);
    }
    expect(bucketFlag.status).not.toBe(0);
    expect(bucketFlag.stderr).toMatch(/Unknown option '--bucket'/);
    expect(records()).toEqual([]);
  });

  it('when it loads, reloads, changes, removes and fails, then the database and bucket follow the catalog', () => {
    const first = [record('keep'), record('gone'), record('staged', { isStaging: true })];
    const loaded = loadLocal(writeCatalog('first.json', first));
    expect(loaded.stderr).toBe('');
    expect(loaded.status).toBe(0);
    expect(loaded.stdout).toMatch(/3 inserted, 0 updated, 0 reordered, 0 deleted, 0 R2 objects deleted/);
    expect(records()).toEqual(
      [...first].sort((a, b) => a.id.localeCompare(b.id)).map((r) => ({ id: r.id, record_json: JSON.stringify(r) })),
    );

    const reloaded = loadLocal(writeCatalog('first-again.json', first));
    expect(reloaded.status).toBe(0);
    expect(reloaded.stdout).toMatch(/0 inserted, 0 updated, 0 reordered, 0 deleted, 0 R2 objects deleted, rows written: 0/);

    const goneKeys = [addImage('g1', 'gone'), addImage('g2', 'gone')];
    const keepKey = addImage('k1', 'keep');
    const second = [record('keep', { description: 'Now with voxels' }), record('staged', { isStaging: true })];
    const changed = loadLocal(writeCatalog('second.json', second));
    expect(changed.status).toBe(0);
    expect(changed.stdout).toMatch(/0 inserted, 1 updated, 0 reordered, 1 deleted, 2 R2 objects deleted/);
    expect(records().map((r) => r.id)).toEqual(['keep', 'staged']);
    expect(query('SELECT id FROM resource_images')).toEqual([{ id: 'k1' }]);
    for (const key of goneKeys) expect(objectExists(key)).toBe(false);
    expect(objectExists(keepKey)).toBe(true);
    expect(query('SELECT r2_key FROM r2_pending_deletes')).toEqual([]);

    // A key left queued by a run that stopped after deleting its object.
    const goneAlready = 'images/old/missing.webp';
    expect(objectExists(goneAlready)).toBe(false);
    query(`INSERT INTO r2_pending_deletes (r2_key, queued_at) VALUES ('${goneAlready}', '${NOW}')`);
    const drained = loadLocal(writeCatalog('second-again.json', second));
    expect(drained.stderr).toBe('');
    expect(drained.status).toBe(0);
    expect(drained.stdout).toMatch(/0 inserted, 0 updated, 0 reordered, 0 deleted, 1 R2 objects deleted/);
    expect(query('SELECT r2_key FROM r2_pending_deletes')).toEqual([]);
    expect(objectExists(keepKey)).toBe(true);
    expect(
      query(`SELECT r.id FROM resources_fts JOIN resources r ON r.rowid = resources_fts.rowid WHERE resources_fts MATCH 'voxels'`),
    ).toEqual([{ id: 'keep' }]);

    const before = records();
    const broken = [...second.map((r) => ({ ...r, name: 'Changed' })), record('bad', { moduleType: 'nope' })];
    const failed = loadLocal(writeCatalog('broken.json', broken));
    expect(failed.status).not.toBe(0);
    expect(failed.stderr).toMatch(/CHECK constraint/);
    expect(records()).toEqual(before);
  }, 300_000);

  it('when it loads catalog.json, then it stores the records as the site shows them, UE versions normalized', () => {
    const loaded = loadLocal(writeCatalog('site.json', [record('shown', { ueVersions: ['5.07', 'ue5'] })]));
    expect(loaded.stderr).toBe('');
    expect(loaded.status).toBe(0);
    const [row] = query(`SELECT record_json FROM resources WHERE id = 'shown'`);
    expect(JSON.parse(String(row.record_json)).ueVersions).toEqual(['5.7', 'UE5']);
  });

  it('given --env staging, then it loads the staging database and deletes from the staging bucket, and production is untouched', () => {
    const staging = ['--env', 'staging'];
    const stagingQuery = (sql: string): Record<string, unknown>[] =>
      JSON.parse(wrangler(['d1', 'execute', 'DB', '--local', '--persist-to', state, ...staging, '--json', '--command', sql]))[0]
        .results;
    const exists = (bucket: string, key: string) =>
      spawnSync(process.execPath, [wranglerBin, 'r2', 'object', 'get', `${bucket}/${key}`, '--local', '--persist-to', state, '--pipe'], {
        cwd: root,
        encoding: 'utf8',
        env,
      }).status === 0;
    wrangler(['d1', 'migrations', 'apply', 'DB', '--local', '--persist-to', state, ...staging]);
    const productionBefore = records();

    const loaded = load(['--local', '--persist-to', state, ...staging, '--catalog', writeCatalog('staging-first.json', [record('stg-keep'), record('stg-gone')])]);
    expect(loaded.stderr).toBe('');
    expect(loaded.status).toBe(0);
    expect(loaded.stdout).toMatch(/2 inserted/);
    expect(loaded.stdout).toContain('--env staging');
    expect(stagingQuery('SELECT id FROM resources ORDER BY id')).toEqual([{ id: 'stg-gone' }, { id: 'stg-keep' }]);

    const key = 'images/stg-gone/s1.webp';
    stagingQuery(
      `INSERT INTO resource_images (id, resource_id, r2_key, alt_text, content_type, bytes, uploaded_by, created_at)
       VALUES ('s1', 'stg-gone', '${key}', 'Shot', 'image/webp', 17, 'admin@example.com', '${NOW}')`,
    );
    const file = path.join(root, 'staging-image.webp');
    writeFileSync(file, 'not really a webp');
    for (const bucket of [STAGING_BUCKET, BUCKET]) {
      wrangler(['r2', 'object', 'put', `${bucket}/${key}`, '--local', '--persist-to', state, '--file', file]);
    }

    const removed = load(['--local', '--persist-to', state, ...staging, '--catalog', writeCatalog('staging-second.json', [record('stg-keep')])]);
    expect(removed.stderr).toBe('');
    expect(removed.status).toBe(0);
    expect(removed.stdout).toMatch(/1 deleted, 1 R2 objects deleted/);
    expect(exists(STAGING_BUCKET, key)).toBe(false);
    expect(exists(BUCKET, key)).toBe(true);
    expect(records()).toEqual(productionBefore);
  }, 300_000);

  it('given an --env the wrangler config does not define, then it fails without touching anything', () => {
    const before = records();
    const result = load(['--local', '--persist-to', state, '--env', 'nope', '--catalog', writeCatalog('nope.json', [record('nope')])]);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/nope/);
    expect(records()).toEqual(before);
  });
  it("when it loads, then the DEVmeter history ranks as of the catalog's generatedAt, as the site's pages do, and is stamped with the load time", () => {
    // At NOW alice's fresh push puts her ahead; days later her recency has faded and bob leads.
    const catalogFile = writeCatalog('ranks.json', [
      record('alice-tool', { githubOwner: 'alice', githubStars: 0, defaultBranchCommittedAt: NOW }),
      record('bob-tool', { githubOwner: 'bob', githubStars: 3 }),
    ]);
    const before = Date.now();
    const loaded = loadLocal(catalogFile);
    expect(loaded.stderr).toBe('');
    expect(loaded.status).toBe(0);
    const rows = query(
      `SELECT owner_slug, dev_rank, recorded_at FROM devrank_history WHERE owner_slug IN ('alice', 'bob') ORDER BY owner_slug`,
    );
    expect(rows.map((r) => [r.owner_slug, r.dev_rank])).toEqual([
      ['alice', 1],
      ['bob', 2],
    ]);
    for (const r of rows) expect(Number(r.recorded_at)).toBeGreaterThanOrEqual(before);
  }, 120_000);
});
