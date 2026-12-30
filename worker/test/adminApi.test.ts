import { rmSync } from 'node:fs';
import type { D1Database } from '@cloudflare/workers-types';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestHarness, type TestHarness } from 'wrangler';
import type { ActionResult, QueuePage } from '../../app/src/lib/adminQueue.js';
import { listedSubmissions, LISTED_SQL, REJECTIONS_SQL } from '../scripts/submission-store.mjs';
import { LISTED_STATUSES, mergeSubmittedEntries } from '../../app/src/lib/submittedListings.js';
import { makeResourceId } from '../../app/src/lib/url.js';
import type { AdminEnv } from '../src/admin/routes.js';
import { generateDpopKeyPair } from '../src/auth/atprotoOAuth.js';
import { buildSessionCookie, createOAuthSession, signSessionToken, upsertAccount } from '../src/auth/session.js';
import { forgetInstallationToken, GITHUB_API, type Outbound } from '../src/github.js';
import { handle } from '../src/index.js';
import { catalogRecords } from './catalogRecords.js';
import { d1Baseline } from './freshState.js';
import { appKey, githubStub, INSTALLATION_ID } from './githubStub.js';
import { copyWorkerProject } from './workerProject.js';

const ORIGIN = 'https://awesomeunreal.scottkirvan.com';
const SESSION_SECRET = 'test-session-secret-for-admin-api';
const EDITOR_DID = 'did:plc:editor1';
const EDITOR_HANDLE = 'editor.example.com';
const REFRESH_CLIENT_ID = 'Iv23liRefreshAppTest';
const REFRESH_KEY = appKey();
const WITH_REFRESH_APP = { GITHUB_REFRESH_APP_CLIENT_ID: REFRESH_CLIENT_ID, GITHUB_REFRESH_APP_PRIVATE_KEY: REFRESH_KEY.privateKey };
const LISTED_URL = 'https://github.com/Listed/Plugin';

