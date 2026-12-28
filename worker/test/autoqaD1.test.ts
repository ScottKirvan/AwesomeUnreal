import { readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { D1Database } from '@cloudflare/workers-types';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestHarness, type TestHarness } from 'wrangler';
import { mergeSubmittedEntries } from '../../app/src/lib/submittedListings.js';
import type { CatalogResource, CodeReviewReport } from '../../app/src/lib/types.js';
import { makeResourceId } from '../../app/src/lib/url.js';
import { MIGRATION_PENDING, claim, finish, listed, pass1 } from '../scripts/autoqa.mjs';
import { PROTECTED_IDS_SQL } from '../scripts/catalog-load.mjs';
import { siteRecords } from '../scripts/load-catalog.mjs';
import { loadIntoD1 } from './d1Target.js';
import { copyWorkerProject } from './workerProject.js';

const workerDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NOW = '2026-12-27T12:00:00.000Z';

interface Row {
  [column: string]: unknown;
}

const REVIEW: CodeReviewReport = {
  scope: 'full',
  evaluatedAt: NOW,
  overallScore: 81,
  buckets: [{ id: 'safety', label: 'Safety', score: 100, findings: [] }],
};

function record(id: string, subjectUrl: string, overrides: Partial<CatalogResource> = {}): CatalogResource {
  return {
    id, subjectUrl, name: id, category: 'Networking', categorySlug: 'networking', categoryGroup: 'Plugins', categoryGroupSlug: 'plugins',
    description: `About ${id}`, sourceType: subjectUrl.startsWith('https://github.com/') ? 'github' : 'external',
    githubStars: 1, githubForks: 0, lastPushedAt: null, repoCreatedAt: null, isArchived: false, license: 'MIT', headSha: null,
    topics: [], fundingLinks: [], ueVersions: [], upluginMeta: null, moduleType: 'unknown', hasBuildCs: false,
    aiReviewSummary: { status: 'stub', summary: null }, readmeHtmlPath: null, updatedAt: NOW, ...overrides,
  };
}

// GitHub as the enricher reads it, for one active, MIT-licensed repository; everything
// else (tree, files, GraphQL) is missing, which the enricher tolerates.
function githubStub(owner: string, repo: string): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = String(input);
    if (url === `https://api.github.com/repos/${owner}/${repo}`) {
      return Response.json({
        stargazers_count: 12, forks_count: 1, pushed_at: '2026-12-01T00:00:00Z', created_at: '2025-01-01T00:00:00Z',
        archived: false, default_branch: 'main', topics: ['unreal-engine'], license: { spdx_id: 'MIT' }, fork: false,
      });
    }
    return new Response('Not Found', { status: 404 });
  }) as typeof fetch;
}

