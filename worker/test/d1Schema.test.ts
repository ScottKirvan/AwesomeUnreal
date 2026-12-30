import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { D1Database } from '@cloudflare/workers-types';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestHarness, type TestHarness } from 'wrangler';
import { catalogSearchFields } from '../../app/src/lib/catalogSearch.js';
import type { CatalogOutput, CatalogResource } from '../../app/src/lib/types.js';
import { copyWorkerProject } from './workerProject.js';

const workerDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wranglerBin = path.join(workerDir, 'node_modules/wrangler/bin/wrangler.js');

const STAGE2_TABLES = ['admin_actions', 'cache_generation', 'r2_pending_deletes', 'resource_images', 'resources', 'resources_fts', 'submissions'];
const STAGE3_AUTH_TABLES = ['accounts', 'oauth_sessions', 'oauth_state'];
const STAGE3_TABLES = [
  'reviews', 'stacks', 'profiles', 'watches', 'feeds', 'discord_webhooks',
  'github_links', 'author_meta', 'role_grants', 'ops_scopes', 'entitlements',
  'cohorts', 'item_maintainers', 'petitions', 'did_moderation', 'devrank_history',
  'plugin_rank_history', 'feed_votes', 'feed_impressions',
  'user_activity_days', 'api_keys',
  'plugin_help_requests', 'code_review_runs',
];
const ALL_TABLES = [...STAGE2_TABLES, ...STAGE3_AUTH_TABLES, ...STAGE3_TABLES].sort();
const NOW = '2026-12-20T00:00:00Z';
const MIGRATIONS = readdirSync(path.join(workerDir, 'migrations')).filter((f) => f.endsWith('.sql')).sort();
const SUBMISSION_STATUSES = [
  'received', 'autoqa', 'autoqa_failed', 'published', 'held', 'handed_off', 'pr_opened', 'merged', 'pr_rejected', 'upstream_pr', 'unpublished',
];

// Every CatalogResource field the catalog writes today, with a non-default value.
const FULL_RECORD = {
  id: 'res-1',
  subjectUrl: 'https://github.com/a/one',
  name: 'One',
  category: 'Ability System',
  categorySlug: 'ability-system',
  categoryGroup: 'Plugins',
  categoryGroupSlug: 'plugins',
  description: 'Gameplay ability helpers',
  sourceType: 'github',
  githubOwner: 'a',
  githubRepo: 'one',
  isStaging: true,
  githubStars: 120,
  starsLastYear: 35,
  githubForks: 7,
  lastPushedAt: '2026-11-01T10:00:00Z',
  defaultBranchCommittedAt: '2026-10-30T09:00:00Z',
  repoCreatedAt: '2019-04-02T08:00:00Z',
  isArchived: true,
  license: 'MIT',
  headSha: '49c0c4509024b915e2abcafd08b2cbba78c1bb17',
  topics: ['gameplay-ability-system', 'unreal-engine'],
  fundingLinks: [{ platform: 'github', url: 'https://github.com/sponsors/a' }],
  latestRelease: { tagName: 'v1.2.0', name: 'One 1.2', publishedAt: '2026-09-01T00:00:00Z', url: 'https://github.com/a/one/releases/tag/v1.2.0' },
  memberProfile: {
    login: 'a', name: 'A. Author', bio: null, company: null, location: 'Somewhere', websiteUrl: null,
    avatarUrl: 'https://avatars.githubusercontent.com/u/1', socialAccounts: [{ provider: 'MASTODON', displayName: '@a', url: 'https://example.social/@a' }],
    hasSponsorsListing: true,
  },
  contributors: [{ login: 'a', avatarUrl: null, contributions: 40 }, { login: 'bot[bot]', contributions: 3, isBot: true }],
  ueVersions: ['UE5', '5.7'],
  upluginMeta: {
    friendlyName: 'One', versionName: '1.2', engineVersion: '5.7.0', isBetaVersion: false,
    modules: [{ name: 'One', type: 'Runtime' }, { name: 'OneEditor', type: 'Editor' }],
    plugins: ['GameplayAbilities'], supportedTargetPlatforms: ['Win64'], hasPrebuiltBinaries: false, upluginPath: 'One.uplugin',
  },
  moduleType: 'both',
  hasBuildCs: true,
  aiReviewSummary: { status: 'stub', commitSha: '49c0c4509024b915e2abcafd08b2cbba78c1bb17', summary: null },
  readmeHtmlPath: 'readmes/res-1.html',
  imageUrl: 'https://raw.githubusercontent.com/a/one/main/shot.png',
  updatedAt: NOW,
  enrichmentStatus: 'rate_limited',
  isFork: true,
  forkParent: 'upstream/one',
  reviewSignals: [{ code: 'fork-repo', label: 'Fork', evidence: 'Forked from upstream/one' }],
  codeReview: {
    scope: 'tree', evaluatedAt: NOW, branch: 'main', overallScore: 82.5,
    slopWarning: { detected: false, label: 'None', summary: '', triggers: [] },
    buckets: [{
      id: 'safety', label: 'Safety', score: 90,
      findings: [{ bucket: 'safety', severity: 'warn', rule: 'no-raw-new', message: 'Raw new', evidence: 'One.cpp:12', penalty: 5, earnedPoints: 5, maxPoints: 10 }],
    }],
  },
  curation: {
    status: 'flagged', kind: 'external-service', flags: ['external-service'], dependencyName: 'Svc', note: 'Needs an account',
    reviewedAt: NOW, fields: { license: null, topics: ['x'], isArchived: false },
  },
} satisfies CatalogResource;

// The columns derived from FULL_RECORD, as the Stage 2 API reads them.
const FULL_RECORD_COLUMNS = {
  id: 'res-1',
  subject_url: 'https://github.com/a/one',
  name: 'One',
  description: 'Gameplay ability helpers',
  topics_json: '["gameplay-ability-system","unreal-engine"]',
  category: 'Ability System',
  category_slug: 'ability-system',
  category_group: 'Plugins',
  category_group_slug: 'plugins',
  source_type: 'github',
  author: 'a',
  ue_versions_json: '["UE5","5.7"]',
  license: 'MIT',
  module_type: 'both',
  is_staging: 1,
  is_fork: 1,
  is_archived: 1,
  github_stars: 120,
  github_forks: 7,
  is_sponsorable: 1,
  stars_last_year: 35,
  last_pushed_at: '2026-11-01T10:00:00Z',
  default_branch_committed_at: '2026-10-30T09:00:00Z',
  repo_created_at: '2019-04-02T08:00:00Z',
  enrichment_status: 'rate_limited',
  curation_status: 'flagged',
  updated_at: NOW,
  search_name: 'one',
  search_desc: 'gameplay ability helpers',
  search_owner: 'a',
  search_author: 'a',
  search_contributors: 'a',
  search_topics: 'gameplay-ability-system,unreal-engine',
  search_category: 'ability system',
  search_category_group: 'plugins',
};
const DERIVED_COLUMNS = Object.keys(FULL_RECORD_COLUMNS).filter((c) => c !== 'id');