function context(): ExecutionContext {
  return { waitUntil: () => {}, passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext;
}

// api.github.com, with the refresh App installed on this repository.
function network(options: { dispatch?: () => Response } = {}) {
  const github = githubStub({
    publicKey: REFRESH_KEY.publicKey,
    clientId: REFRESH_CLIENT_ID,
    installationRepo: 'ScottKirvan/AwesomeUnreal',
    dispatch: options.dispatch,
  });
  const outbound: Outbound = async (url, init) => {
    if (url.startsWith(`${GITHUB_API}/`)) return github.outbound(url, init);
    throw new Error(`unexpected request to ${url}`);
  };
  return { outbound, github: github.requests };
}

interface Account {
  did: string;
  handle?: string;
  roles?: string[];
  scopes?: string[];
  suspended?: boolean;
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

describe('given the admin API on local D1, with real sessions and site permissions', () => {
  let root: string;
  let server: TestHarness;
  let env: AdminEnv;
  let db: D1Database;
  let restoreMigrated: () => Promise<void>;

  let editorCookie: string;

  // A signed-in account as the OAuth callback leaves it: its accounts row, its grants and an
  // oauth_sessions row, with the signed session cookie the browser sends.
  async function signIn(account: Account): Promise<string> {
    const handleName = account.handle ?? null;
    await upsertAccount(env.DB, account.did, new Date().toISOString(), handleName);
    if (account.suspended) await db.prepare("UPDATE accounts SET status = 'suspended' WHERE did = ?").bind(account.did).run();
    for (const role of account.roles ?? []) {
      await db.prepare('INSERT INTO role_grants (did, role, granted_by_did, granted_at) VALUES (?, ?, ?, ?)').bind(account.did, role, 'did:plc:owner', '2026-12-01T00:00:00.000Z').run();
    }
    for (const scope of account.scopes ?? []) {
      await db.prepare('INSERT INTO ops_scopes (did, scope, granted_by_did, granted_at) VALUES (?, ?, ?, ?)').bind(account.did, scope, 'did:plc:owner', '2026-12-01T00:00:00.000Z').run();
    }
    const sessionId = crypto.randomUUID();
    await createOAuthSession(env.DB, {
      sessionId,
      did: account.did,
      handle: handleName,
      pdsUrl: 'https://pds.example.com',
      issuer: 'https://auth.example.com',
      accessToken: 'access-token',
      refreshToken: 'refresh-token',
      dpopJwkJson: (await generateDpopKeyPair()).privateJwkJson,
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    });
    return buildSessionCookie(await signSessionToken(sessionId, SESSION_SECRET), ORIGIN).split(';')[0];
  }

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
    options: { body?: unknown; cookie?: string | null; env?: Partial<AdminEnv>; net?: ReturnType<typeof network>; origin?: string | null } = {},
  ) {
    const net = options.net ?? network();
    const headers = new Headers();
    const cookie = options.cookie === undefined ? editorCookie : options.cookie;
    if (cookie !== null) headers.set('cookie', cookie);
    if (options.body !== undefined) headers.set('content-type', 'application/json');
    const origin = options.origin === undefined ? ORIGIN : options.origin;
    if (origin !== null && method !== 'GET') headers.set('origin', origin);
    const request = new Request(`${ORIGIN}${path}`, {
      method,
      headers,
      ...(options.body !== undefined && { body: typeof options.body === 'string' ? options.body : JSON.stringify(options.body) }),
    });
    const testEnv = { ...env, SESSION_SECRET, ...options.env } as AdminEnv;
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
    const worker = server.getWorker<AdminEnv>();
    await worker.applyD1Migrations('DB');
    env = await worker.getEnv();
    db = env.DB as unknown as D1Database;
    restoreMigrated = await d1Baseline(db);
  });

  beforeEach(async () => {
    forgetInstallationToken();
    await restoreMigrated();
    const [listed, other] = catalogRecords(2);
    for (const record of [
      { ...listed, subjectUrl: LISTED_URL, category: 'AI', categorySlug: 'ai' },
      { ...other, subjectUrl: 'https://example.test/tools/other', category: 'Editor Utilities', categorySlug: 'editor-utilities' },
    ]) {
      await db.prepare('INSERT INTO resources (id, record_json) VALUES (?, ?)').bind(record.id, JSON.stringify(record)).run();
    }
    editorCookie = await signIn({ did: EDITOR_DID, handle: EDITOR_HANDLE, roles: ['editor'] });
  });

  afterAll(async () => {
    await server?.close();
    rmSync(root, { recursive: true, force: true });
  });

  const accept = (id: string, options: Parameters<typeof call>[2] = {}) => call('POST', `/api/admin/submissions/${id}/accept`, { body: {}, ...options });
  const reject = (id: string, reason: unknown, options: Parameters<typeof call>[2] = {}) =>
    call('POST', `/api/admin/submissions/${id}/reject`, { body: reason === undefined ? {} : { reason }, ...options });
  const edit = (id: string, body: unknown, options: Parameters<typeof call>[2] = {}) => call('PATCH', `/api/admin/submissions/${id}`, { body, ...options });
  const undoReject = (id: string, options: Parameters<typeof call>[2] = {}) => call('POST', `/api/admin/submissions/${id}/undo-reject`, { body: {}, ...options });

  const ROUTES: [string, string, unknown?][] = [
    ['GET', '/api/admin/queue'],
    ['PATCH', '/api/admin/submissions/s1', { name: 'X' }],
    ['POST', '/api/admin/submissions/s1/accept', {}],
    ['POST', '/api/admin/submissions/s1/reject', { reason: 'Spam' }],
    ['POST', '/api/admin/submissions/s1/undo-reject', {}],
    ['GET', '/api/admin/anything-else'],
  ];

  describe('when a visitor is signed out', () => {
    it.each(ROUTES)('then %s %s answers 401 unauthenticated and nothing changes', async (method, path, body) => {
      await seed({ id: 's1', status: 'held' });
      const { response, body: answer } = await call(method, path, { body, cookie: null });
      expect(response.status).toBe(401);
      expect(answer.error).toBe('unauthenticated');
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect((await submission('s1'))?.status).toBe('held');
      expect(await actions()).toEqual([]);
    });

    it('then a forged or tampered session cookie counts as signed out', async () => {
      // The signature's last base64url character also holds two padding bits, so changing it
      // can leave the decoded signature as it was; its first character is all signature bits.
      const dot = editorCookie.lastIndexOf('.');
      const flip = (c: string) => (c === 'A' ? 'B' : 'A');
      const tamperedSignature = `${editorCookie.slice(0, dot + 1)}${flip(editorCookie[dot + 1])}${editorCookie.slice(dot + 2)}`;
      const eq = editorCookie.indexOf('=');
      const tamperedPayload = `${editorCookie.slice(0, eq + 1)}${flip(editorCookie[eq + 1])}${editorCookie.slice(eq + 2)}`;
      expect((await call('GET', '/api/admin/queue', { cookie: tamperedSignature })).response.status).toBe(401);
      expect((await call('GET', '/api/admin/queue', { cookie: tamperedPayload })).response.status).toBe(401);
      expect((await call('GET', '/api/admin/queue', { env: { SESSION_SECRET: 'another-secret' } })).response.status).toBe(401);
    });
  });

  const refused: [string, Account, string][] = [
    ['a member with no role', { did: 'did:plc:member1' }, 'forbidden'],
    ['a moderator', { did: 'did:plc:mod1', roles: ['mod'] }, 'forbidden'],
    ['an ops account without the edit scope', { did: 'did:plc:ops1', roles: ['ops'], scopes: ['backend', 'mod'] }, 'forbidden'],
    ['an edit scope without the ops role', { did: 'did:plc:scope1', scopes: ['edit'] }, 'forbidden'],
    ['a suspended editor', { did: 'did:plc:suspended1', roles: ['editor'], suspended: true }, 'account_suspended'],
    ['a suspended owner', { did: 'did:plc:suspended2', roles: ['owner'], suspended: true }, 'account_suspended'],
  ];

  for (const [label, account, error] of refused) {
    describe(`when ${label} is signed in`, () => {
      it.each(ROUTES)('then %s %s answers 403 and nothing changes', async (method, path, body) => {
        await seed({ id: 's1', status: 'held' });
        const cookie = await signIn(account);
        const { response, body: answer } = await call(method, path, { body, cookie });
        expect(response.status).toBe(403);
        expect(answer.error).toBe(error);
        expect((await submission('s1'))?.status).toBe('held');
        expect(await actions()).toEqual([]);
      });
    });
  }

  const allowed: [string, Account][] = [
    ['an editor', { did: 'did:plc:editor2', roles: ['editor'] }],
    ['an ops account with the edit scope', { did: 'did:plc:ops2', roles: ['ops'], scopes: ['edit'] }],
    ['an admin', { did: 'did:plc:admin1', roles: ['admin'] }],
    ['an owner', { did: 'did:plc:owner1', handle: 'owner.example.com', roles: ['owner'] }],
  ];

  for (const [label, account] of allowed) {
    describe(`when ${label} is signed in`, () => {
      it('then the queue opens, naming them, and their change is recorded under their DID and handle', async () => {
        await seed({ id: 's1', status: 'held' });
        const cookie = await signIn(account);
        const { response, page } = await queue('', { cookie });
        expect(response.status).toBe(200);
        expect(page.editor).toEqual({ did: account.did, handle: account.handle ?? null });
        expect((await accept('s1', { cookie })).response.status).toBe(200);
        expect(await actions()).toMatchObject([{ actor_did: account.did, actor_handle: account.handle ?? null, action: 'submission_accept' }]);
      });
    });
  }

  describe('when an editor uses the admin routes', () => {
    it('then the queue page itself is a static asset the Worker does not gate, so a signed-out visitor can be offered sign-in', async () => {
      const request = new Request(`${ORIGIN}/admin/`);
      const served: string[] = [];
      const assets = { fetch: async (r: Request) => (served.push(new URL(r.url).pathname), new Response('dashboard')) } as unknown as Fetcher;
      const response = await handle(request, { ...env, SESSION_SECRET, ASSETS: assets } as unknown as Env, context(), {} as Cache, network().outbound);
      expect(response.status).toBe(200);
      expect(served).toEqual(['/admin/']);
    });

    it('then a change sent from another site is refused, even with the session cookie', async () => {
      await seed({ id: 's1', status: 'held' });
      for (const origin of ['https://evil.example', null]) {
        const { response, body } = await call('POST', '/api/admin/submissions/s1/accept', { body: {}, origin });
        expect(response.status).toBe(403);
        expect(body.error).toBe('cross_origin');
      }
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
      expect(page.editor).toEqual({ did: EDITOR_DID, handle: EDITOR_HANDLE });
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

    it("then it is recorded in admin_actions with the editor's DID and handle from the session, what changed and when", async () => {
      await accept('held');
      const [action] = await actions();
      expect(action).toMatchObject({ actor_did: EDITOR_DID, actor_handle: EDITOR_HANDLE, action: 'submission_accept', target_id: 'held', created_at: expect.stringMatching(/^2\d{3}-/) });
      expect(JSON.parse(String(action.detail_json))).toEqual({
        from: { status: 'held', statusDetail: 'It has no license.' },
        to: { status: 'published', resourceId: makeResourceId('https://github.com/someone/held', 'Name held') },
      });
      const { page } = await queue();
      expect(page.submissions.find((s) => s.id === 'held')?.history).toEqual([
        { action: 'submission_accept', actorDid: EDITOR_DID, actorHandle: EDITOR_HANDLE, createdAt: action.created_at, detail: JSON.parse(String(action.detail_json)) },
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
      expect(action).toMatchObject({ actor_did: EDITOR_DID, actor_handle: EDITOR_HANDLE, action: 'submission_reject', target_id: 'held' });
      expect(JSON.parse(String(action.detail_json))).toEqual({
        from: { status: 'held', statusDetail: 'It has no license.', resourceId: null },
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

  describe('when an editor undoes a rejection', () => {
    const rejections = async () => (await db.prepare(REJECTIONS_SQL).all<Record<string, unknown>>()).results;
    const listed = async () => listedSubmissions((await db.prepare(LISTED_SQL).all<Record<string, unknown>>()).results);

    const priors: [string, Seed][] = [
      ['held', { id: 'sub', status: 'held', status_detail: 'It has no license.' }],
      ['autoqa_failed', { id: 'sub', status: 'autoqa_failed', status_detail: 'autoQA run 9 stopped before it finished.' }],
      ...LISTED_STATUSES.map((status): [string, Seed] => [status, { id: 'sub', status, status_detail: null, resource_id: 'someone-sub-abc123' }]),
    ];

    it.each(priors)('then one rejected from %s gets back that status, its status_detail and its resource_id', async (_label, prior) => {
      await seed(prior);
      expect((await reject('sub', 'Looked like spam.')).response.status).toBe(200);
      const { response, body } = await undoReject('sub');
      expect(response.status).toBe(200);
      expect(await submission('sub')).toMatchObject({ status: prior.status, status_detail: prior.status_detail ?? null, resource_id: prior.resource_id ?? null });
      const result = body as unknown as ActionResult;
      expect(result.submission).toMatchObject({ status: prior.status, statusDetail: prior.status_detail ?? null, resourceId: prior.resource_id ?? null });
      expect(await rejections()).toEqual([]);
    });

    it('then one rejected while autoQA was vetting it goes back to received, with no status_detail, for autoQA to vet again', async () => {
      await seed({ id: 'sub', status: 'autoqa', status_detail: 'claimed by run 42' });
      expect((await reject('sub', 'Looked like spam.')).response.status).toBe(200);

      const { response } = await undoReject('sub');

      expect(response.status).toBe(200);
      expect(await submission('sub')).toMatchObject({ status: 'received', status_detail: null });
    });

    it('then a held one is back in the queue as it was, and a published one is listed again', async () => {
      await seed({ id: 'held', status: 'held', status_detail: 'It has no license.' });
      await seed({ id: 'pub', status: 'published', resource_id: 'someone-pub-abc123' });
      await reject('held', 'Spam.');
      await reject('pub', 'Spam.');
      expect((await undoReject('held')).body).toMatchObject({ inQueue: true, submission: { reasons: ['held'] } });
      expect((await queue()).page.submissions.map((s) => s.id)).toContain('held');
      await undoReject('pub');
      expect((await listed()).map((s) => [s.id, s.resourceId])).toEqual([['pub', 'someone-pub-abc123']]);
    });

    it('then the blacklist autoQA checks no longer has it', async () => {
      await seed({ id: 'held', status: 'held' });
      await reject('held', 'Bundles a crypto miner.');
      expect((await rejections()).map((r) => r.id)).toEqual(['held']);
      await undoReject('held');
      expect(await rejections()).toEqual([]);
    });

    it("then it is recorded in admin_actions with the editor's DID and handle, from-status and to-status", async () => {
      await seed({ id: 'held', status: 'held', status_detail: 'It has no license.' });
      await reject('held', 'Spam.');
      await undoReject('held');
      const [rejection, undo] = await actions();
      expect(undo).toMatchObject({ actor_did: EDITOR_DID, actor_handle: EDITOR_HANDLE, action: 'submission_undo_reject', target_id: 'held' });
      expect(JSON.parse(String(undo.detail_json))).toEqual({
        from: { status: 'unpublished', statusDetail: 'Spam.' },
        to: { status: 'held', statusDetail: 'It has no license.', resourceId: null },
        rejection: { createdAt: rejection.created_at, actorDid: EDITOR_DID },
      });
    });

    it('then only the latest rejection is undone', async () => {
      await seed({ id: 'sub', status: 'autoqa_failed', status_detail: 'Pass 2 did not finish.' });
      await reject('sub', 'First.');
      await undoReject('sub');
      expect((await accept('sub')).response.status).toBe(200);
      const published = await submission('sub');
      await reject('sub', 'Second.');
      await undoReject('sub');
      expect(await submission('sub')).toMatchObject({ status: 'published', status_detail: null, resource_id: published?.resource_id });
    });

    it('then a rejection recorded before rejections kept resource_id keeps the resource_id the reject left in place', async () => {
      await seed({ id: 'old', status: 'unpublished', status_detail: 'Spam.', resource_id: 'someone-old-abc123' });
      await db
        .prepare('INSERT INTO admin_actions (id, actor_did, actor_handle, action, target_id, detail_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind('a1', EDITOR_DID, EDITOR_HANDLE, 'submission_reject', 'old', JSON.stringify({ from: { status: 'published', statusDetail: null }, to: { status: 'unpublished' }, reason: 'Spam.' }), '2026-12-27T01:00:00.000Z')
        .run();
      expect((await undoReject('old')).response.status).toBe(200);
      expect(await submission('old')).toMatchObject({ status: 'published', status_detail: null, resource_id: 'someone-old-abc123' });
    });

    it('then, without an audit record of the rejection, it is refused and nothing changes', async () => {
      await seed({ id: 'u', status: 'unpublished', status_detail: 'Spam.' });
      const { response, body } = await undoReject('u');
      expect(response.status).toBe(409);
      expect(body.error).toBe('rejection_not_found');
      expect(await submission('u')).toMatchObject({ status: 'unpublished', status_detail: 'Spam.' });
      expect(await actions()).toEqual([]);
    });

    it('then a rejection record that names no prior status is refused too', async () => {
      await seed({ id: 'u', status: 'unpublished', status_detail: 'Spam.' });
      await db
        .prepare('INSERT INTO admin_actions (id, actor_did, action, target_id, detail_json, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind('a1', EDITOR_DID, 'submission_reject', 'u', JSON.stringify({ reason: 'Spam.' }), '2026-12-27T01:00:00.000Z')
        .run();
      const { response, body } = await undoReject('u');
      expect(response.status).toBe(409);
      expect(body.error).toBe('rejection_not_found');
      expect((await submission('u'))?.status).toBe('unpublished');
    });

    it('then one that is not rejected is refused', async () => {
      await seed({ id: 'held', status: 'held' });
      const { response, body } = await undoReject('held');
      expect(response.status).toBe(409);
      expect(body.error).toBe('invalid_status');
      expect(await actions()).toEqual([]);
    });

    it('then an unknown submission is a 404', async () => {
      expect((await undoReject('missing')).response.status).toBe(404);
    });

    it('then, when another submission of the resource is pending meanwhile, it is refused and nothing is recorded', async () => {
      await seed({ id: 'held', status: 'held', subject_url: 'https://github.com/someone/same' });
      await reject('held', 'Spam.');
      await seed({ id: 'again', status: 'received', subject_url: 'https://github.com/Someone/Same' });
      const { response, body } = await undoReject('held');
      expect(response.status).toBe(409);
      expect(body.error).toBe('duplicate');
      expect((await submission('held'))?.status).toBe('unpublished');
      expect((await actions()).map((a) => a.action)).toEqual(['submission_reject']);
    });

    it('then a change sent from another site is refused', async () => {
      await seed({ id: 'held', status: 'held' });
      await reject('held', 'Spam.');
      const { response, body } = await undoReject('held', { origin: 'https://evil.example' });
      expect(response.status).toBe(403);
      expect(body.error).toBe('cross_origin');
      expect((await submission('held'))?.status).toBe('unpublished');
    });

    it('then restoring a listed status starts a deploy with the refresh GitHub App, and says the next deploy without it', async () => {
      await seed({ id: 'pub', status: 'published', resource_id: 'someone-pub-abc123' });
      await reject('pub', 'Spam.');
      const started = await undoReject('pub', { env: WITH_REFRESH_APP });
      expect(started.body.deploy).toEqual({ status: 'started' });
      expect(started.net.github.at(-1)).toMatchObject({ path: '/repos/ScottKirvan/AwesomeUnreal/actions/workflows/deploy.yml/dispatches', body: { ref: 'main', inputs: { enrich_mode: 'incremental', deploy_target: 'production' } } });

      await reject('pub', 'Spam again.');
      const later = await undoReject('pub');
      expect(later.body.deploy).toEqual({ status: 'not_configured' });
      expect(later.net.github).toEqual([]);
    });

    it('then restoring a status that is not listed needs no deploy', async () => {
      await seed({ id: 'held', status: 'held' });
      await reject('held', 'Spam.');
      const { body, net } = await undoReject('held', { env: WITH_REFRESH_APP });
      expect(body.deploy).toEqual({ status: 'not_needed' });
      expect(net.github).toEqual([]);
    });

    it('then the rejected submissions are listed apart from the default queue, which stays on what needs action', async () => {
      await seed({ id: 'held', status: 'held', created_at: '2026-12-27T02:00:00.000Z' });
      await seed({ id: 'r1', status: 'held', name_source: 'submitter', created_at: '2026-12-27T03:00:00.000Z' });
      await seed({ id: 'r2', status: 'published', resource_id: 'someone-r2-abc123', created_at: '2026-12-27T04:00:00.000Z' });
      await reject('r1', 'Spam.');
      await reject('r2', 'Not Unreal.');
      const needs = (await queue()).page;
      expect(needs).toMatchObject({ view: 'needs_action', total: 1 });
      expect(needs.submissions.map((s) => s.id)).toEqual(['held']);
      const rejected = (await queue('?view=rejected')).page;
      expect(rejected).toMatchObject({ view: 'rejected', total: 2 });
      expect(rejected.submissions.map((s) => [s.id, s.status, s.statusDetail, s.reasons])).toEqual([
        ['r2', 'unpublished', 'Not Unreal.', ['rejected']],
        ['r1', 'unpublished', 'Spam.', ['rejected']],
      ]);
      expect(rejected.submissions[0].history.map((h) => h.action)).toEqual(['submission_reject']);
      expect((await queue('?view=everything')).response.status).toBe(400);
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
      expect(action).toMatchObject({ action: 'submission_edit', actor_did: EDITOR_DID, actor_handle: EDITOR_HANDLE });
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

    it('then listedSubmissions carries submittedBy joined from accounts and profiles', async () => {
      const submitterDid = 'did:plc:submitter-join';
      const ts = '2026-12-27T00:00:00.000Z';
      await db.prepare('INSERT INTO accounts (did, status, handle, created_at) VALUES (?, ?, ?, ?)')
        .bind(submitterDid, 'active', 'alice.bsky.social', ts)
        .run();
      await db.prepare('INSERT INTO profiles (author_did, profile_json, updated_at) VALUES (?, ?, ?)')
        .bind(submitterDid, JSON.stringify({ displayName: 'Alice Dev' }), ts)
        .run();
      await seed({
        id: 'pub-sub',
        status: 'published',
        resource_id: 'someone-pubsub-abc123',
      });
      await db.prepare('UPDATE submissions SET submitter_did = ? WHERE id = ?').bind(submitterDid, 'pub-sub').run();

      const [listed] = listedSubmissions((await db.prepare(LISTED_SQL).all<Record<string, unknown>>()).results);
      expect(listed.submittedBy).toEqual({
        did: submitterDid,
        handle: 'alice.bsky.social',
        displayName: 'Alice Dev',
      });
    });
  });
});