describe('given autoQA on a migrated local D1 database', () => {
  let root: string;
  let server: TestHarness;
  let db: D1Database;

  const query = async (sql: string) => [(await db.prepare(sql).all<Row>()).results];
  const all = async (sql: string) => (await db.prepare(sql).all<Row>()).results;

  async function insertSubmission(id: string, subjectUrl: string, overrides: Record<string, unknown> = {}) {
    const row: Record<string, unknown> = {
      id, name: id, name_source: 'github', description: `${id} as submitted`, submitted_url: subjectUrl, subject_url: subjectUrl,
      category: 'Networking', status: 'received', created_at: NOW, updated_at: NOW, ...overrides,
    };
    const columns = Object.keys(row);
    await db.prepare(`INSERT INTO submissions (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).bind(...Object.values(row)).run();
  }

  const statusOf = async (id: string) =>
    (await all(`SELECT status, status_detail, autoqa_run_id, resource_id, autoqa_json FROM submissions WHERE id = '${id}'`))[0];

  beforeAll(async () => {
    const copy = copyWorkerProject('worker-autoqa-');
    root = copy.root;
    server = createTestHarness({ root: copy.workerRoot, workers: [{ configPath: './wrangler.jsonc' }] });
    await server.listen();
  });

  beforeEach(async () => {
    await server.reset();
    const worker = server.getWorker<{ DB: D1Database }>();
    await worker.applyD1Migrations('DB');
    db = (await worker.getEnv()).DB;
  });

  afterAll(async () => {
    await server?.close();
    rmSync(root, { recursive: true, force: true });
  });

  describe('pick-up', () => {
    it('given received submissions, including one recorded before autoQA existed, when a run claims, then it takes the oldest and marks it autoqa with its run id', async () => {
      await insertSubmission('older', 'https://github.com/a/old', { created_at: '2026-12-26T00:00:00.000Z', updated_at: '2026-12-26T00:00:00.000Z' });
      await insertSubmission('newer', 'https://github.com/a/new');
      const result = await claim({ query, runId: 501, now: NOW });
      expect(result.submission?.id).toBe('older');
      expect(result.waiting).toBe(1);
      expect(await statusOf('older')).toMatchObject({ status: 'autoqa', autoqa_run_id: 501, status_detail: null });
      expect((await statusOf('newer')).status).toBe('received');
    });

    it('given one received submission and two runs claiming at once, then exactly one run gets it', async () => {
      await insertSubmission('only', 'https://github.com/a/only');
      const results = await Promise.all([claim({ query, runId: 1, now: NOW }), claim({ query, runId: 2, now: NOW })]);
      expect(results.filter((r) => r.submission?.id === 'only')).toHaveLength(1);
      expect(results.filter((r) => r.submission === null)).toHaveLength(1);
    });

    it('given nothing waiting, then the claim takes nothing and writes nothing', async () => {
      const before = await all('SELECT * FROM submissions');
      expect(await claim({ query, runId: 3, now: NOW })).toEqual({ submission: null, waiting: 0, swept: [] });
      expect(await all('SELECT * FROM submissions')).toEqual(before);
    });

    it('given a claim a stopped run left over 8 hours ago, then it becomes autoqa_failed naming that run, and the next one is claimed', async () => {
      await insertSubmission('stuck', 'https://github.com/a/stuck', { status: 'autoqa', autoqa_run_id: 77, updated_at: '2026-12-27T03:59:00.000Z' });
      await insertSubmission('recent', 'https://github.com/a/recent', { status: 'autoqa', autoqa_run_id: 78, updated_at: '2026-12-27T04:01:00.000Z' });
      await insertSubmission('next', 'https://github.com/a/next');
      const result = await claim({ query, runId: 79, now: NOW });
      expect(result.swept).toEqual(['stuck']);
      expect(result.submission?.id).toBe('next');
      expect(await statusOf('stuck')).toMatchObject({ status: 'autoqa_failed', status_detail: 'autoQA run 77 stopped before it finished.' });
      expect((await statusOf('recent')).status).toBe('autoqa');
    });

    it('given a run by hand naming a failed submission, then it is claimed again to retry it', async () => {
      await insertSubmission('failed', 'https://github.com/a/failed', { status: 'autoqa_failed', status_detail: 'x' });
      const result = await claim({ query, runId: 80, now: NOW, submissionId: 'failed' });
      expect(result.submission?.id).toBe('failed');
      expect(await statusOf('failed')).toMatchObject({ status: 'autoqa', status_detail: null, autoqa_run_id: 80 });
    });

    it.each([['published', /is published/], ['missing', /no submission/]])('given a run by hand naming a %s submission, then it refuses and changes nothing', async (status, message) => {
      if (status !== 'missing') await insertSubmission('named', 'https://github.com/a/named', { status, resource_id: 'r' });
      await expect(claim({ query, runId: 81, now: NOW, submissionId: 'named' })).rejects.toThrow(message);
    });

    it('given a database without 0007 applied, then the claim takes nothing and says why', async () => {
      const noColumn = async (sql: string) => (sql.startsWith('PRAGMA') ? [[{ name: 'id' }]] : query(sql));
      expect(await claim({ query: noColumn, runId: 82, now: NOW })).toMatchObject({ submission: null, notice: MIGRATION_PENDING });
      expect(await listed({ query: noColumn })).toEqual({ submissions: [], notice: MIGRATION_PENDING });
    });
  });

  describe('the verdict', () => {
    const claimed = async (id: string, url: string, runId = 600) => {
      await insertSubmission(id, url);
      const result = await claim({ query, runId, now: NOW });
      return result.submission!;
    };

    it('given a safe GitHub repository, when pass 1 and pass 2 finish, then it is published with its run, resource id and outcome', async () => {
      const submission = await claimed('Repo', 'https://github.com/me/Repo');
      const p1 = await pass1({ query, submission, now: NOW, fetchFn: githubStub('me', 'Repo') });
      expect(p1.failure).toBeNull();
      expect(p1.scanUrl).toBe('https://github.com/me/Repo');
      expect(p1.record).toMatchObject({ githubStars: 12, license: 'MIT', isStaging: true, submission: { id: 'Repo' } });
      const decision = await finish({ query, runId: 600, now: NOW, claim: submission, pass1: p1, scanResult: 'success', review: REVIEW, commitSha: 'abc', branch: 'main' });
      expect(decision.status).toBe('published');
      const row = await statusOf('Repo');
      expect(row).toMatchObject({ status: 'published', status_detail: null, autoqa_run_id: 600, resource_id: makeResourceId('https://github.com/me/Repo', 'Repo') });
      expect(JSON.parse(String(row.autoqa_json))).toEqual(decision.record);
    });

    it('given an unsafe review, then it is held with the reason and no resource id', async () => {
      const submission = await claimed('Bad', 'https://github.com/me/Bad');
      const p1 = await pass1({ query, submission, now: NOW, fetchFn: githubStub('me', 'Bad') });
      const unsafe = { ...REVIEW, buckets: [{ id: 'safety', label: 'Safety', score: 40, findings: [{ bucket: 'safety', severity: 'fail', rule: 'buildcs-network', message: 'm', penalty: 30 }] }] };
      await finish({ query, runId: 600, now: NOW, claim: submission, pass1: p1, scanResult: 'success', review: unsafe });
      expect(await statusOf('Bad')).toMatchObject({ status: 'held', resource_id: null, status_detail: "The code review's Safety checks failed: buildcs-network." });
    });

    it('given a URL that is not a GitHub repository, then pass 1 makes no request and it is held for an editor', async () => {
      const submission = await claimed('Site', 'https://example.com/tool');
      const p1 = await pass1({ query, submission, now: NOW, fetchFn: (() => { throw new Error('no requests'); }) as unknown as typeof fetch });
      expect(p1.scanUrl).toBeNull();
      await finish({ query, runId: 600, now: NOW, claim: submission, pass1: p1, scanResult: 'skipped', review: null });
      expect((await statusOf('Site')).status).toBe('held');
    });

    it('given a scan that failed, then it is autoqa_failed with the reason, and another waiting submission is still claimed next', async () => {
      const submission = await claimed('Flaky', 'https://github.com/me/Flaky');
      await insertSubmission('After', 'https://github.com/me/After');
      const p1 = await pass1({ query, submission, now: NOW, fetchFn: githubStub('me', 'Flaky') });
      await finish({ query, runId: 600, now: NOW, claim: submission, pass1: p1, scanResult: 'failure', review: null });
      expect(await statusOf('Flaky')).toMatchObject({ status: 'autoqa_failed', status_detail: 'Pass 2: the code review did not finish (scan job failure).' });
      expect((await claim({ query, runId: 601, now: NOW })).submission?.id).toBe('After');
    });

    it('given a GitHub repository that no longer exists, then it is autoqa_failed', async () => {
      const submission = await claimed('Gone', 'https://github.com/me/Gone');
      const p1 = await pass1({ query, submission, now: NOW, fetchFn: (async () => new Response('Not Found', { status: 404 })) as unknown as typeof fetch });
      await finish({ query, runId: 600, now: NOW, claim: submission, pass1: p1, scanResult: 'skipped', review: null });
      expect(await statusOf('Gone')).toMatchObject({ status: 'autoqa_failed' });
      expect(String((await statusOf('Gone')).status_detail)).toMatch(/not_found/);
    });

    it('given a run that no longer holds the claim, then its verdict is refused and the row is unchanged', async () => {
      const submission = await claimed('Taken', 'https://github.com/me/Taken');
      const p1 = await pass1({ query, submission, now: NOW, fetchFn: githubStub('me', 'Taken') });
      await expect(finish({ query, runId: 999, now: NOW, claim: submission, pass1: p1, scanResult: 'success', review: REVIEW })).rejects.toThrow(/no longer holds/);
      expect(await statusOf('Taken')).toMatchObject({ status: 'autoqa', autoqa_run_id: 600, autoqa_json: null });
    });

    it('given the catalog already lists its URL in another case, then it publishes under that listing\'s id', async () => {
      await loadIntoD1(db, [record('listed-abc123', 'https://github.com/Me/Twin')]);
      const submission = await claimed('Twin', 'https://github.com/me/twin');
      const p1 = await pass1({ query, submission, now: NOW, fetchFn: githubStub('me', 'twin') });
      expect(p1.existingListingId).toBe('listed-abc123');
      await finish({ query, runId: 600, now: NOW, claim: submission, pass1: p1, scanResult: 'success', review: REVIEW });
      expect((await statusOf('Twin')).resource_id).toBe('listed-abc123');
    });

    it('given a fork of an active listing, then pass 1 holds it for an editor', async () => {
      await loadIntoD1(db, [record('up-111111', 'https://github.com/up/Lib')]);
      const submission = await claimed('Lib', 'https://github.com/me/Lib');
      const forked = (async (input: string | URL | Request) =>
        String(input) === 'https://api.github.com/repos/me/Lib'
          ? Response.json({ default_branch: 'main', license: { spdx_id: 'MIT' }, pushed_at: '2026-12-01T00:00:00Z', fork: true, parent: { full_name: 'up/Lib' } })
          : new Response('', { status: 404 })) as typeof fetch;
      const p1 = await pass1({ query, submission, now: NOW, fetchFn: forked });
      expect(p1.rules.map((r) => [r.rule, r.outcome])).toEqual([['fork-of-listed', 'hold']]);
      await finish({ query, runId: 600, now: NOW, claim: submission, pass1: p1, scanResult: 'success', review: REVIEW });
      expect((await statusOf('Lib')).status).toBe('held');
    });
  });

  // The blacklist is the submissions an editor rejected: status 'unpublished', with the
  // reason in status_detail (au_vetting.md step 6).
  describe('the blacklist check in pass 2', () => {
    async function reject(id: string, url: string, reason: string | null, overrides: Record<string, unknown> = {}) {
      await insertSubmission(id, url, { status: 'unpublished', status_detail: reason, resource_id: `${id}-res`, created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z', ...overrides });
    }

    // GitHub for the repositories named: each is a licensed, active repository, a fork of
    // the parent given.
    function github(repos: Record<string, { parent?: string }>): typeof fetch {
      return (async (input: string | URL | Request) => {
        const url = String(input);
        for (const [name, { parent }] of Object.entries(repos)) {
          if (url === `https://api.github.com/repos/${name}`) {
            return Response.json({
              default_branch: 'main', license: { spdx_id: 'MIT' }, pushed_at: '2026-12-01T00:00:00Z', archived: false,
              fork: Boolean(parent), ...(parent ? { parent: { full_name: parent } } : {}),
            });
          }
        }
        return new Response('Not Found', { status: 404 });
      }) as typeof fetch;
    }

    async function vet(id: string, url: string, fetchFn: typeof fetch) {
      await insertSubmission(id, url);
      const { submission } = await claim({ query, runId: 800, now: NOW });
      expect(submission?.id).toBe(id);
      const p1 = await pass1({ query, submission: submission!, now: NOW, fetchFn });
      const isGitHub = url.startsWith('https://github.com/');
      return finish({
        query, runId: 800, now: NOW, claim: submission!, pass1: p1,
        scanResult: isGitHub ? 'success' : 'skipped', review: isGitHub ? REVIEW : null,
      });
    }

    it('given a rejected submission for the same repository, when it is submitted again, then it is held, naming the rejection and its reason', async () => {
      await reject('old', 'https://github.com/me/Repo', 'Ships a keylogger.');
      const decision = await vet('new', 'https://github.com/me/Repo', github({ 'me/Repo': {} }));
      expect(decision.status).toBe('held');
      expect(decision.detail).toContain('submission old');
      expect(decision.detail).toContain('Ships a keylogger.');
      expect((await statusOf('new')).resource_id).toBeNull();
      expect(decision.record.outcome.blacklist).toMatchObject({
        checked: true,
        matches: [{ submissionId: 'old', subjectUrl: 'https://github.com/me/Repo', relation: 'same', reason: 'Ships a keylogger.' }],
      });
    });

    it('given a rejection of the same repository spelled in another case, then it is held', async () => {
      await reject('old', 'https://github.com/Me/REPO', 'Abandoned malware.');
      const decision = await vet('new', 'https://github.com/me/repo', github({ 'me/repo': {} }));
      expect(decision.status).toBe('held');
      expect(decision.detail).toContain('Abandoned malware.');
    });

    it('given a rejected repository, when a fork of it is submitted, then the fork is held, naming the related rejection', async () => {
      await reject('old', 'https://github.com/up/Lib', 'Steals credentials.');
      const decision = await vet('fork', 'https://github.com/me/Lib', github({ 'me/Lib': { parent: 'Up/lib' } }));
      expect(decision.status).toBe('held');
      expect(decision.detail).toContain('Steals credentials.');
      expect(decision.record.outcome.blacklist).toMatchObject({ checked: true, matches: [{ submissionId: 'old', relation: 'fork-of-rejected' }] });
    });

    it('given a rejected fork, when its upstream is submitted, then the upstream is held, naming the related rejection', async () => {
      await reject('old', 'https://github.com/fk/Lib', 'Fork adds a miner.', {
        autoqa_json: JSON.stringify({ outcome: { repository: { forkParent: 'me/Lib' } }, codeReview: null }),
      });
      const decision = await vet('up', 'https://github.com/me/Lib', github({ 'me/Lib': {} }));
      expect(decision.status).toBe('held');
      expect(decision.detail).toContain('Fork adds a miner.');
      expect(decision.record.outcome.blacklist).toMatchObject({ checked: true, matches: [{ submissionId: 'old', relation: 'upstream-of-rejected' }] });
    });

    it('given a rejected fork that autoQA never vetted, when its upstream is submitted, then GitHub says whose fork it is and the upstream is held', async () => {
      await reject('old', 'https://github.com/fk/Lib', 'Fork adds a miner.');
      const decision = await vet('up', 'https://github.com/me/Lib', github({ 'me/Lib': {}, 'fk/Lib': { parent: 'me/Lib' } }));
      expect(decision.status).toBe('held');
      expect(decision.record.outcome.blacklist).toMatchObject({ checked: true, matches: [{ submissionId: 'old', relation: 'upstream-of-rejected' }] });
    });

    it('given a rejection of an unrelated repository, then it is published, and the outcome records what was checked', async () => {
      await reject('old', 'https://github.com/other/Thing', 'Spam.');
      const decision = await vet('new', 'https://github.com/me/Repo', github({ 'me/Repo': {}, 'other/Thing': {} }));
      expect(decision.status).toBe('published');
      expect(decision.record.outcome.blacklist).toEqual({
        checked: true,
        against: "submissions with status 'unpublished' (an editor's rejection, its reason in status_detail)",
        rejectionsChecked: 1,
        matches: [],
      });
      expect(decision.record.outcome.repository).toEqual({ forkParent: null });
    });

    it('given a rejected non-GitHub URL, when it is submitted again, then it is held, naming the rejection as well as the editor check', async () => {
      await reject('old', 'https://example.com/tool', 'Phishing page.');
      const decision = await vet('new', 'https://example.com/tool', github({}));
      expect(decision.status).toBe('held');
      expect(decision.detail).toContain('Phishing page.');
      expect(decision.record.outcome.rules.map((r) => r.rule)).toContain('not-github');
      expect(decision.record.outcome.blacklist).toMatchObject({ checked: true, matches: [{ submissionId: 'old', relation: 'same' }] });
    });
  });

  describe('listing and the catalog load', () => {
    async function publish(id: string, url: string): Promise<string> {
      await insertSubmission(id, url);
      const { submission } = await claim({ query, runId: 700, now: NOW });
      const p1 = await pass1({ query, submission: submission!, now: NOW, fetchFn: githubStub('me', id) });
      const decision = await finish({ query, runId: 700, now: NOW, claim: submission!, pass1: p1, scanResult: 'success', review: REVIEW });
      return decision.resourceId!;
    }

    it('given published and other submissions, then only listed ones are read for the deploy, with their outcome', async () => {
      const resourceId = await publish('Pub', 'https://github.com/me/Pub');
      await insertSubmission('held', 'https://github.com/me/Held', { status: 'held', resource_id: null });
      await insertSubmission('gone', 'https://github.com/me/Gone', { status: 'unpublished', resource_id: 'gone-1' });
      const { submissions } = await listed({ query });
      expect(submissions.map((s) => [s.id, s.resourceId, s.status])).toEqual([['Pub', resourceId, 'published']]);
      expect(submissions[0].autoqa?.codeReview).toEqual(REVIEW);
    });

    it('given a published submission\'s listing in D1, when a catalog without it is loaded, then the row stays until an editor unpublishes it', async () => {
      const resourceId = await publish('Kept', 'https://github.com/me/Kept');
      const { submissions } = await listed({ query });
      const [entry] = mergeSubmittedEntries([], submissions);
      const listing = record(entry.id, entry.subjectUrl, { isStaging: true, submission: entry.submission });
      const other = record('other-1', 'https://github.com/a/other');
      await loadIntoD1(db, [other, listing]);
      expect((await all('SELECT id FROM resources ORDER BY id')).map((r) => r.id)).toEqual(['other-1', resourceId].sort());
      expect((await all(PROTECTED_IDS_SQL)).map((r) => r.resource_id)).toEqual([resourceId]);

      const kept = await loadIntoD1(db, [other]);
      expect(kept.deleted).toBe(0);
      expect((await all('SELECT id FROM resources ORDER BY id')).map((r) => r.id)).toEqual(['other-1', resourceId].sort());

      // Published after the load read the database: the delete statements keep it themselves.
      await loadIntoD1(db, [other], { readProtected: false });
      expect((await all('SELECT id FROM resources ORDER BY id')).map((r) => r.id)).toEqual(['other-1', resourceId].sort());
      await db.prepare(`INSERT INTO resources_fts(resources_fts, rank) VALUES ('integrity-check', 1)`).run();

      await db.prepare("UPDATE submissions SET status = 'unpublished' WHERE id = 'Kept'").run();
      const removed = await loadIntoD1(db, [other]);
      expect(removed.deleted).toBe(1);
      expect((await all('SELECT id FROM resources')).map((r) => r.id)).toEqual(['other-1']);
    });
  });
});