// The smallest record the CatalogResource type allows: every optional field absent.
function minimalRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const required: CatalogResource = {
    id: 'res-1',
    subjectUrl: 'https://github.com/a/one',
    name: 'One',
    category: 'Ability System',
    categorySlug: 'ability-system',
    description: 'A plugin',
    sourceType: 'github',
    githubStars: 0,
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
  };
  return { ...required, ...overrides };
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
  let workerRoot: string;

  beforeAll(() => {
    ({ root, workerRoot } = copyWorkerProject('worker-d1-'));
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('then every migration applies cleanly, and a second run has nothing to apply', () => {
    const args = ['d1', 'migrations', 'apply', 'DB', '--local', '--persist-to', path.join(root, 'state')];

    const first = wrangler(workerRoot, args);
    for (const file of MIGRATIONS) expect(first).toMatch(new RegExp(`${file.replace('.', '\\.')}\\s*│\\s*✅`));

    const second = wrangler(workerRoot, args);
    expect(second).toMatch(/No migrations to apply/);
    for (const file of MIGRATIONS) expect(second).not.toContain(file);
  });
});

// Production and staging already ran 0001 when 0003 was written, so the later migrations
// must apply on top of it, keeping any submission rows.
describe('given a local D1 database that ran only 0001_stage2.sql and holds submissions, when wrangler applies the later migrations', () => {
  let root: string;
  let workerRoot: string;
  let rows: Row[];
  const OLD_ROWS: [string, string][] = [
    ['sub-opened', 'opened'], ['sub-ci', 'ci_passed'], ['sub-merged', 'merged'], ['sub-upstream', 'upstream_pr'], ['sub-rejected', 'rejected'],
  ];

  beforeAll(() => {
    ({ root, workerRoot } = copyWorkerProject('worker-d1-upgrade-'));
    const later = path.join(root, 'later-migrations');
    mkdirSync(later);
    for (const file of MIGRATIONS.slice(1)) renameSync(path.join(workerRoot, 'migrations', file), path.join(later, file));
    const state = ['--local', '--persist-to', path.join(root, 'state')];
    wrangler(workerRoot, ['d1', 'migrations', 'apply', 'DB', ...state]);
    const values = OLD_ROWS.map(([id, status], n) =>
      `('${id}', NULL, 'Name ${n}', 'Desc ${n}', 'https://github.com/a/${n}/', 'https://github.com/a/${n}', 'Editor', ${n + 1}, NULL, '${status}', '${NOW}', '${NOW}')`);
    wrangler(workerRoot, ['d1', 'execute', 'DB', ...state, '--command', `INSERT INTO submissions VALUES ${values.join(', ')}`]);
    for (const file of MIGRATIONS.slice(1)) renameSync(path.join(later, file), path.join(workerRoot, 'migrations', file));
    wrangler(workerRoot, ['d1', 'migrations', 'apply', 'DB', ...state]);
    const out = wrangler(workerRoot, ['d1', 'execute', 'DB', ...state, '--json', '--command', 'SELECT * FROM submissions ORDER BY id']);
    rows = (JSON.parse(out) as { results: Row[] }[])[0].results;
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('then every row is kept, with its status mapped onto the pipeline statuses', () => {
    expect(rows.map((r) => [r.id, r.status])).toEqual([
      ['sub-ci', 'pr_opened'], ['sub-merged', 'merged'], ['sub-opened', 'pr_opened'], ['sub-rejected', 'pr_rejected'], ['sub-upstream', 'upstream_pr'],
    ]);
  });

  it('then the other columns are copied unchanged and the new ones are empty', () => {
    expect(rows.find((r) => r.id === 'sub-merged')).toEqual({
      id: 'sub-merged', submitter_did: null, name: 'Name 2', name_source: 'submitter', description: 'Desc 2', submitted_url: 'https://github.com/a/2/',
      subject_url: 'https://github.com/a/2', subject_key: 'https://github.com/a/2', category: 'Editor', status: 'merged', status_detail: null, autoqa_run_id: null,
      autoqa_json: null, resource_id: null, fork_pr_number: 3, upstream_pr_number: null, created_at: NOW, updated_at: NOW,
    });
  });
});

// Production and staging ran 0001–0003 when 0004 was written: every pipeline column is
// copied, and each earlier name counts as typed by its submitter.
describe('given a local D1 database that ran 0001 to 0003 and holds pipeline submissions, when wrangler applies 0004', () => {
  let root: string;
  let rows: Row[];

  beforeAll(() => {
    let workerRoot: string;
    ({ root, workerRoot } = copyWorkerProject('worker-d1-upgrade-0004-'));
    const later = path.join(root, 'later-migrations');
    mkdirSync(later);
    const pending = MIGRATIONS.filter((file) => file >= '0004');
    for (const file of pending) renameSync(path.join(workerRoot, 'migrations', file), path.join(later, file));
    const state = ['--local', '--persist-to', path.join(root, 'state')];
    wrangler(workerRoot, ['d1', 'migrations', 'apply', 'DB', ...state]);
    wrangler(workerRoot, ['d1', 'execute', 'DB', ...state, '--command',
      `INSERT INTO submissions (id, name, description, submitted_url, subject_url, category, status, status_detail, autoqa_run_id, resource_id, fork_pr_number, upstream_pr_number, created_at, updated_at)
       VALUES ('sub-held', 'Held', 'Desc', 'https://github.com/a/held/', 'https://github.com/a/held', 'Editor', 'held', 'unsafe', 42, 'res-held', 7, 8, '${NOW}', '${NOW}'),
              ('sub-new', 'New', 'Desc', 'https://example.com/new', 'https://example.com/new', 'Editor', 'received', NULL, NULL, NULL, NULL, NULL, '${NOW}', '${NOW}')`]);
    for (const file of pending) renameSync(path.join(later, file), path.join(workerRoot, 'migrations', file));
    const applied = wrangler(workerRoot, ['d1', 'migrations', 'apply', 'DB', ...state]);
    expect(applied).toMatch(/0004_submission_name_source\.sql\s*│\s*✅/);
    const out = wrangler(workerRoot, ['d1', 'execute', 'DB', ...state, '--json', '--command', 'SELECT * FROM submissions ORDER BY id']);
    rows = (JSON.parse(out) as { results: Row[] }[])[0].results;
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('then every row and column is kept, and each name is marked as typed by the submitter', () => {
    expect(rows).toEqual([
      {
        id: 'sub-held', submitter_did: null, name: 'Held', name_source: 'submitter', description: 'Desc', submitted_url: 'https://github.com/a/held/',
        subject_url: 'https://github.com/a/held', subject_key: 'https://github.com/a/held', category: 'Editor', status: 'held', status_detail: 'unsafe',
        autoqa_run_id: 42, autoqa_json: null, resource_id: 'res-held', fork_pr_number: 7, upstream_pr_number: 8, created_at: NOW, updated_at: NOW,
      },
      {
        id: 'sub-new', submitter_did: null, name: 'New', name_source: 'submitter', description: 'Desc', submitted_url: 'https://example.com/new',
        subject_url: 'https://example.com/new', subject_key: 'https://example.com/new', category: 'Editor', status: 'received', status_detail: null,
        autoqa_run_id: null, autoqa_json: null, resource_id: null, fork_pr_number: null, upstream_pr_number: null, created_at: NOW, updated_at: NOW,
      },
    ]);
  });
});

// 0007 applies on top of 0001–0006, and production already holds a received submission:
// every row and column is copied, and autoqa_json starts empty.
describe('given a local D1 database that ran 0001 to 0006 and holds submissions, when wrangler applies 0007', () => {
  let root: string;
  let rows: Row[];

  beforeAll(() => {
    let workerRoot: string;
    ({ root, workerRoot } = copyWorkerProject('worker-d1-upgrade-0007-'));
    const later = path.join(root, 'later-migrations');
    mkdirSync(later);
    const pending = MIGRATIONS.filter((file) => file >= '0007');
    for (const file of pending) renameSync(path.join(workerRoot, 'migrations', file), path.join(later, file));
    const state = ['--local', '--persist-to', path.join(root, 'state')];
    wrangler(workerRoot, ['d1', 'migrations', 'apply', 'DB', ...state]);
    wrangler(workerRoot, ['d1', 'execute', 'DB', ...state, '--command',
      `INSERT INTO submissions (id, name, name_source, description, submitted_url, subject_url, category, status, status_detail, autoqa_run_id, resource_id, fork_pr_number, upstream_pr_number, created_at, updated_at)
       VALUES ('sub-received', 'Repo', 'github', 'Desc', 'https://github.com/a/Repo/', 'https://github.com/a/Repo', 'Editor', 'received', NULL, NULL, NULL, NULL, NULL, '${NOW}', '${NOW}'),
              ('sub-merged', 'Tool', 'submitter', 'Desc', 'https://example.com/tool', 'https://example.com/tool', 'Editor', 'merged', 'note', 3, 'res-tool', 4, 5, '${NOW}', '${NOW}')`]);
    for (const file of pending) renameSync(path.join(later, file), path.join(workerRoot, 'migrations', file));
    const applied = wrangler(workerRoot, ['d1', 'migrations', 'apply', 'DB', ...state]);
    expect(applied).toMatch(/0007_submission_autoqa\.sql\s*│\s*✅/);
    const out = wrangler(workerRoot, ['d1', 'execute', 'DB', ...state, '--json', '--command', 'SELECT * FROM submissions ORDER BY id']);
    rows = (JSON.parse(out) as { results: Row[] }[])[0].results;
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('then every row and column is kept, with no autoQA outcome yet', () => {
    expect(rows).toEqual([
      {
        id: 'sub-merged', submitter_did: null, name: 'Tool', name_source: 'submitter', description: 'Desc', submitted_url: 'https://example.com/tool',
        subject_url: 'https://example.com/tool', subject_key: 'https://example.com/tool', category: 'Editor', status: 'merged', status_detail: 'note',
        autoqa_run_id: 3, autoqa_json: null, resource_id: 'res-tool', fork_pr_number: 4, upstream_pr_number: 5, created_at: NOW, updated_at: NOW,
      },
      {
        id: 'sub-received', submitter_did: null, name: 'Repo', name_source: 'github', description: 'Desc', submitted_url: 'https://github.com/a/Repo/',
        subject_url: 'https://github.com/a/Repo', subject_key: 'https://github.com/a/repo', category: 'Editor', status: 'received', status_detail: null,
        autoqa_run_id: null, autoqa_json: null, resource_id: null, fork_pr_number: null, upstream_pr_number: null, created_at: NOW, updated_at: NOW,
      },
    ]);
  });
});

// 0009 rebuilds admin_actions to name the actor by account DID. Nothing before it ever wrote
// the table, so it must be empty; a row it can't attribute to an account stops the migration
// instead of being dropped or given a made-up DID.
describe('given a local D1 database that ran 0001 to 0008, when wrangler applies 0009', () => {
  let root: string;
  let workerRoot: string;
  let later: string;
  const state = () => ['--local', '--persist-to', path.join(root, 'state')];

  beforeEach(() => {
    ({ root, workerRoot } = copyWorkerProject('worker-d1-upgrade-0009-'));
    later = path.join(root, 'later-migrations');
    mkdirSync(later);
    for (const file of MIGRATIONS.filter((f) => f >= '0009')) renameSync(path.join(workerRoot, 'migrations', file), path.join(later, file));
    wrangler(workerRoot, ['d1', 'migrations', 'apply', 'DB', ...state()]);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  const restoreLater = () => {
    for (const file of readdirSync(later)) renameSync(path.join(later, file), path.join(workerRoot, 'migrations', file));
  };

  it('then an empty admin_actions is rebuilt with actor_did and actor_handle, and its index', () => {
    restoreLater();
    const applied = wrangler(workerRoot, ['d1', 'migrations', 'apply', 'DB', ...state()]);
    expect(applied).toMatch(/0009_admin_actions_actor\.sql\s*│\s*✅/);
    const out = wrangler(workerRoot, ['d1', 'execute', 'DB', ...state(), '--json', '--command',
      "SELECT name FROM pragma_table_info('admin_actions') UNION ALL SELECT name FROM sqlite_master WHERE tbl_name = 'admin_actions' AND type = 'index' AND sql IS NOT NULL"]);
    expect((JSON.parse(out) as { results: Row[] }[])[0].results.map((r) => r.name)).toEqual([
      'id', 'actor_did', 'actor_handle', 'action', 'target_id', 'detail_json', 'created_at', 'idx_admin_actions_created',
    ]);
  });

  it('then a row written under the old schema stops the migration, and the row is kept', () => {
    wrangler(workerRoot, ['d1', 'execute', 'DB', ...state(), '--command',
      `INSERT INTO admin_actions (id, actor_email, action, target_id, detail_json, created_at) VALUES ('a1', 'x@example.com', 'refresh', NULL, NULL, '${NOW}')`]);
    restoreLater();
    expect(() => wrangler(workerRoot, ['d1', 'migrations', 'apply', 'DB', ...state()])).toThrow();
    const out = wrangler(workerRoot, ['d1', 'execute', 'DB', ...state(), '--json', '--command', 'SELECT id, actor_email FROM admin_actions']);
    expect((JSON.parse(out) as { results: Row[] }[])[0].results).toEqual([{ id: 'a1', actor_email: 'x@example.com' }]);
  });
});

interface Row {
  [column: string]: unknown;
}

describe('given the Worker test harness with the DB binding', () => {
  let root: string;
  let workerRoot: string;
  let server: TestHarness;
  let db: D1Database;

  async function all(sql: string, ...params: unknown[]): Promise<Row[]> {
    return (await db.prepare(sql).bind(...params).all<Row>()).results;
  }

  async function run(sql: string, ...params: unknown[]): Promise<void> {
    await db.prepare(sql).bind(...params).run();
  }

  // Writes a catalog record the way the loader will: its id and its JSON text, upserted
  // so an existing row keeps its rowid and its resource_images.
  // Writes a record with the search text the loader derives from it; a record too broken
  // to derive it from gets an empty object.
  async function upsertRecord(record: Record<string, unknown>, json = JSON.stringify(record)): Promise<void> {
    let search = '{}';
    try {
      search = JSON.stringify(catalogSearchFields(record as unknown as CatalogResource));
    } catch {
      // Left as '{}'.
    }
    await run(
      `INSERT INTO resources (id, record_json, search_json) VALUES (?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET record_json = excluded.record_json, search_json = excluded.search_json`,
      record.id, json, search,
    );
  }

  async function readRecord(id: string): Promise<unknown> {
    const [row] = await all('SELECT record_json FROM resources WHERE id = ?', id);
    return JSON.parse(String(row.record_json));
  }

  async function derivedColumns(id: string): Promise<Row> {
    const [row] = await all(`SELECT id, ${DERIVED_COLUMNS.join(', ')} FROM resources WHERE id = ?`, id);
    return row;
  }

  async function insertSubmission(overrides: Record<string, unknown> = {}): Promise<void> {
    const row: Record<string, unknown> = {
      id: 'sub-1',
      name: 'One',
      name_source: 'github',
      description: 'A plugin',
      submitted_url: 'https://github.com/a/one/',
      subject_url: 'https://github.com/a/one',
      category: 'Ability System',
      status: 'received',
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
    ({ root, workerRoot } = copyWorkerProject('worker-d1-'));
    server = createTestHarness({ root: workerRoot, workers: [{ configPath: './wrangler.jsonc' }] });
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
    it('then nothing is re-run and each migration is recorded once', async () => {
      await server.getWorker<{ DB: D1Database }>().applyD1Migrations('DB');

      const applied = await all('SELECT name FROM d1_migrations ORDER BY id');
      expect(applied.map((r) => r.name)).toEqual(MIGRATIONS);
    });
  });

  describe('when the schema is inspected', () => {
    async function tableInfo(table: string) {
      const rows = await all(`PRAGMA table_info(${table})`);
      return rows.map((r) => [r.name, r.type, r.notnull, r.dflt_value, r.pk]);
    }

    it('then every Stage 2, Stage 3 auth, and Stage 3 AppView/RBAC table exists, and code_reviews does not', async () => {
      const rows = await all(
        `SELECT name FROM sqlite_master WHERE type = 'table'
         AND name NOT LIKE 'resources_fts_%' AND name NOT LIKE 'sqlite_%'
         AND name NOT IN ('d1_migrations', '_cf_KV', '_cf_METADATA') ORDER BY name`,
      );
      const names = rows.map((r) => r.name);
      expect(names).toEqual(ALL_TABLES);
      expect(names).not.toContain('code_reviews');
    });

    it('then resources stores only id, record_json, catalog_order and search_json, and every other column is a VIRTUAL generated column', async () => {
      const VIRTUAL = 2;
      const rows = await all('PRAGMA table_xinfo(resources)');
      expect(rows.map((r) => [r.name, r.type, r.notnull, r.dflt_value, r.pk, r.hidden])).toEqual([
        ['id', 'TEXT', 1, null, 1, 0],
        ['record_json', 'TEXT', 1, null, 0, 0],
        ['catalog_order', 'REAL', 1, '0', 0, 0],
        ['search_json', 'TEXT', 1, "'{}'", 0, 0],
        ['subject_url', 'TEXT', 1, null, 0, VIRTUAL],
        ['name', 'TEXT', 1, null, 0, VIRTUAL],
        ['description', 'TEXT', 0, null, 0, VIRTUAL],
        ['topics_json', 'TEXT', 0, null, 0, VIRTUAL],
        ['category', 'TEXT', 1, null, 0, VIRTUAL],
        ['category_slug', 'TEXT', 1, null, 0, VIRTUAL],
        ['category_group', 'TEXT', 0, null, 0, VIRTUAL],
        ['category_group_slug', 'TEXT', 0, null, 0, VIRTUAL],
        ['source_type', 'TEXT', 1, null, 0, VIRTUAL],
        ['author', 'TEXT', 0, null, 0, VIRTUAL],
        ['ue_versions_json', 'TEXT', 1, null, 0, VIRTUAL],
        ['license', 'TEXT', 0, null, 0, VIRTUAL],
        ['module_type', 'TEXT', 1, null, 0, VIRTUAL],
        ['is_staging', 'INTEGER', 1, null, 0, VIRTUAL],
        ['is_fork', 'INTEGER', 1, null, 0, VIRTUAL],
        ['is_archived', 'INTEGER', 1, null, 0, VIRTUAL],
        ['github_stars', 'INTEGER', 1, null, 0, VIRTUAL],
        ['github_forks', 'INTEGER', 1, null, 0, VIRTUAL],
        ['is_sponsorable', 'INTEGER', 1, null, 0, VIRTUAL],
        ['stars_last_year', 'INTEGER', 0, null, 0, VIRTUAL],
        ['last_pushed_at', 'TEXT', 0, null, 0, VIRTUAL],
        ['default_branch_committed_at', 'TEXT', 0, null, 0, VIRTUAL],
        ['repo_created_at', 'TEXT', 0, null, 0, VIRTUAL],
        ['enrichment_status', 'TEXT', 1, null, 0, VIRTUAL],
        ['curation_status', 'TEXT', 0, null, 0, VIRTUAL],
        ['updated_at', 'TEXT', 1, null, 0, VIRTUAL],
        ['search_name', 'TEXT', 0, null, 0, VIRTUAL],
        ['search_desc', 'TEXT', 0, null, 0, VIRTUAL],
        ['search_owner', 'TEXT', 0, null, 0, VIRTUAL],
        ['search_author', 'TEXT', 0, null, 0, VIRTUAL],
        ['search_contributors', 'TEXT', 0, null, 0, VIRTUAL],
        ['search_topics', 'TEXT', 0, null, 0, VIRTUAL],
        ['search_category', 'TEXT', 0, null, 0, VIRTUAL],
        ['search_category_group', 'TEXT', 0, null, 0, VIRTUAL],
      ]);
    });

    it('then submissions has the §4 columns, types, defaults and keys', async () => {
      expect(await tableInfo('submissions')).toEqual([
        ['id', 'TEXT', 0, null, 1],
        ['submitter_did', 'TEXT', 0, null, 0],
        ['name', 'TEXT', 1, null, 0],
        ['name_source', 'TEXT', 1, null, 0],
        ['description', 'TEXT', 1, null, 0],
        ['submitted_url', 'TEXT', 1, null, 0],
        ['subject_url', 'TEXT', 1, null, 0],
        ['category', 'TEXT', 1, null, 0],
        ['status', 'TEXT', 1, null, 0],
        ['status_detail', 'TEXT', 0, null, 0],
        ['autoqa_run_id', 'INTEGER', 0, null, 0],
        ['autoqa_json', 'TEXT', 0, null, 0],
        ['resource_id', 'TEXT', 0, null, 0],
        ['fork_pr_number', 'INTEGER', 0, null, 0],
        ['upstream_pr_number', 'INTEGER', 0, null, 0],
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

    it('then r2_pending_deletes keys each R2 object once, with when it was queued, in a WITHOUT ROWID table', async () => {
      expect(await tableInfo('r2_pending_deletes')).toEqual([
        ['r2_key', 'TEXT', 1, null, 1],
        ['queued_at', 'TEXT', 1, null, 0],
      ]);
      const [table] = await all(`SELECT sql FROM sqlite_master WHERE name = 'r2_pending_deletes'`);
      expect(String(table.sql)).toMatch(/\)\s*WITHOUT ROWID$/);
    });

    it('then admin_actions has the §4 columns, types, defaults and keys', async () => {
      expect(await tableInfo('admin_actions')).toEqual([
        ['id', 'TEXT', 0, null, 1],
        ['actor_did', 'TEXT', 1, null, 0],
        ['actor_handle', 'TEXT', 0, null, 0],
        ['action', 'TEXT', 1, null, 0],
        ['target_id', 'TEXT', 0, null, 0],
        ['detail_json', 'TEXT', 0, null, 0],
        ['created_at', 'TEXT', 1, null, 0],
      ]);
    });

    it('then resources_fts is an external-content, case-sensitive trigram FTS5 table over the app search text', async () => {
      const [table] = await all(`SELECT sql FROM sqlite_master WHERE name = 'resources_fts'`);
      expect(String(table.sql).replace(/\s+/g, ' ')).toBe(
        "CREATE VIRTUAL TABLE resources_fts USING fts5( search_name, search_desc, search_owner, search_author, search_contributors, search_topics, search_category, search_category_group, content='resources', content_rowid='rowid', tokenize='trigram case_sensitive 1' )",
      );
      expect((await tableInfo('resources_fts')).map(([name]) => name)).toEqual([
        'search_name', 'search_desc', 'search_owner', 'search_author', 'search_contributors', 'search_topics',
        'search_category', 'search_category_group',
      ]);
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
        columns: [['subject_key', 0]],
        sql: "CREATE UNIQUE INDEX idx_submissions_pending_subject ON submissions(subject_key) WHERE status IN ('received', 'autoqa', 'published', 'held', 'handed_off', 'pr_opened')",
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

    it('then accounts, oauth_state and oauth_sessions have the Stage 3 auth columns, types, defaults and indexes', async () => {
      expect(await tableInfo('accounts')).toEqual([
        ['did', 'TEXT', 0, null, 1],
        ['status', 'TEXT', 1, "'active'", 0],
        ['created_at', 'TEXT', 1, null, 0],
        ['handle', 'TEXT', 0, null, 0],
      ]);
      expect(await tableInfo('oauth_state')).toEqual([
        ['state', 'TEXT', 0, null, 1],
        ['pkce_verifier', 'TEXT', 1, null, 0],
        ['did', 'TEXT', 0, null, 0],
        ['issuer', 'TEXT', 1, null, 0],
        ['dpop_jwk_json', 'TEXT', 1, null, 0],
        ['return_to', 'TEXT', 0, null, 0],
        ['expires_at', 'TEXT', 1, null, 0],
        ['created_at', 'TEXT', 1, null, 0],
      ]);
      expect(await tableInfo('oauth_sessions')).toEqual([
        ['session_id', 'TEXT', 0, null, 1],
        ['did', 'TEXT', 1, null, 0],
        ['handle', 'TEXT', 0, null, 0],
        ['pds_url', 'TEXT', 1, null, 0],
        ['issuer', 'TEXT', 1, null, 0],
        ['access_token', 'TEXT', 1, null, 0],
        ['refresh_token', 'TEXT', 0, null, 0],
        ['dpop_jwk_json', 'TEXT', 1, null, 0],
        ['expires_at', 'TEXT', 1, null, 0],
        ['created_at', 'TEXT', 1, null, 0],
        ['updated_at', 'TEXT', 1, null, 0],
      ]);

      const indexes = await all(
        `SELECT name, tbl_name FROM sqlite_master WHERE type = 'index' AND tbl_name IN ('oauth_state', 'oauth_sessions') AND name LIKE 'idx_%' ORDER BY name`,
      );
      expect(indexes).toEqual([
        { name: 'idx_oauth_sessions_did', tbl_name: 'oauth_sessions' },
        { name: 'idx_oauth_sessions_expires', tbl_name: 'oauth_sessions' },
        { name: 'idx_oauth_state_expires', tbl_name: 'oauth_state' },
      ]);

      await expect(
        run(`INSERT INTO accounts (did, status, created_at) VALUES ('did:plc:bad', 'banned', ?)`, NOW),
      ).rejects.toThrow(/CHECK constraint failed/);
    });

    it('then the Stage 3 AppView and RBAC tables have their expected columns, indexes, and constraints', async () => {
      expect(await tableInfo('reviews')).toEqual([
        ['at_uri', 'TEXT', 0, null, 1],
        ['author_did', 'TEXT', 1, null, 0],
        ['subject_url', 'TEXT', 1, null, 0],
        ['rating', 'INTEGER', 0, null, 0],
        ['title', 'TEXT', 0, null, 0],
        ['body', 'TEXT', 0, null, 0],
        ['ue_version', 'TEXT', 0, null, 0],
        ['compat_status', 'TEXT', 0, null, 0],
        ['platform', 'TEXT', 0, null, 0],
        ['created_at', 'TEXT', 1, null, 0],
      ]);
      expect(await tableInfo('stacks')).toEqual([
        ['at_uri', 'TEXT', 0, null, 1],
        ['author_did', 'TEXT', 1, null, 0],
        ['name', 'TEXT', 1, null, 0],
        ['description', 'TEXT', 0, null, 0],
        ['target_ue_version', 'TEXT', 0, null, 0],
        ['items_json', 'TEXT', 1, null, 0],
        ['created_at', 'TEXT', 1, null, 0],
        ['is_public', 'INTEGER', 1, '1', 0],
      ]);
      expect(await tableInfo('profiles')).toEqual([
        ['author_did', 'TEXT', 0, null, 1],
        ['ue_version', 'TEXT', 0, null, 0],
        ['platforms_json', 'TEXT', 0, null, 0],
        ['allowed_licenses_json', 'TEXT', 0, null, 0],
        ['updated_at', 'TEXT', 1, null, 0],
        ['profile_json', 'TEXT', 0, null, 0],
      ]);
      expect(await tableInfo('watches')).toEqual([
        ['at_uri', 'TEXT', 0, null, 1],
        ['author_did', 'TEXT', 1, null, 0],
        ['subject_url', 'TEXT', 1, null, 0],
        ['created_at', 'TEXT', 1, null, 0],
      ]);
      expect(await tableInfo('feeds')).toEqual([
        ['at_uri', 'TEXT', 0, null, 1],
        ['author_did', 'TEXT', 1, null, 0],
        ['name', 'TEXT', 1, null, 0],
        ['description', 'TEXT', 0, null, 0],
        ['query_json', 'TEXT', 1, null, 0],
        ['created_at', 'TEXT', 1, null, 0],
      ]);
      expect(await tableInfo('discord_webhooks')).toEqual([
        ['id', 'TEXT', 0, null, 1],
        ['author_did', 'TEXT', 1, null, 0],
        ['feed_at_uri', 'TEXT', 0, null, 0],
        ['webhook_url', 'TEXT', 1, null, 0],
        ['created_at', 'TEXT', 1, null, 0],
      ]);
      expect(await tableInfo('github_links')).toEqual([
        ['author_did', 'TEXT', 0, null, 1],
        ['github_user_id', 'TEXT', 1, null, 0],
        ['github_login', 'TEXT', 1, null, 0],
        ['verified_at', 'TEXT', 1, null, 0],
      ]);
      expect(await tableInfo('author_meta')).toEqual([
        ['subject_url', 'TEXT', 0, null, 1],
        ['author_did', 'TEXT', 1, null, 0],
        ['tagline', 'TEXT', 0, null, 0],
        ['docs_url', 'TEXT', 0, null, 0],
        ['ue_versions_json', 'TEXT', 0, null, 0],
        ['updated_at', 'TEXT', 1, null, 0],
        ['social_image_url', 'TEXT', 0, null, 0],
        ['social_graphic_color', 'TEXT', 0, null, 0],
        ['social_graphic_pattern', 'TEXT', 0, null, 0],
        ['category', 'TEXT', 0, null, 0],
        ['platforms_json', 'TEXT', 0, null, 0],
        ['hide_support_links', 'INTEGER', 1, '0', 0],
        ['support_links_json', 'TEXT', 0, null, 0],
        ['chip_icon', 'TEXT', 0, null, 0],
        ['chip_color', 'TEXT', 0, null, 0],
      ]);
      expect(await tableInfo('role_grants')).toEqual([
        ['did', 'TEXT', 1, null, 1],
        ['role', 'TEXT', 1, null, 2],
        ['granted_by_did', 'TEXT', 1, null, 0],
        ['granted_at', 'TEXT', 1, null, 0],
      ]);
      expect(await tableInfo('ops_scopes')).toEqual([
        ['did', 'TEXT', 1, null, 1],
        ['scope', 'TEXT', 1, null, 2],
        ['granted_by_did', 'TEXT', 1, null, 0],
        ['granted_at', 'TEXT', 1, null, 0],
      ]);
      expect(await tableInfo('entitlements')).toEqual([
        ['did', 'TEXT', 0, null, 1],
        ['tier_id', 'TEXT', 1, "'free'", 0],
        ['status', 'TEXT', 1, "'active'", 0],
        ['expires_at', 'TEXT', 0, null, 0],
        ['source', 'TEXT', 1, null, 0],
      ]);
      expect(await tableInfo('cohorts')).toEqual([
        ['did', 'TEXT', 1, null, 1],
        ['flag', 'TEXT', 1, null, 2],
        ['added_at', 'TEXT', 1, null, 0],
      ]);
      expect(await tableInfo('item_maintainers')).toEqual([
        ['item_id', 'TEXT', 1, null, 1],
        ['did', 'TEXT', 1, null, 2],
        ['role', 'TEXT', 1, null, 0],
        ['invited_by_did', 'TEXT', 0, null, 0],
        ['accepted_at', 'TEXT', 0, null, 0],
      ]);
      expect(await tableInfo('petitions')).toEqual([
        ['id', 'TEXT', 0, null, 1],
        ['item_id', 'TEXT', 1, null, 0],
        ['type', 'TEXT', 1, null, 0],
        ['github_org_id', 'TEXT', 0, null, 0],
        ['replacement_repo_url', 'TEXT', 0, null, 0],
        ['requester_did', 'TEXT', 1, null, 0],
        ['status', 'TEXT', 1, "'pending'", 0],
        ['resolved_by_did', 'TEXT', 0, null, 0],
      ]);
      expect(await tableInfo('did_moderation')).toEqual([
        ['did', 'TEXT', 0, null, 1],
        ['role', 'TEXT', 1, null, 0],
        ['notes', 'TEXT', 0, null, 0],
        ['updated_at', 'TEXT', 1, null, 0],
      ]);

      const stage3Indexes = await all(
        `SELECT name, tbl_name FROM sqlite_master WHERE type = 'index' AND name IN (
           'idx_reviews_subject', 'idx_reviews_author_subject', 'idx_watches_author',
           'idx_feeds_author', 'idx_discord_webhooks_author'
         ) ORDER BY name`,
      );
      expect(stage3Indexes).toEqual([
        { name: 'idx_discord_webhooks_author', tbl_name: 'discord_webhooks' },
        { name: 'idx_feeds_author', tbl_name: 'feeds' },
        { name: 'idx_reviews_author_subject', tbl_name: 'reviews' },
        { name: 'idx_reviews_subject', tbl_name: 'reviews' },
        { name: 'idx_watches_author', tbl_name: 'watches' },
      ]);

      await run(
        `INSERT INTO role_grants (did, role, granted_by_did, granted_at) VALUES ('did:plc:m1', 'maintainer', 'did:plc:admin', ?)`,
        NOW,
      );
      await expect(
        run(`INSERT INTO role_grants (did, role, granted_by_did, granted_at) VALUES ('did:plc:m1', 'producer', 'did:plc:admin', ?)`, NOW),
      ).rejects.toThrow(/CHECK constraint failed/);

      await run(
        `INSERT INTO github_links (author_did, github_user_id, github_login, verified_at) VALUES ('did:plc:m1', '1001', 'dev1', ?)`,
        NOW,
      );
      await expect(
        run(`INSERT INTO github_links (author_did, github_user_id, github_login, verified_at) VALUES ('did:plc:m2', '1001', 'dev2', ?)`, NOW),
      ).rejects.toThrow(/UNIQUE constraint failed: github_links\.github_user_id/);
    });
  });

  describe('given a record with every CatalogResource field', () => {
    beforeEach(async () => {
      await upsertRecord(FULL_RECORD);
    });

    it('when it is read back, then record_json is the JSON text written and parses to an identical object', async () => {
      const [row] = await all(`SELECT record_json FROM resources WHERE id = 'res-1'`);
      expect(row.record_json).toBe(JSON.stringify(FULL_RECORD));
      expect(await readRecord('res-1')).toStrictEqual(FULL_RECORD);
    });

    it('when the derived columns are read, then each matches the record', async () => {
      expect(await derivedColumns('res-1')).toStrictEqual(FULL_RECORD_COLUMNS);
    });

    it('when its record is replaced, then the derived columns follow it', async () => {
      await upsertRecord({ ...FULL_RECORD, name: 'One Renamed', githubStars: 121, isFork: false, enrichmentStatus: 'ok' });

      expect(await derivedColumns('res-1')).toStrictEqual({
        ...FULL_RECORD_COLUMNS, name: 'One Renamed', github_stars: 121, is_fork: 0, enrichment_status: 'ok',
        search_name: 'one renamed',
      });
    });

    it('when a derived column is written directly, then it is rejected', async () => {
      await expect(run(`UPDATE resources SET github_stars = 5 WHERE id = 'res-1'`)).rejects.toThrow(/generated column/);
      await expect(
        run(`INSERT INTO resources (id, record_json, subject_url) VALUES ('res-2', ?, 'https://x.test')`,
          JSON.stringify({ ...FULL_RECORD, id: 'res-2', subjectUrl: 'https://github.com/a/two' })),
      ).rejects.toThrow(/generated column/);
    });
  });

  describe('given a record with only the fields CatalogResource requires', () => {
    it('when the derived columns are read, then absent optional fields read as their documented defaults', async () => {
      await upsertRecord(minimalRecord());

      expect(await derivedColumns('res-1')).toStrictEqual({
        id: 'res-1',
        subject_url: 'https://github.com/a/one',
        name: 'One',
        description: 'A plugin',
        topics_json: '[]',
        category: 'Ability System',
        category_slug: 'ability-system',
        category_group: null,
        category_group_slug: null,
        source_type: 'github',
        author: null,
        ue_versions_json: '[]',
        license: null,
        module_type: 'unknown',
        is_staging: 0,
        is_fork: 0,
        is_archived: 0,
        github_stars: 0,
        github_forks: 0,
        is_sponsorable: 0,
        stars_last_year: null,
        last_pushed_at: null,
        default_branch_committed_at: null,
        repo_created_at: null,
        enrichment_status: 'ok',
        curation_status: null,
        updated_at: NOW,
        search_name: 'one',
        search_desc: 'a plugin',
        search_owner: '',
        search_author: '',
        search_contributors: '',
        search_topics: '',
        search_category: 'ability system',
        search_category_group: '',
      });
    });
  });

  describe('given a record with a field the schema does not know', () => {
    it('when it is written and read back, then the field is kept intact with no migration', async () => {
      const future = {
        ...FULL_RECORD,
        futureField: { nested: [1, 'two', { three: true }], score: 0.5 },
        futureFlag: null,
      };
      await upsertRecord(future);

      expect(await readRecord('res-1')).toStrictEqual(future);
      expect(await derivedColumns('res-1')).toStrictEqual(FULL_RECORD_COLUMNS);
    });
  });

  describe('given the committed fixture catalog', () => {
    const catalog = JSON.parse(
      readFileSync(path.join(workerDir, 'test/fixtures/app-public/catalog.json'), 'utf8'),
    ) as CatalogOutput;

    it('when its records are written and read back, then each is identical and its columns match', async () => {
      expect(catalog.resources.length).toBeGreaterThan(0);
      for (const record of catalog.resources) await upsertRecord(record as unknown as Record<string, unknown>);

      for (const record of catalog.resources) {
        expect(await readRecord(record.id)).toStrictEqual(record);
        const columns = await derivedColumns(record.id);
        expect(columns).toMatchObject({
          subject_url: record.subjectUrl,
          name: record.name,
          category_slug: record.categorySlug,
          source_type: record.sourceType,
          module_type: record.moduleType,
          license: record.license,
          github_stars: record.githubStars,
          is_archived: record.isArchived ? 1 : 0,
          last_pushed_at: record.lastPushedAt,
          enrichment_status: record.enrichmentStatus ?? 'ok',
          updated_at: record.updatedAt,
        });
        expect(JSON.parse(String(columns.ue_versions_json))).toEqual(record.ueVersions);
      }
    });
  });

  describe('when a record breaks an integrity rule', () => {
    it.each([
      ['sourceType', 'gitlab'],
      ['moduleType', 'plugin'],
      ['enrichmentStatus', 'pending'],
    ])('then %s = %s, outside its CHECK list, is rejected', async (field, value) => {
      await expect(upsertRecord(minimalRecord({ [field]: value }))).rejects.toThrow(/CHECK constraint failed/);
    });

    it.each(['subjectUrl', 'name', 'category', 'categorySlug', 'sourceType', 'ueVersions', 'moduleType', 'isArchived', 'githubStars', 'updatedAt'])(
      'then a record without %s is rejected',
      async (field) => {
        const record = minimalRecord();
        delete record[field];
        await expect(upsertRecord(record)).rejects.toThrow(/NOT NULL constraint failed/);
      },
    );

    it('then an id that differs from the record id is rejected', async () => {
      await expect(
        run(`INSERT INTO resources (id, record_json) VALUES ('other', ?)`, JSON.stringify(minimalRecord())),
      ).rejects.toThrow(/CHECK constraint failed/);
    });

    it('then a record without an id is rejected', async () => {
      const record = minimalRecord();
      delete record.id;
      await expect(
        run(`INSERT INTO resources (id, record_json) VALUES ('res-1', ?)`, JSON.stringify(record)),
      ).rejects.toThrow(/CHECK constraint failed/);
    });

    it.each([['an array', '[1, 2]'], ['malformed JSON', '{"id": "res-1",']])('then a record_json that is %s is rejected', async (_label, json) => {
      await expect(run(`INSERT INTO resources (id, record_json) VALUES ('res-1', ?)`, json)).rejects.toThrow(
        /constraint failed|malformed JSON/,
      );
    });

    it('then a second resource with the same subjectUrl is rejected', async () => {
      await upsertRecord(minimalRecord());

      await expect(upsertRecord(minimalRecord({ id: 'res-2' }))).rejects.toThrow(/UNIQUE constraint failed: resources\.subject_url/);
    });

    it('then submissions.status = closed is rejected', async () => {
      await expect(insertSubmission({ status: 'closed' })).rejects.toThrow(/CHECK constraint failed/);
    });

    it('then a submission whose name_source is not github, url_path or submitter is rejected', async () => {
      await expect(insertSubmission({ name_source: 'client' })).rejects.toThrow(/CHECK constraint failed/);
    });

    it.each(['not json', '[1]', '"text"'])('then an autoqa_json of %j (not a JSON object) is rejected', async (value) => {
      await expect(insertSubmission({ autoqa_json: value })).rejects.toThrow(/CHECK constraint failed/);
    });

    it('then an autoqa_json holding a JSON object is accepted', async () => {
      await insertSubmission({ autoqa_json: '{"outcome":{},"codeReview":null}' });
      expect(await all('SELECT autoqa_json FROM submissions')).toEqual([{ autoqa_json: '{"outcome":{},"codeReview":null}' }]);
    });

    it('then a submission without a name_source is rejected', async () => {
      await expect(insertSubmission({ name_source: null })).rejects.toThrow(/NOT NULL constraint failed: submissions\.name_source/);
    });

    it.each(['received', 'autoqa', 'published', 'held', 'handed_off', 'pr_opened'])(
      'then a second pending submission for a URL that has one %s is rejected',
      async (status) => {
        await insertSubmission({ status });

        await expect(insertSubmission({ id: 'sub-2' })).rejects.toThrow(/UNIQUE constraint failed: submissions\.subject_key/);
      },
    );

    it('then a second pending submission for a GitHub URL in another letter case is rejected', async () => {
      await insertSubmission({ subject_url: 'https://github.com/Foo/Bar' });

      await expect(insertSubmission({ id: 'sub-2', subject_url: 'https://github.com/foo/bar' })).rejects.toThrow(
        /UNIQUE constraint failed: submissions\.subject_key/,
      );
    });

    it('then pending submissions for non-GitHub URLs that differ only in path case are both accepted', async () => {
      await insertSubmission({ subject_url: 'https://example.com/Tool' });
      await insertSubmission({ id: 'sub-2', subject_url: 'https://example.com/tool' });

      expect(await all('SELECT subject_url, subject_key FROM submissions ORDER BY id')).toEqual([
        { subject_url: 'https://example.com/Tool', subject_key: 'https://example.com/Tool' },
        { subject_url: 'https://example.com/tool', subject_key: 'https://example.com/tool' },
      ]);
    });

    it.each(['autoqa_failed', 'merged', 'pr_rejected', 'upstream_pr', 'unpublished'])(
      'then a new submission for a URL whose earlier one is %s is accepted',
      async (status) => {
        await insertSubmission({ status });
        await insertSubmission({ id: 'sub-2' });

        expect((await all('SELECT COUNT(*) AS n FROM submissions'))[0].n).toBe(2);
      },
    );
  });

  describe('when every value in a CHECK list is written', () => {
    it('then each is accepted', async () => {
      let n = 0;
      const next = (field: string, value: string) =>
        upsertRecord(minimalRecord({ id: `res-${++n}`, subjectUrl: `https://example.com/${n}`, [field]: value }));
      for (const value of ['github', 'external']) await next('sourceType', value);
      for (const value of ['runtime', 'editor', 'both', 'unknown']) await next('moduleType', value);
      for (const value of ['ok', 'rate_limited', 'not_found', 'error']) await next('enrichmentStatus', value);
      for (const status of SUBMISSION_STATUSES) {
        await insertSubmission({ id: `sub-${status}`, subject_url: `https://example.com/${status}`, status });
      }
      for (const source of ['github', 'url_path', 'submitter']) {
        await insertSubmission({ id: `sub-${source}`, subject_url: `https://example.com/name-${source}`, status: 'merged', name_source: source });
      }

      expect((await all('SELECT COUNT(*) AS n FROM resources'))[0].n).toBe(10);
      expect((await all('SELECT COUNT(*) AS n FROM submissions'))[0].n).toBe(SUBMISSION_STATUSES.length + 3);
    });
  });

  describe('given resources filtered the way GET /api/catalog will filter them', () => {
    beforeEach(async () => {
      await upsertRecord(FULL_RECORD);
      await upsertRecord(minimalRecord({ id: 'res-2', subjectUrl: 'https://github.com/a/two', ueVersions: ['UE4'], license: 'MIT' }));
      await upsertRecord(minimalRecord({ id: 'res-3', subjectUrl: 'https://github.com/a/three', ueVersions: ['5.7'], moduleType: 'runtime' }));
    });

    async function ids(where: string, ...params: unknown[]): Promise<unknown[]> {
      return (await all(`SELECT id FROM resources WHERE ${where} ORDER BY id`, ...params)).map((r) => r.id);
    }

    it('when filtering by UE version, then resources listing it in ueVersions match', async () => {
      const byUe = 'EXISTS (SELECT 1 FROM json_each(resources.ue_versions_json) WHERE value = ?)';
      expect(await ids(byUe, '5.7')).toEqual(['res-1', 'res-3']);
      expect(await ids(byUe, 'UE4')).toEqual(['res-2']);
    });

    it('when filtering by license, module type, staging, fork and archived, then the matching resources are found', async () => {
      expect(await ids('license = ?', 'MIT')).toEqual(['res-1', 'res-2']);
      expect(await ids('module_type = ?', 'runtime')).toEqual(['res-3']);
      expect(await ids('is_staging = 0 AND is_fork = 0 AND is_archived = 0')).toEqual(['res-2', 'res-3']);
    });

    it('when sorting by stars, then the order follows githubStars', async () => {
      await upsertRecord(minimalRecord({ id: 'res-2', subjectUrl: 'https://github.com/a/two', githubStars: 500 }));
      const rows = await all('SELECT id FROM resources ORDER BY github_stars DESC, id');
      expect(rows.map((r) => r.id)).toEqual(['res-2', 'res-1', 'res-3']);
    });
  });

  describe('given a resource with images', () => {
    beforeEach(async () => {
      await upsertRecord(minimalRecord());
      await upsertRecord(minimalRecord({ id: 'res-2', subjectUrl: 'https://github.com/a/two' }));
      await insertImage('img-1');
      await insertImage('img-2');
      await insertImage('img-3', 'res-2');
    });

    it('when the resource row is deleted, then its resource_images rows are deleted', async () => {
      await run(`DELETE FROM resources WHERE id = 'res-1'`);

      expect((await all('SELECT id FROM resource_images ORDER BY id')).map((r) => r.id)).toEqual(['img-3']);
    });

    it('when the resource row is upserted, then its images and rowid are kept', async () => {
      const [before] = await all(`SELECT rowid FROM resources WHERE id = 'res-1'`);

      await upsertRecord(minimalRecord({ name: 'One Renamed', githubStars: 42 }));

      expect((await all(`SELECT rowid, name, github_stars FROM resources WHERE id = 'res-1'`))[0]).toEqual({
        rowid: before.rowid,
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

  describe('given resources written and resources_fts rebuilt', () => {
    beforeEach(async () => {
      await upsertRecord(minimalRecord({ id: 'gas', name: 'Gameplay Ability Helper', description: 'Utilities for attributes' }));
      await upsertRecord(minimalRecord({
        id: 'voxel', subjectUrl: 'https://github.com/a/voxel', name: 'Voxel Terrain', description: 'Procedural landscapes',
        topics: ['worldgen', 'marching-cubes'],
      }));
      await upsertRecord(minimalRecord({ id: 'ink', subjectUrl: 'https://github.com/a/ink', name: 'Ink Dialogue', description: '' }));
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

    it('when searching a word in the topics, then the matching resource is found', async () => {
      expect(await search('worldgen')).toEqual(['voxel']);
      expect(await search('"marching-cubes"')).toEqual(['voxel']);
      expect(await search('"marching cubes"')).toEqual([]);
    });

    it('when searching a word in no row, then nothing is found', async () => {
      expect(await search('networking')).toEqual([]);
    });

    it('when a record is upserted and the index rebuilt, then search follows the new record', async () => {
      await upsertRecord(minimalRecord({ id: 'ink', subjectUrl: 'https://github.com/a/ink', name: 'Yarn Dialogue', description: '' }));
      await run(`INSERT INTO resources_fts(resources_fts) VALUES ('rebuild')`);

      expect(await search('yarn')).toEqual(['ink']);
      expect(await search('ink')).toEqual([]);
    });

    it('when searching part of a word, lowercased as the app lowercases it, then the substring is found exactly', async () => {
      expect(await search('"oxel ter"')).toEqual(['voxel']);
      expect(await search('"play abil"')).toEqual(['gas']);
      expect(await search('"OXEL TER"')).toEqual([]);
    });

    it('when searching the owner, author, category or category group, then the resource is found', async () => {
      await upsertRecord(minimalRecord({
        id: 'owned', subjectUrl: 'https://github.com/octo/owned', name: 'Owned', githubOwner: 'octoperson',
        upluginMeta: { ...FULL_RECORD.upluginMeta, createdBy: 'Studio Maker' },
        category: 'Networking Tools', categoryGroup: 'Editor Extensions',
      }));
      await run(`INSERT INTO resources_fts(resources_fts) VALUES ('rebuild')`);

      for (const term of ['"toperso"', '"studio mak"', '"working too"', '"editor ext"']) {
        expect(await search(term), term).toEqual(['owned']);
      }
    });
  });

  describe('given a record whose plugin descriptor names its creator', () => {
    async function author(overrides: Record<string, unknown>): Promise<unknown> {
      await upsertRecord(minimalRecord(overrides));
      return (await all(`SELECT author FROM resources WHERE id = 'res-1'`))[0].author;
    }

    it('when the author is read, then it is the creator, else the owner, as the app shows it', async () => {
      const meta = FULL_RECORD.upluginMeta;
      expect(await author({ githubOwner: 'owner', upluginMeta: { ...meta, createdBy: 'Maker' } })).toBe('Maker');
      expect(await author({ githubOwner: 'owner', upluginMeta: { ...meta, createdBy: '' } })).toBe('owner');
      expect(await author({ githubOwner: 'owner', upluginMeta: meta })).toBe('owner');
      expect(await author({ upluginMeta: null })).toBeNull();
    });
  });

  describe('given the read API cache generation', () => {
    async function generation(): Promise<unknown> {
      const rows = await all('SELECT generation FROM cache_generation');
      return rows.length === 0 ? null : rows[0].generation;
    }

    it('when nothing has been written, then there is no generation row yet', async () => {
      expect(await generation()).toBeNull();
    });

    it('when resources are inserted, updated and deleted, then each write bumps the generation', async () => {
      await upsertRecord(minimalRecord());
      expect(await generation()).toBe(1);
      await upsertRecord(minimalRecord({ name: 'One Renamed' }));
      expect(await generation()).toBe(2);
      await run(`DELETE FROM resources WHERE id = 'res-1'`);
      expect(await generation()).toBe(3);
    });

    it('when images are added, changed and removed, then each write bumps the generation', async () => {
      await upsertRecord(minimalRecord());
      const before = Number(await generation());
      await insertImage('img-1');
      expect(await generation()).toBe(before + 1);
      await run(`UPDATE resource_images SET sort_order = 2 WHERE id = 'img-1'`);
      expect(await generation()).toBe(before + 2);
      await run(`DELETE FROM resource_images WHERE id = 'img-1'`);
      expect(await generation()).toBe(before + 3);
    });

    it('when a second generation row is written, then it is rejected', async () => {
      await expect(run('INSERT INTO cache_generation (id, generation) VALUES (2, 1)')).rejects.toThrow(/CHECK constraint failed/);
    });
  });
});
