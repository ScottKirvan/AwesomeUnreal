import { rmSync } from 'node:fs';
import type { D1Database } from '@cloudflare/workers-types';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestHarness, type TestHarness } from 'wrangler';
import type { ActionResult, QueuePage } from '../../app/src/lib/adminQueue.js';
import { listedSubmissions, LISTED_SQL, REJECTIONS_SQL } from '../scripts/submission-store.mjs';
import { mergeSubmittedEntries } from '../../app/src/lib/submittedListings.js';
import { makeResourceId } from '../../app/src/lib/url.js';
import { forgetAccessKeys } from '../src/admin/access.js';
import type { AdminEnv } from '../src/admin/routes.js';
import { forgetInstallationToken, GITHUB_API, type Outbound } from '../src/github.js';
import { handle } from '../src/index.js';
import { accessToken, AUDIENCE, CERTS_URL, certsEndpoint, EDITOR_EMAIL, signingKey, TEAM_DOMAIN } from './accessStub.js';
import { catalogRecords } from './catalogRecords.js';
import { appKey, githubStub, INSTALLATION_ID } from './githubStub.js';
import { copyWorkerProject } from './workerProject.js';

const ORIGIN = 'https://awesomeunreal.scottkirvan.com';
const REFRESH_CLIENT_ID = 'Iv23liRefreshAppTest';
const REFRESH_KEY = appKey();
const ACCESS_KEY = signingKey('access-key-1');
const WITH_ACCESS = { ACCESS_TEAM_DOMAIN: TEAM_DOMAIN, ACCESS_AUD: AUDIENCE };
const WITH_REFRESH_APP = { GITHUB_REFRESH_APP_CLIENT_ID: REFRESH_CLIENT_ID, GITHUB_REFRESH_APP_PRIVATE_KEY: REFRESH_KEY.privateKey };
const LISTED_URL = 'https://github.com/Listed/Plugin';