describe('given the fixture catalog with a published submission, loaded into D1 as the deploy loads it', () => {
  let root: string;
  let server: TestHarness;
  const fixture = JSON.parse(readFileSync(path.join(workerDir, 'test/fixtures/app-public/catalog.json'), 'utf8'));
  const submitted = fixture.resources.find((r: CatalogResource) => r.submission) as CatalogResource;

  beforeAll(async () => {
    const copy = copyWorkerProject('worker-autoqa-read-');
    root = copy.root;
    server = createTestHarness({ root: copy.workerRoot, workers: [{ configPath: './wrangler.jsonc' }] });
    await server.listen();
    const worker = server.getWorker<{ DB: D1Database }>();
    await worker.applyD1Migrations('DB');
    await loadIntoD1((await worker.getEnv()).DB, siteRecords(fixture, path.resolve(workerDir, '../app')));
  });

  afterAll(async () => {
    await server?.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('then /api/catalog lists it, marked as staging, and finds it by search', async () => {
    for (const search of ['', '?q=pendingtoolkit', '?category=ability-system']) {
      const body = (await (await server.fetch(`/api/catalog${search}`)).json()) as { resources: CatalogResource[] };
      expect(body.resources.find((r) => r.id === submitted.id), search).toMatchObject({ isStaging: true, submission: submitted.submission });
    }
  });

  it('then /api/resources/:id returns its record', async () => {
    const response = await server.fetch(`/api/resources/${submitted.id}`);
    expect(response.status).toBe(200);
    expect(((await response.json()) as { resource: CatalogResource }).resource).toMatchObject({ id: submitted.id, isStaging: true });
  });

  it('then the RSS feed has an item for it', async () => {
    const text = await (await server.fetch('/feeds/rss.xml?q=pendingtoolkit')).text();
    expect(text).toContain(`<title>PendingToolkit</title>`);
    expect(text).toContain(`<guid isPermaLink="false">${submitted.id}</guid>`);
  });

  it('then the MCP search_catalog tool finds it', async () => {
    const response = await server.fetch('/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-11-25' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_catalog', arguments: { q: 'pendingtoolkit' } } }),
    });
    const body = (await response.json()) as { result: { content: Array<{ text: string }> } };
    expect(JSON.parse(body.result.content[0].text).resources.map((r: { id: string }) => r.id)).toEqual([submitted.id]);
  });
});