function context(): ExecutionContext {
  return { waitUntil: () => {}, passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext;
}

// The network: the team's Access certs and api.github.com, with the refresh App installed
// on this repository.
function network(options: { dispatch?: () => Response } = {}) {
  const certs = certsEndpoint(() => [ACCESS_KEY]);
  const github = githubStub({
    publicKey: REFRESH_KEY.publicKey,
    clientId: REFRESH_CLIENT_ID,
    installationRepo: 'ScottKirvan/AwesomeUnreal',
    dispatch: options.dispatch,
  });
  const outbound: Outbound = async (url, init) => {
    if (url.startsWith(`${GITHUB_API}/`)) return github.outbound(url, init);
    return certs.outbound(url, init);
  };
  return { outbound, certs, github: github.requests };
}

interface Seed {
  id: string;
  status: string;
  name?: string;
  name_source?: string;
  subject_url?: string;
  category?: string;
  status_detail?: string | null;
  resource_id?: string | null;
  autoqa_json?: string | null;
  created_at?: string;
}

const HELD_OUTCOME = {
  outcome: {
    version: 1,
    runId: 77,
    evaluatedAt: '2026-12-27T10:00:00.000Z',
    rules: [{ rule: 'questionable-license', outcome: 'hold', needs: 'petition', detail: 'It has no license.' }],
    safety: { verdict: 'safe', failedChecks: [], overallScore: 81 },
    blacklist: { checked: true, against: 'submissions', rejectionsChecked: 0, matches: [] },
    repository: { forkParent: null },
  },
  codeReview: {
    scope: 'tree',
    evaluatedAt: '2026-12-27T10:00:00.000Z',
    buckets: [
      { id: 'safety', label: 'Safety', score: 100, findings: [{ bucket: 'safety', severity: 'pass', rule: 'no-secrets', message: 'ok', penalty: 0 }] },
      { id: 'style', label: 'UE Style', score: 62, findings: [] },
    ],
  },
};

describe('given the admin API on local D1, with Access tokens verified against stubbed team keys', () => {
  let root: string;
  let server: TestHarness;
  let env: AdminEnv;
  let db: D1Database;

  async function seed(row: Seed) {
    const url = row.subject_url ?? `https://github.com/someone/${row.id}`;
    await db
      .prepare(
        `INSERT INTO submissions (id, name, name_source, description, submitted_url, subject_url, category, status, status_detail, resource_id, autoqa_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        row.id,
        row.name ?? `Name ${row.id}`,
        row.name_source ?? 'github',
        `Description of ${row.id}.`,
        url,
        url,
        row.category ?? 'AI',
        row.status,
        row.status_detail ?? null,
        row.resource_id ?? null,
        row.autoqa_json ?? null,
        row.created_at ?? '2026-12-27T00:00:00.000Z',
        row.created_at ?? '2026-12-27T00:00:00.000Z',
      )
      .run();
  }

  async function submission(id: string) {
    return db.prepare('SELECT * FROM submissions WHERE id = ?').bind(id).first<Record<string, unknown>>();
  }

  async function actions() {
    return (await db.prepare('SELECT * FROM admin_actions ORDER BY created_at, id').all<Record<string, unknown>>()).results;
  }

  async function call(
    method: string,
    path: string,
    options: { body?: unknown; token?: string | null; env?: Partial<AdminEnv>; net?: ReturnType<typeof network>; origin?: string | null } = {},
  ) {
    const net = options.net ?? network();
    const headers = new Headers();
    const token = options.token === undefined ? accessToken(ACCESS_KEY) : options.token;
    if (token !== null) headers.set('cf-access-jwt-assertion', token);
    if (options.body !== undefined) headers.set('content-type', 'application/json');
    const origin = options.origin === undefined ? ORIGIN : options.origin;
    if (origin !== null && method !== 'GET') headers.set('origin', origin);
    const request = new Request(`${ORIGIN}${path}`, {
      method,
      headers,
      ...(options.body !== undefined && { body: typeof options.body === 'string' ? options.body : JSON.stringify(options.body) }),
    });
    const testEnv = { ...env, ...WITH_ACCESS, ...options.env } as AdminEnv;
    const response = await handle(request, testEnv as unknown as Env, context(), {} as Cache, net.outbound);
    const text = await response.text();
    return { response, body: (text ? JSON.parse(text) : null) as Record<string, unknown>, net };
  }

  const queue = async (query = '', options: Parameters<typeof call>[2] = {}) => {
    const { response, body } = await call('GET', `/api/admin/queue${query}`, options);
    return { response, page: body as unknown as QueuePage };
  };

  beforeAll(async () => {
    const copy = copyWorkerProject('worker-admin-');
    root = copy.root;
    server = createTestHarness({ root: copy.workerRoot, workers: [{ configPath: './wrangler.jsonc' }] });
    await server.listen();
  });

  beforeEach(async () => {
    forgetAccessKeys();
    forgetInstallationToken();
    await server.reset();
    const worker = server.getWorker<AdminEnv>();
    await worker.applyD1Migrations('DB');
    env = await worker.getEnv();
    db = env.DB as unknown as D1Database;
    const [listed, other] = catalogRecords(2);
    for (const record of [
      { ...listed, subjectUrl: LISTED_URL, category: 'AI', categorySlug: 'ai' },
      { ...other, subjectUrl: 'https://example.test/tools/other', category: 'Editor Utilities', categorySlug: 'editor-utilities' },
    ]) {
      await db.prepare('INSERT INTO resources (id, record_json) VALUES (?, ?)').bind(record.id, JSON.stringify(record)).run();
    }
  });

  afterAll(async () => {
    await server?.close();
    rmSync(root, { recursive: true, force: true });
  });

  const ROUTES: [string, string, unknown?][] = [
    ['GET', '/api/admin/queue'],
    ['PATCH', '/api/admin/submissions/s1', { name: 'X' }],
    ['POST', '/api/admin/submissions/s1/accept', {}],
    ['POST', '/api/admin/submissions/s1/reject', { reason: 'Spam' }],
    ['GET', '/api/admin/anything-else'],
    ['GET', '/admin/'],
    ['GET', '/admin/index.html'],
  ];

  describe('when the Access team domain and audience tag are not configured', () => {
    it.each(ROUTES)('then %s %s refuses with 503 not_configured, even with a valid token', async (method, path, body) => {
      await seed({ id: 's1', status: 'held' });
      const { response, body: answer } = await call(method, path, { body, env: { ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '' } });
      expect(response.status).toBe(503);
      expect(answer.error).toBe('not_configured');
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect((await submission('s1'))?.status).toBe('held');
    });

    it("then the deployed config's empty vars are what it reads, so main deploys before Access is set up", async () => {
      expect(env.ACCESS_TEAM_DOMAIN).toBe('');
      expect(env.ACCESS_AUD).toBe('');
      const request = new Request(`${ORIGIN}/api/admin/queue`, { headers: { 'cf-access-jwt-assertion': accessToken(ACCESS_KEY) } });
      const response = await handle(request, env as unknown as Env, context(), {} as Cache, network().outbound);
      expect(response.status).toBe(503);
    });
  });

  describe('when a request reaches the Worker without a valid Access token (as if it bypassed Access)', () => {
    const now = Date.now();
    const refusals: [string, string | null, number, string][] = [
      ['no token', null, 401, 'access_required'],
      ['an expired token', accessToken(ACCESS_KEY, { claims: { exp: Math.floor(now / 1000) - 5 } }), 403, 'access_denied'],
      ['a token for another application', accessToken(ACCESS_KEY, { claims: { aud: ['other-app'] } }), 403, 'access_denied'],
      ['a token from another team', accessToken(ACCESS_KEY, { claims: { iss: 'https://evil.cloudflareaccess.com' } }), 403, 'access_denied'],
      ['a forged token', accessToken(ACCESS_KEY, { signWith: signingKey('access-key-1').privateKey }), 403, 'access_denied'],
      ['a token with no email', accessToken(ACCESS_KEY, { claims: { email: undefined } }), 403, 'access_denied'],
      ['a token that is not a JWT', 'not-a-jwt', 403, 'access_denied'],
    ];

    for (const [label, token, status, error] of refusals) {
      it.each(ROUTES)(`then with ${label}, %s %s is refused and nothing changes`, async (method, path, body) => {
        await seed({ id: 's1', status: 'held' });
        const assets = vi.fn(async () => new Response('dashboard'));
        const { response, body: answer } = await call(method, path, { body, token, env: { ASSETS: { fetch: assets } as unknown as Fetcher } });
        expect(response.status).toBe(status);
        expect(answer.error).toBe(error);
        expect(assets).not.toHaveBeenCalled();
        expect((await submission('s1'))?.status).toBe('held');
        expect(await actions()).toEqual([]);
      });
    }

    it("then a valid token's email is not taken from a plain header instead", async () => {
      const { response } = await call('GET', '/api/admin/queue', { token: null, env: {} });
      expect(response.status).toBe(401);
    });
  });

  describe('when Access keys cannot be read and none are cached', () => {
    it('then admin requests answer 503 access_unavailable', async () => {
      const net = network();
      net.certs.fail(true);
      const { response, body } = await call('GET', '/api/admin/queue', { net });
      expect(response.status).toBe(503);
      expect(body.error).toBe('access_unavailable');
    });
  });

  describe('when a verified editor uses the admin routes', () => {
    it('then the queue page is served from the static assets', async () => {
      const assets = vi.fn(async () => new Response('dashboard'));
      const testEnv = { ...env, ...WITH_ACCESS, ASSETS: { fetch: assets } as unknown as Fetcher };
      for (const path of ['/admin/', '/admin/index.html']) {
        const request = new Request(`${ORIGIN}${path}`, { headers: { 'cf-access-jwt-assertion': accessToken(ACCESS_KEY) } });
        const response = await handle(request, testEnv as unknown as Env, context(), {} as Cache, network().outbound);
        expect(response.status).toBe(200);
        expect(await response.text()).toBe('dashboard');
      }
      expect(assets).toHaveBeenCalledTimes(2);
      expect(new URL((assets.mock.calls[1] as unknown as [Request])[0].url).pathname).toBe('/admin/');
    });

    it('then the Stage 1 badge page is not gated by the Worker (Access still covers /admin/* at the edge)', async () => {
      const assets = vi.fn(async () => new Response('badges'));
      const request = new Request(`${ORIGIN}/admin/badges/`);
      const response = await handle(request, { ...env, ASSETS: { fetch: assets } } as unknown as Env, context(), {} as Cache, network().outbound);
      expect(response.status).toBe(200);
    });

    it("then the team's keys are fetched once for many requests, not on every request", async () => {
      const net = network();
      for (let i = 0; i < 4; i++) expect((await call('GET', '/api/admin/queue', { net })).response.status).toBe(200);
      expect(net.certs.fetched).toEqual([CERTS_URL]);
    });

    it('then a change sent from another site is refused', async () => {
      await seed({ id: 's1', status: 'held' });
      const { response, body } = await call('POST', '/api/admin/submissions/s1/accept', { body: {}, origin: 'https://evil.example' });
      expect(response.status).toBe(403);
      expect(body.error).toBe('cross_origin');
      expect((await submission('s1'))?.status).toBe('held');
    });

    it('then a wrong method is a 405 naming the allowed one', async () => {
      const accept = await call('GET', '/api/admin/submissions/s1/accept');
      expect(accept.response.status).toBe(405);
      expect(accept.response.headers.get('allow')).toBe('POST');
      const edit = await call('POST', '/api/admin/submissions/s1', { body: {} });
      expect(edit.response.headers.get('allow')).toBe('PATCH');
      const list = await call('POST', '/api/admin/queue', { body: {} });
      expect(list.response.headers.get('allow')).toBe('GET, HEAD');
    });
  });

  describe('when an editor opens the queue', () => {
    beforeEach(async () => {
      await seed({ id: 'held', status: 'held', status_detail: 'It has no license.', autoqa_json: JSON.stringify(HELD_OUTCOME), created_at: '2026-12-27T05:00:00.000Z' });
      await seed({ id: 'failed', status: 'autoqa_failed', status_detail: 'autoQA run 9 stopped before it finished.', created_at: '2026-12-27T04:00:00.000Z' });
      await seed({ id: 'pending', status: 'published', resource_id: 'someone-pending-abc123', created_at: '2026-12-27T03:00:00.000Z' });
      await seed({ id: 'typed', status: 'received', name_source: 'submitter', subject_url: 'https://example.com/typed', created_at: '2026-12-27T06:00:00.000Z' });
      // Not in the queue: in the README already, vetting still under way, or rejected.
      const [readme] = catalogRecords(1).map((r) => ({ ...r, id: 'in-readme-id', subjectUrl: 'https://github.com/someone/readme' }));
      await db.prepare('INSERT INTO resources (id, record_json) VALUES (?, ?)').bind(readme.id, JSON.stringify(readme)).run();
      await seed({ id: 'readme', status: 'published', resource_id: 'in-readme-id', subject_url: 'https://github.com/someone/readme', created_at: '2026-12-27T07:00:00.000Z' });
      await seed({ id: 'vetting', status: 'received', created_at: '2026-12-27T08:00:00.000Z' });
      await seed({ id: 'rejected', status: 'unpublished', name_source: 'submitter', status_detail: 'Spam', subject_url: 'https://example.com/spam' });
    });

    it('then it lists every submission that needs a human, newest first, with why', async () => {
      const { response, page } = await queue();
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(page.editor).toBe(EDITOR_EMAIL);
      expect(page.total).toBe(4);
      expect(page.submissions.map((s) => [s.id, s.reasons])).toEqual([
        ['typed', ['typed_name']],
        ['held', ['held']],
        ['failed', ['autoqa_failed']],
        ['pending', ['pending']],
      ]);
    });

    it("then each shows its name, URL, category, description, name source, autoQA's outcome, scores and timestamps", async () => {
      const { page } = await queue();
      const held = page.submissions.find((s) => s.id === 'held');
      expect(held).toEqual({
        id: 'held',
        name: 'Name held',
        nameSource: 'github',
        url: 'https://github.com/someone/held',
        subjectUrl: 'https://github.com/someone/held',
        category: 'AI',
        description: 'Description of held.',
        status: 'held',
        statusDetail: 'It has no license.',
        resourceId: null,
        inReadme: false,
        reasons: ['held'],
        autoqa: HELD_OUTCOME.outcome,
        scores: [
          { id: 'safety', label: 'Safety', score: 100 },
          { id: 'style', label: 'UE Style', score: 62 },
        ],
        createdAt: '2026-12-27T05:00:00.000Z',
        updatedAt: '2026-12-27T05:00:00.000Z',
        history: [],
      });
      expect(page.submissions.find((s) => s.id === 'failed')).toMatchObject({ autoqa: null, scores: [], statusDetail: 'autoQA run 9 stopped before it finished.' });
      expect(page.submissions.find((s) => s.id === 'typed')).toMatchObject({ nameSource: 'submitter' });
    });

    it("then a published listing still marked as a submission in D1 is pending, and one the README took over is not", async () => {
      const record = { ...catalogRecords(1)[0], id: 'someone-pending-abc123', subjectUrl: 'https://github.com/someone/pending', submission: { id: 'pending', autoqa: null } };
      await db.prepare('INSERT INTO resources (id, record_json) VALUES (?, ?)').bind(record.id, JSON.stringify(record)).run();
      const { page } = await queue();
      expect(page.submissions.find((s) => s.id === 'pending')).toMatchObject({ reasons: ['pending'], inReadme: false });
      expect(page.submissions.find((s) => s.id === 'readme')).toBeUndefined();
    });

    it('then it is read from D1 at request time: a submission autoQA holds afterwards is in the next load', async () => {
      await db.prepare("UPDATE submissions SET status = 'held' WHERE id = 'vetting'").run();
      expect((await queue()).page.submissions.map((s) => s.id)).toContain('vetting');
    });

    it('then it pages with limit and offset, and gives the total', async () => {
      const { page } = await queue('?limit=2&offset=1');
      expect(page).toMatchObject({ total: 4, offset: 1, limit: 2 });
      expect(page.submissions.map((s) => s.id)).toEqual(['held', 'failed']);
      expect((await queue('?limit=0')).response.status).toBe(400);
      expect((await queue('?limit=101')).response.status).toBe(400);
      expect((await queue('?offset=-1')).response.status).toBe(400);
    });

    it("then it offers the catalog's categories and says whether the Worker can start a deploy", async () => {
      expect((await queue()).page).toMatchObject({ categories: ['AI', 'Editor Utilities'], deploys: false });
      expect((await queue('', { env: WITH_REFRESH_APP })).page.deploys).toBe(true);
      expect((await queue('', { env: { ...WITH_REFRESH_APP, SITE_ENV: 'staging' } as Partial<AdminEnv> })).page.deploys).toBe(false);
      expect((await queue('', { env: { ...WITH_REFRESH_APP, SITE_ENV: 'staging', DEPLOY_REF: 'feat/x' } as Partial<AdminEnv> })).page.deploys).toBe(true);
    });
  });

  const accept = (id: string, options: Parameters<typeof call>[2] = {}) => call('POST', `/api/admin/submissions/${id}/accept`, { body: {}, ...options });
  const reject = (id: string, reason: unknown, options: Parameters<typeof call>[2] = {}) =>
    call('POST', `/api/admin/submissions/${id}/reject`, { body: reason === undefined ? {} : { reason }, ...options });
  const edit = (id: string, body: unknown, options: Parameters<typeof call>[2] = {}) => call('PATCH', `/api/admin/submissions/${id}`, { body, ...options });

  describe('when an editor accepts a held submission', () => {
    beforeEach(() => seed({ id: 'held', status: 'held', status_detail: 'It has no license.', autoqa_json: JSON.stringify(HELD_OUTCOME) }));

    it('then it is published under the id autoQA would give it, and the next deploy lists it as an autoQA-published one', async () => {
      const { response, body } = await accept('held');
      expect(response.status).toBe(200);
      const row = await submission('held');
      const id = makeResourceId('https://github.com/someone/held', 'Name held');
      expect(row).toMatchObject({ status: 'published', status_detail: null, resource_id: id, autoqa_json: JSON.stringify(HELD_OUTCOME) });
      const result = body as unknown as ActionResult;
      expect(result.submission).toMatchObject({ status: 'published', resourceId: id, reasons: ['pending'] });
      expect(result.inQueue).toBe(true);

      const listed = listedSubmissions((await db.prepare(LISTED_SQL).all<Record<string, unknown>>()).results);
      expect(listed.map((s) => [s.id, s.resourceId])).toEqual([['held', id]]);
      expect(mergeSubmittedEntries([], listed)).toMatchObject([{ id, isStaging: true, submission: { id: 'held', autoqa: HELD_OUTCOME.outcome } }]);
    });

    it("then it is recorded in admin_actions with the editor's email from the token, what changed and when", async () => {
      await accept('held');
      const [action] = await actions();
      expect(action).toMatchObject({ actor_email: EDITOR_EMAIL, action: 'submission_accept', target_id: 'held', created_at: expect.stringMatching(/^2\d{3}-/) });
      expect(JSON.parse(String(action.detail_json))).toEqual({
        from: { status: 'held', statusDetail: 'It has no license.' },
        to: { status: 'published', resourceId: makeResourceId('https://github.com/someone/held', 'Name held') },
      });
      const { page } = await queue();
      expect(page.submissions.find((s) => s.id === 'held')?.history).toEqual([
        { action: 'submission_accept', actorEmail: EDITOR_EMAIL, createdAt: action.created_at, detail: JSON.parse(String(action.detail_json)) },
      ]);
    });

    it('then a README takeover keeps the same id: the catalog already lists its subject, so it publishes under that id', async () => {
      await seed({ id: 'listed', status: 'held', subject_url: 'https://github.com/listed/plugin' });
      await accept('listed');
      const listing = await db.prepare('SELECT id FROM resources WHERE subject_url = ?').bind(LISTED_URL).first<{ id: string }>();
      expect((await submission('listed'))?.resource_id).toBe(listing?.id);
    });

    it('then, without the refresh GitHub App, the change is saved and it says the site shows it at the next deploy', async () => {
      const { body, net } = await accept('held');
      expect(body.deploy).toEqual({ status: 'not_configured' });
      expect(net.github).toEqual([]);
    });

    it("then, with the refresh GitHub App, it starts this environment's deploy with a token narrowed to Actions on this repository", async () => {
      const { body, net } = await accept('held', { env: WITH_REFRESH_APP });
      expect(body.deploy).toEqual({ status: 'started' });
      expect(net.github.map((r) => `${r.method} ${r.path}`)).toEqual([
        'GET /repos/ScottKirvan/AwesomeUnreal/installation',
        `POST /app/installations/${INSTALLATION_ID}/access_tokens`,
        'POST /repos/ScottKirvan/AwesomeUnreal/actions/workflows/deploy.yml/dispatches',
      ]);
      expect(net.github[1].body).toEqual({ repositories: ['AwesomeUnreal'], permissions: { actions: 'write' } });
      expect(net.github[2].body).toEqual({ ref: 'main', inputs: { enrich_mode: 'incremental', deploy_target: 'production' } });
    });

    it('then staging redeploys the branch it was deployed from', async () => {
      const { body, net } = await accept('held', { env: { ...WITH_REFRESH_APP, SITE_ENV: 'staging', DEPLOY_REF: 'feat/admin-editor-queue' } as Partial<AdminEnv> });
      expect(body.deploy).toEqual({ status: 'started' });
      expect(net.github[2].body).toEqual({ ref: 'feat/admin-editor-queue', inputs: { enrich_mode: 'incremental', deploy_target: 'staging' } });
    });

    it('then, when GitHub refuses the dispatch, the change is still saved and the failure is reported', async () => {
      const net = network({ dispatch: () => Response.json({ message: 'Server Error' }, { status: 502 }) });
      const { response, body } = await accept('held', { env: WITH_REFRESH_APP, net });
      expect(response.status).toBe(200);
      expect(body.deploy).toEqual({ status: 'failed', message: 'GitHub answered 502 to the dispatch request' });
      expect((await submission('held'))?.status).toBe('published');
    });
  });

  describe('when an editor accepts a submission autoQA could not finish', () => {
    it('then it is published with the record autoQA left (none here), so the listing shows it was not fully vetted', async () => {
      await seed({ id: 'failed', status: 'autoqa_failed', status_detail: 'Pass 2: the code review did not finish.' });
      const { response } = await accept('failed');
      expect(response.status).toBe(200);
      expect(await submission('failed')).toMatchObject({ status: 'published', autoqa_json: null, resource_id: makeResourceId('https://github.com/someone/failed', 'Name failed') });
      const listed = listedSubmissions((await db.prepare(LISTED_SQL).all<Record<string, unknown>>()).results);
      expect(mergeSubmittedEntries([], listed)).toMatchObject([{ submission: { id: 'failed', autoqa: null } }]);
    });

    it('then, when another submission of the same resource is already pending, it is refused and nothing is recorded', async () => {
      await seed({ id: 'failed', status: 'autoqa_failed', subject_url: 'https://github.com/someone/same' });
      await seed({ id: 'again', status: 'received', subject_url: 'https://github.com/Someone/Same' });
      const { response, body } = await accept('failed');
      expect(response.status).toBe(409);
      expect(body.error).toBe('duplicate');
      expect((await submission('failed'))?.status).toBe('autoqa_failed');
      expect(await actions()).toEqual([]);
    });
  });

  describe('when an editor accepts a flagged submission that is already published', () => {
    it('then it stays published, the confirmation is recorded, and no deploy is needed', async () => {
      await seed({ id: 'typed', status: 'published', name_source: 'submitter', resource_id: 'typed-abc123' });
      const { response, body, net } = await accept('typed', { env: WITH_REFRESH_APP });
      expect(response.status).toBe(200);
      expect(body.deploy).toEqual({ status: 'not_needed' });
      expect(net.github).toEqual([]);
      expect(await submission('typed')).toMatchObject({ status: 'published', resource_id: 'typed-abc123' });
      expect(await actions()).toMatchObject([{ action: 'submission_accept', detail_json: JSON.stringify({ confirmed: 'published' }) }]);
    });
  });

  describe('when an editor accepts something there is nothing to accept on', () => {
    it('then one still with autoQA, or already rejected, is refused', async () => {
      await seed({ id: 'r', status: 'received' });
      await seed({ id: 'u', status: 'unpublished' });
      for (const id of ['r', 'u']) {
        const { response, body } = await accept(id);
        expect(response.status).toBe(409);
        expect(body.error).toBe('invalid_status');
      }
      expect(await actions()).toEqual([]);
    });

    it('then an unknown submission is a 404', async () => {
      expect((await accept('missing')).response.status).toBe(404);
    });
  });

  describe('when an editor rejects a submission', () => {
    it('then a reason is required', async () => {
      await seed({ id: 'held', status: 'held' });
      for (const reason of [undefined, '', '   ', 42]) {
        const { response, body } = await reject('held', reason);
        expect(response.status).toBe(400);
        expect(body).toMatchObject({ error: 'invalid_field', field: 'reason' });
      }
      expect((await submission('held'))?.status).toBe('held');
    });

    it("then it is unpublished with the reason, recorded, and part of the blacklist autoQA checks", async () => {
      await seed({ id: 'held', status: 'held', status_detail: 'It has no license.' });
      const { response, body } = await reject('held', ' Bundles a\ncrypto miner. ');
      expect(response.status).toBe(200);
      expect(body).toMatchObject({ inQueue: false, deploy: { status: 'not_needed' } });
      expect(await submission('held')).toMatchObject({ status: 'unpublished', status_detail: 'Bundles a crypto miner.' });
      const rejections = (await db.prepare(REJECTIONS_SQL).all<Record<string, unknown>>()).results;
      expect(rejections).toMatchObject([{ id: 'held', subject_url: 'https://github.com/someone/held', status_detail: 'Bundles a crypto miner.' }]);
      const [action] = await actions();
      expect(action).toMatchObject({ actor_email: EDITOR_EMAIL, action: 'submission_reject', target_id: 'held' });
      expect(JSON.parse(String(action.detail_json))).toEqual({
        from: { status: 'held', statusDetail: 'It has no license.' },
        to: { status: 'unpublished' },
        reason: 'Bundles a crypto miner.',
      });
    });

    it('then a published one leaves the listed submissions, and a deploy is started to take it off the site', async () => {
      await seed({ id: 'pub', status: 'published', resource_id: 'someone-pub-abc123' });
      const { body } = await reject('pub', 'Not an Unreal resource.', { env: WITH_REFRESH_APP });
      expect(body.deploy).toEqual({ status: 'started' });
      expect((await db.prepare(LISTED_SQL).all()).results).toEqual([]);
    });

    it('then one already rejected is refused', async () => {
      await seed({ id: 'u', status: 'unpublished' });
      expect((await reject('u', 'Again')).response.status).toBe(409);
    });
  });

  describe('when an editor corrects a submission', () => {
    it('then the name (even a GitHub-derived one), description and category are saved and recorded', async () => {
      await seed({ id: 'held', status: 'held', name: 'rope-physics' });
      const { response, body } = await edit('held', { name: 'Rope Physics', description: 'Verlet rope\nsimulation.', category: 'Editor Utilities' });
      expect(response.status).toBe(200);
      expect(body).toMatchObject({ deploy: { status: 'not_needed' }, submission: { name: 'Rope Physics', nameSource: 'github' } });
      expect(await submission('held')).toMatchObject({ name: 'Rope Physics', description: 'Verlet rope simulation.', category: 'Editor Utilities', status: 'held' });
      const [action] = await actions();
      expect(action).toMatchObject({ action: 'submission_edit', actor_email: EDITOR_EMAIL });
      expect(JSON.parse(String(action.detail_json))).toEqual({
        status: 'held',
        changes: {
          name: { from: 'rope-physics', to: 'Rope Physics' },
          description: { from: 'Description of held.', to: 'Verlet rope simulation.' },
          category: { from: 'AI', to: 'Editor Utilities' },
        },
      });
    });

    it('then a published one is changed in the listed submissions the next deploy reads, and a deploy starts', async () => {
      await seed({ id: 'pub', status: 'published', resource_id: 'someone-pub-abc123' });
      const { body } = await edit('pub', { name: 'Better Name' }, { env: WITH_REFRESH_APP });
      expect(body.deploy).toEqual({ status: 'started' });
      const [listed] = listedSubmissions((await db.prepare(LISTED_SQL).all<Record<string, unknown>>()).results);
      expect(listed).toMatchObject({ name: 'Better Name', resourceId: 'someone-pub-abc123' });
    });

    it("then a description over the form's 300 characters, or an unknown category, is refused", async () => {
      await seed({ id: 'held', status: 'held' });
      expect((await edit('held', { description: 'x'.repeat(301) })).body).toMatchObject({ error: 'invalid_field', field: 'description' });
      expect((await edit('held', { category: 'Not A Category' })).body).toMatchObject({ error: 'invalid_field', field: 'category' });
      expect((await edit('held', { url: 'https://elsewhere.example' })).body).toMatchObject({ error: 'invalid_field', field: 'url' });
      expect((await submission('held'))?.description).toBe('Description of held.');
      expect(await actions()).toEqual([]);
    });

    it('then an edit that changes nothing records nothing', async () => {
      await seed({ id: 'held', status: 'held' });
      const { response, body } = await edit('held', { name: 'Name held' });
      expect(response.status).toBe(200);
      expect(body.deploy).toEqual({ status: 'not_needed' });
      expect(await actions()).toEqual([]);
    });

    it('then a body that is not JSON is refused', async () => {
      await seed({ id: 'held', status: 'held' });
      expect((await edit('held', 'not json')).response.status).toBe(400);
    });
  });
});
