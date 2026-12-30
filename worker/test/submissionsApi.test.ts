import { rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { D1Database } from '@cloudflare/workers-types';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestHarness, type TestHarness } from 'wrangler';
import { normalizeSubjectUrl } from '../../app/src/lib/subjectUrl.js';
import { forgetInstallationToken, GITHUB_API, GITHUB_TIMEOUT_MS } from '../src/github.js';
import { handle } from '../src/index.js';
import {
  LIMITS,
  MAX_REDIRECTS,
  type Outbound,
  REACHABILITY_TIMEOUT_MS,
  SITEVERIFY_TIMEOUT_MS,
  SITEVERIFY_URL,
  SUBMISSION_DEADLINES,
  type SubmissionEnv,
} from '../src/submissions.js';
import { catalogRecords } from './catalogRecords.js';
import { appKey, CLIENT_ID, githubStub, INSTALLATION_TOKEN, type RepositoryAnswer } from './githubStub.js';
import { d1Baseline } from './freshState.js';
import { freshRateLimiter, withinOneWindow } from './rateLimitWindow.js';
import { copyWorkerProject } from './workerProject.js';

// Cloudflare's documented Turnstile test keys and dummy token
// (https://developers.cloudflare.com/turnstile/troubleshooting/testing/).
const TEST_SITE_KEY = '1x00000000000000000000AA';

const workerDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// The site key production's wrangler.jsonc configures, which the harness serves.
async function configuredSiteKey(): Promise<string> {
  const { unstable_readConfig } = await import('wrangler');
  return String(unstable_readConfig({ config: path.join(workerDir, 'wrangler.jsonc') }).vars.TURNSTILE_SITE_KEY);
}
const PASSING_SECRET = '1x0000000000000000000000000000000AA';
const FAILING_SECRET = '2x0000000000000000000000000000000AA';
const SPENT_SECRET = '3x0000000000000000000000000000000AA';
// Stands in for a real widget's secret: siteverify passes, with the hostname and action
// the token carries (`live` in network()).
const LIVE_SECRET = '0x4AAAAAAAlive-widget-secret-for-tests';
const PRODUCTION_HOST = 'awesomeunreal.scottkirvan.com';
const DUMMY_TOKEN = 'XXXX.DUMMY.TOKEN.XXXX';

const ORIGIN = 'https://awesomeunreal.scottkirvan.com';
const CLIENT_IP = '203.0.113.77';
const LISTED_URL = 'https://github.com/Listed/Plugin';
// Stands in for a production deadline, so a test sees one pass without waiting seconds.
const SHORT_DEADLINE_MS = 100;

interface Call {
  url: string;
  init: RequestInit;
}

const APP_KEY = appKey();
// GitHub's answer for the repository most tests submit.
const ROPE_ON_GITHUB: Record<string, RepositoryAnswer> = {
  'someone/rope-physics': { name: 'Rope-Physics', description: 'Verlet rope simulation, as GitHub describes it.' },
};

// Stands in for the network: siteverify answers as Cloudflare does for each test secret,
// api.github.com answers from `repositories` (githubStub), and every other URL answers
// from `pages` (200 when absent).
function network(
  pages: Record<string, () => Response | Promise<Response>> = {},
  live: { hostname?: string; action?: string } = { hostname: PRODUCTION_HOST, action: 'submit-resource' },
  repositories: Parameters<typeof githubStub>[0]['repositories'] = ROPE_ON_GITHUB,
) {
  const github = githubStub({ publicKey: APP_KEY.publicKey, repositories });
  const refresh = githubStub({ publicKey: REFRESH_KEY.publicKey, clientId: REFRESH_CLIENT_ID, installationRepo: 'ScottKirvan/AwesomeUnreal' });
  const calls: Call[] = [];
  const siteverify = vi.fn((form: URLSearchParams): Response | Promise<Response> => {
    const secret = form.get('secret');
    const failure = (code: string) => Response.json({ success: false, 'error-codes': [code] });
    if (!form.get('response')) return failure('missing-input-response');
    if (secret === PASSING_SECRET) return Response.json({ success: true, 'error-codes': [], hostname: 'example.com' });
    if (secret === FAILING_SECRET) return failure('invalid-input-response');
    if (secret === SPENT_SECRET) return failure('timeout-or-duplicate');
    if (secret === LIVE_SECRET) return Response.json({ success: true, 'error-codes': [], ...live });
    return failure('invalid-input-secret');
  });
  const outbound: Outbound = async (url, init) => {
    calls.push({ url, init });
    if (url === SITEVERIFY_URL) return siteverify(init.body as URLSearchParams);
    if (url.startsWith(`${GITHUB_API}/`)) return (forRefreshApp(url, init) ? refresh : github).outbound(url, init);
    const page = pages[url];
    return page ? page() : new Response('<html>a plugin</html>', { status: 200 });
  };
  return { outbound, calls, siteverify, github: github.requests, refresh: refresh.requests };
}

// The refresh App is installed on this repository and asks for a token scoped to it; the
// submission App's requests go to the Data Fork.
function forRefreshApp(url: string, init: RequestInit): boolean {
  const path = url.slice(GITHUB_API.length);
  if (path.startsWith('/repos/ScottKirvan/AwesomeUnreal/')) return true;
  if (!path.endsWith('/access_tokens')) return false;
  const body = init.body ? (JSON.parse(String(init.body)) as { repositories?: string[] }) : {};
  return body.repositories?.includes('AwesomeUnreal') ?? false;
}

const WITH_APP = { GITHUB_APP_CLIENT_ID: CLIENT_ID, GITHUB_APP_PRIVATE_KEY: APP_KEY.privateKey };
const REFRESH_CLIENT_ID = 'Iv23liRefreshAppTest';
const REFRESH_KEY = appKey();
const WITH_REFRESH_APP = { GITHUB_REFRESH_APP_CLIENT_ID: REFRESH_CLIENT_ID, GITHUB_REFRESH_APP_PRIVATE_KEY: REFRESH_KEY.privateKey };

// Collects work handed to waitUntil, so a test can wait for what runs after the response.
function context(pending: Promise<unknown>[] = []): ExecutionContext {
  return { waitUntil: (work: Promise<unknown>) => pending.push(work), passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext;
}

function post(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(`${ORIGIN}/api/submissions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': CLIENT_IP, ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

const valid = (overrides: Record<string, unknown> = {}) => ({
  name: 'Rope Physics',
  url: 'https://github.com/someone/rope-physics',
  category: 'AI',
  description: 'Verlet rope simulation for UE5.',
  turnstileToken: DUMMY_TOKEN,
  ...overrides,
});

describe('given POST /api/submissions on local D1, with the network stubbed', () => {
  let root: string;
  let server: TestHarness;
  let migratedEnv: SubmissionEnv;
  let restoreMigrated: () => Promise<void>;
  let env: SubmissionEnv;
  let db: D1Database;

  async function submit(
    body: unknown,
    options: {
      secret?: string | null;
      net?: ReturnType<typeof network>;
      headers?: Record<string, string>;
      app?: boolean;
      env?: Partial<SubmissionEnv>;
    } = {},
  ) {
    const net = options.net ?? network();
    const secret = options.secret === undefined ? PASSING_SECRET : options.secret;
    const testEnv = {
      ...env,
      ...(secret === null ? { TURNSTILE_SECRET_KEY: undefined } : { TURNSTILE_SECRET_KEY: secret }),
      ...(options.app === false ? {} : WITH_APP),
      ...options.env,
    };
    const pending: Promise<unknown>[] = [];
    const response = await handle(post(body, options.headers), testEnv, context(pending), {} as Cache, net.outbound);
    await Promise.all(pending);
    return { response, body: (await response.json()) as Record<string, unknown>, net };
  }

  async function lookUp(query: string, options: { net?: ReturnType<typeof network>; app?: boolean; ip?: string; method?: string } = {}) {
    const net = options.net ?? network();
    const request = new Request(`${ORIGIN}/api/submissions/preview${query}`, {
      method: options.method ?? 'GET',
      headers: { 'cf-connecting-ip': options.ip ?? CLIENT_IP },
    });
    const response = await handle(request, { ...env, ...(options.app === false ? {} : WITH_APP) }, context(), {} as Cache, net.outbound);
    return { response, body: (await response.json()) as Record<string, unknown>, net };
  }

  const previewOf = (url: string, options: Parameters<typeof lookUp>[1] = {}) => lookUp(`?${new URLSearchParams({ url })}`, options);

  async function rows(): Promise<Record<string, unknown>[]> {
    return (await db.prepare('SELECT * FROM submissions ORDER BY created_at').all<Record<string, unknown>>()).results;
  }

  beforeAll(async () => {
    const copy = copyWorkerProject('worker-submissions-');
    root = copy.root;
    server = createTestHarness({ root: copy.workerRoot, workers: [{ configPath: './wrangler.jsonc' }] });
    await server.listen();
    const worker = server.getWorker<SubmissionEnv>();
    await worker.applyD1Migrations('DB');
    migratedEnv = await worker.getEnv();
    db = migratedEnv.DB as unknown as D1Database;
    restoreMigrated = await d1Baseline(db);
  });

  beforeEach(async () => {
    forgetInstallationToken();
    await restoreMigrated();
    const scope = crypto.randomUUID();
    env = {
      ...migratedEnv,
      SUBMISSION_RATE_LIMITER: freshRateLimiter(migratedEnv.SUBMISSION_RATE_LIMITER, scope),
      PREVIEW_RATE_LIMITER: freshRateLimiter(migratedEnv.PREVIEW_RATE_LIMITER, scope),
    };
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

  describe('when a visitor submits a valid resource with a passing Turnstile token', () => {
    it('then it is recorded as received and its id and status are returned', async () => {
      const { response, body } = await submit(valid());

      expect(response.status).toBe(201);
      expect(body).toEqual({ id: expect.stringMatching(/^[0-9a-f-]{36}$/), status: 'received' });
      expect(await rows()).toEqual([
        {
          id: body.id, submitter_did: null, name: 'Rope-Physics', name_source: 'github', description: 'Verlet rope simulation for UE5.',
          submitted_url: 'https://github.com/someone/rope-physics', subject_url: 'https://github.com/someone/rope-physics',
          subject_key: 'https://github.com/someone/rope-physics',
          category: 'AI', status: 'received', status_detail: null, autoqa_run_id: null, autoqa_json: null, resource_id: null,
          fork_pr_number: null, upstream_pr_number: null, created_at: expect.any(String), updated_at: expect.any(String),
        },
      ]);
    });

    it('then the URL is stored as entered and as its canonical subject URL, by the app\'s own normalisation', async () => {
      const entered = '  HTTP://WWW.GitHub.com/someone/Rope-Physics.git/  ';
      await submit(valid({ url: entered }));

      const [row] = await rows();
      expect(row.submitted_url).toBe(entered.trim());
      expect(row.subject_url).toBe(normalizeSubjectUrl(entered));
    });

    it('then Turnstile is verified with siteverify, sending the secret, the token and the client IP', async () => {
      const { net } = await submit(valid());

      expect(net.siteverify).toHaveBeenCalledTimes(1);
      const form = net.siteverify.mock.calls[0][0];
      expect(form.get('secret')).toBe(PASSING_SECRET);
      expect(form.get('response')).toBe(DUMMY_TOKEN);
      expect(form.get('remoteip')).toBe(CLIENT_IP);
      expect(net.calls[0].init.method).toBe('POST');
    });

    it("then the only requests made are siteverify, the submitted URL and, for a GitHub repository, its metadata read with the App's installation token", async () => {
      const { net } = await submit(valid());

      expect(net.calls.map((c) => c.url)).toEqual([
        SITEVERIFY_URL,
        'https://github.com/someone/rope-physics',
        `${GITHUB_API}/repos/ScottKirvan/awesome-unreal/installation`,
        `${GITHUB_API}/app/installations/4242/access_tokens`,
        `${GITHUB_API}/repos/someone/rope-physics`,
      ]);
      expect(net.github[2].authorization).toBe(`Bearer ${INSTALLATION_TOKEN}`);
    });

    it('then a resource that is not on GitHub makes no request to GitHub', async () => {
      const { net } = await submit(valid({ url: 'https://example.com/rope' }));

      expect(net.calls.map((c) => c.url)).toEqual([SITEVERIFY_URL, 'https://example.com/rope']);
    });

    it('then the client IP is neither stored nor logged', async () => {
      const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => vi.spyOn(console, level));
      try {
        await submit(valid());

        expect(JSON.stringify(await rows())).not.toContain(CLIENT_IP);
        for (const log of logs) expect(JSON.stringify(log.mock.calls)).not.toContain(CLIENT_IP);
      } finally {
        for (const log of logs) log.mockRestore();
      }
    });
  });

  describe('when the description runs over several lines', () => {
    it('then each line break is stored as a single space, as a README entry is one line', async () => {
      await submit(valid({ description: '  Verlet rope\r\nsimulation\n\nfor UE5.\n' }));

      expect((await rows())[0].description).toBe('Verlet rope simulation for UE5.');
    });

    it('then the 300-character cap counts the joined text', async () => {
      const { response } = await submit(valid({ description: `${'d'.repeat(150)}\r\n\r\n${'d'.repeat(149)}` }));

      expect(response.status).toBe(201);
      expect((await rows())[0].description).toHaveLength(LIMITS.description);
    });
  });

  describe('when the URL is a GitHub repository', () => {
    it('then the stored name is the one GitHub gives, never the name the client sent', async () => {
      const { response } = await submit(valid({ name: 'A Crafted Name', url: 'https://github.com/SOMEONE/rope-physics' }));

      expect(response.status).toBe(201);
      const [row] = await rows();
      expect(row).toMatchObject({ name: 'Rope-Physics', name_source: 'github', submitted_url: 'https://github.com/SOMEONE/rope-physics' });
    });

    it('then a submission with no name at all is accepted', async () => {
      const { response } = await submit(valid({ name: undefined }));

      expect(response.status).toBe(201);
      expect((await rows())[0]).toMatchObject({ name: 'Rope-Physics', name_source: 'github' });
    });

    it('then the description stored is the one the visitor sent, not GitHub\'s', async () => {
      await submit(valid({ description: 'My own words.' }));

      expect((await rows())[0].description).toBe('My own words.');
    });

    it.each([
      ['a rate limit', () => Response.json({ message: 'API rate limit exceeded' }, { status: 403, headers: { 'x-ratelimit-remaining': '0' } })],
      ['a server error', () => new Response('oops', { status: 500 })],
      ['a failed request', () => Promise.reject(new TypeError('fetch failed'))],
      ['an answer that is not JSON', () => new Response('<html>', { status: 200 })],
    ])('then, when GitHub answers with %s, it is still accepted, named from the URL path as typed', async (_label, answer) => {
      const net = network({}, undefined, { 'Someone/Rope-Physics': () => Promise.resolve().then(answer) });

      const { response } = await submit(valid({ name: 'A Crafted Name', url: 'https://github.com/Someone/Rope-Physics.git' }), { net });

      expect(response.status).toBe(201);
      expect((await rows())[0]).toMatchObject({ name: 'Rope-Physics', name_source: 'url_path' });
    });

    it('then, when GitHub never answers, it is accepted once the deadline passes, named from the URL path', async () => {
      const net = network({}, undefined, { 'someone/rope-physics': () => new Promise<Response>(() => {}) });
      const hanging: Outbound = (url, init) =>
        url.startsWith(GITHUB_API)
          ? new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(init.signal?.reason)))
          : net.outbound(url, init);
      const deadlines = { ...SUBMISSION_DEADLINES, githubMs: SHORT_DEADLINE_MS };

      const started = Date.now();
      const response = await handle(post(valid()), { ...env, ...WITH_APP, TURNSTILE_SECRET_KEY: PASSING_SECRET } as SubmissionEnv, context(), {} as Cache, hanging, deadlines);

      expect(response.status).toBe(201);
      expect((await rows())[0]).toMatchObject({ name: 'rope-physics', name_source: 'url_path' });
      expect(Date.now() - started).toBeGreaterThanOrEqual(SHORT_DEADLINE_MS);
      expect(Date.now() - started).toBeLessThan(SHORT_DEADLINE_MS + 2000);
    });

    it('then, with the GitHub App configured, the name is read with an installation token from the App\'s key', async () => {
      const { response, net } = await submit(valid({ name: 'A Crafted Name' }));

      expect(response.status).toBe(201);
      expect((await rows())[0]).toMatchObject({ name: 'Rope-Physics', name_source: 'github' });
      expect(net.github.map((r) => `${r.method} ${r.path}`)).toEqual([
        'GET /repos/ScottKirvan/awesome-unreal/installation',
        'POST /app/installations/4242/access_tokens',
        'GET /repos/someone/rope-physics',
      ]);
      expect(net.github[2].authorization).toBe(`Bearer ${INSTALLATION_TOKEN}`);
    });

    it('then, with the GitHub App configured but its key refused by GitHub, it is still accepted, named from the URL path', async () => {
      const wrongKey = { GITHUB_APP_CLIENT_ID: CLIENT_ID, GITHUB_APP_PRIVATE_KEY: appKey().privateKey };
      const testEnv = { ...env, TURNSTILE_SECRET_KEY: PASSING_SECRET, ...wrongKey } as SubmissionEnv;

      const response = await handle(post(valid()), testEnv, context(), {} as Cache, network().outbound);

      expect(response.status).toBe(201);
      expect((await rows())[0]).toMatchObject({ name: 'rope-physics', name_source: 'url_path' });
    });
  });

  describe('when the form previews a URL with GET /api/submissions/preview', () => {
    it('then a description over several lines on GitHub comes back as one line', async () => {
      const net = network({}, undefined, { 'someone/rope-physics': { name: 'Rope-Physics', description: 'Verlet rope\r\nsimulation.\n' } });

      const { body } = await previewOf('https://github.com/someone/rope-physics', { net });

      expect(body.description).toBe('Verlet rope simulation.');
    });

    it("then a GitHub repository gets its name and description from GitHub, read with an installation token from the App's key, and nothing is cached", async () => {
      const { response, body, net } = await previewOf('https://github.com/someone/rope-physics');

      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(body).toEqual({ nameSource: 'github', name: 'Rope-Physics', description: 'Verlet rope simulation, as GitHub describes it.' });
      expect(net.github.map((r) => `${r.method} ${r.path}`)).toEqual([
        'GET /repos/ScottKirvan/awesome-unreal/installation',
        'POST /app/installations/4242/access_tokens',
        'GET /repos/someone/rope-physics',
      ]);
      expect(net.github[2].authorization).toBe(`Bearer ${INSTALLATION_TOKEN}`);
    });

    it.each([
      ['a rate limit', { status: 403 }],
      ['a server error', { status: 503 }],
      ['no such repository', { status: 404 }],
    ])('then, when GitHub answers with %s, the name is the URL path as typed and the description is empty', async (_label, answer) => {
      const net = network({}, undefined, { 'Someone/Rope-Physics': answer });

      const { response, body } = await previewOf('https://github.com/Someone/Rope-Physics/', { net });

      expect(response.status).toBe(200);
      expect(body).toEqual({ nameSource: 'url_path', name: 'Rope-Physics', description: '' });
    });

    it('then any other URL is for the submitter to name, and nothing is fetched', async () => {
      const { body, net } = await previewOf('https://example.com/rope');

      expect(body).toEqual({ nameSource: 'submitter', name: null, description: '' });
      expect(net.calls).toEqual([]);
    });

    it.each([
      ['no url', '', 'url is required'],
      ['an empty url', '?url=', 'url is required'],
      ['a url given twice', '?url=https://example.com/a&url=https://example.com/b', 'url must be given once'],
      ['a url that is not http(s)', `?url=${encodeURIComponent('javascript:alert(1)')}`, 'url must be an http or https URL'],
      ['a url without a public host', `?url=${encodeURIComponent('http://localhost/x')}`, 'url must name a public host'],
    ])('then %s is refused with 400 naming the parameter, and nothing is fetched', async (_label, query, message) => {
      const { response, body, net } = await lookUp(query);

      expect(response.status).toBe(400);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(body).toEqual({ error: 'invalid_parameter', parameter: 'url', message });
      expect(net.calls).toEqual([]);
    });

    it('then a POST is a 405 allowing GET and HEAD', async () => {
      const { response } = await lookUp('?url=https://example.com/a', { method: 'POST' });

      expect(response.status).toBe(405);
      expect(response.headers.get('allow')).toBe('GET, HEAD');
    });

    it('then nothing is stored and the client IP is not logged', async () => {
      const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => vi.spyOn(console, level));
      try {
        const before = await db.prepare('SELECT (SELECT COUNT(*) FROM submissions) + (SELECT COUNT(*) FROM admin_actions) AS n').first<{ n: number }>();
        await previewOf('https://github.com/someone/rope-physics');
        await previewOf('https://example.com/rope');
        const after = await db.prepare('SELECT (SELECT COUNT(*) FROM submissions) + (SELECT COUNT(*) FROM admin_actions) AS n').first<{ n: number }>();

        expect(after).toEqual(before);
        for (const log of logs) expect(JSON.stringify(log.mock.calls)).not.toContain(CLIENT_IP);
      } finally {
        for (const log of logs) log.mockRestore();
      }
    });

    it('then one address previewing more than 30 times a minute gets 429 with Retry-After, and another address is still served', async () => {
      await withinOneWindow(60);
      const statuses: number[] = [];
      for (let i = 0; i < 31; i++) statuses.push((await previewOf(`https://example.com/plugin-${i}`, { ip: '192.0.2.10' })).response.status);
      const limited = await previewOf('https://example.com/again', { ip: '192.0.2.10' });
      const other = await previewOf('https://example.com/again', { ip: '192.0.2.11' });

      expect(statuses.slice(0, 30).every((s) => s === 200)).toBe(true);
      expect(statuses[30]).toBe(429);
      expect(limited.response.headers.get('retry-after')).toBe('60');
      expect(limited.body).toMatchObject({ error: 'rate_limited' });
      expect(other.response.status).toBe(200);
    });

    it('then previews and submissions are counted apart: previewing does not use up the submission allowance', async () => {
      for (let i = 0; i < 10; i++) await previewOf(`https://example.com/p-${i}`, { ip: '192.0.2.20' });

      const { response } = await submit(valid({ url: 'https://example.com/after-previews' }), { headers: { 'cf-connecting-ip': '192.0.2.20' } });

      expect(response.status).toBe(201);
    });
  });

  describe('when the URL is not a GitHub repository', () => {
    it.each([
      ['another host', 'https://example.com/rope'],
      ['a folder inside a GitHub repository', 'https://github.com/someone/rope-physics/tree/main/Plugins/Rope'],
    ])('then on %s the name the submitter typed is stored, flagged as typed', async (_label, url) => {
      const { response } = await submit(valid({ name: '  Rope Physics  ', url }));

      expect(response.status).toBe(201);
      expect((await rows())[0]).toMatchObject({ name: 'Rope Physics', name_source: 'submitter' });
    });
  });

  describe('when Turnstile does not pass', () => {
    it('then a missing token is refused with 400 and siteverify is not asked', async () => {
      const { response, body, net } = await submit(valid({ turnstileToken: undefined }));

      expect(response.status).toBe(400);
      expect(body).toMatchObject({ error: 'turnstile_required', message: expect.stringMatching(/anti-spam check/) });
      expect(net.calls).toEqual([]);
      expect(await rows()).toEqual([]);
    });

    it('then an invalid token is refused with 403', async () => {
      const { response, body } = await submit(valid(), { secret: FAILING_SECRET });

      expect(response.status).toBe(403);
      expect(body).toMatchObject({ error: 'turnstile_failed', message: expect.stringMatching(/not valid/) });
      expect(await rows()).toEqual([]);
    });

    it('then an expired or reused token is refused with 403 saying so', async () => {
      const { response, body } = await submit(valid(), { secret: SPENT_SECRET });

      expect(response.status).toBe(403);
      expect(body).toMatchObject({ error: 'turnstile_failed', message: expect.stringMatching(/expired or was already used/) });
      expect(await rows()).toEqual([]);
    });

    it('then a token over 2048 characters is refused without asking siteverify', async () => {
      const { response, net } = await submit(valid({ turnstileToken: 'x'.repeat(LIMITS.token + 1) }));

      expect(response.status).toBe(403);
      expect(net.calls).toEqual([]);
    });

    it('then a secret siteverify rejects is reported as not configured', async () => {
      const { response, body } = await submit(valid(), { secret: 'not-a-real-secret' });

      expect(response.status).toBe(503);
      expect(body).toMatchObject({ error: 'not_configured' });
      expect(await rows()).toEqual([]);
    });

    it('then siteverify failing twice is a 503, retried once with the same idempotency key', async () => {
      const net = network();
      net.siteverify.mockImplementation(() => new Response('upstream error', { status: 502 }));

      const { response, body } = await submit(valid(), { net });

      expect(response.status).toBe(503);
      expect(body).toMatchObject({ error: 'turnstile_unavailable' });
      const keys = net.siteverify.mock.calls.map(([form]) => form.get('idempotency_key'));
      expect(keys).toHaveLength(2);
      expect(keys[0]).toBe(keys[1]);
      expect(await rows()).toEqual([]);
    });

    it('then a siteverify internal-error followed by success is accepted', async () => {
      const net = network();
      net.siteverify.mockImplementationOnce(() => Response.json({ success: false, 'error-codes': ['internal-error'] }));

      const { response } = await submit(valid(), { net });

      expect(response.status).toBe(201);
      expect(net.siteverify).toHaveBeenCalledTimes(2);
    });
  });

  describe('when the secret is a real widget\'s, not a test secret', () => {
    it('then a token issued on this environment\'s host for the submit-resource action is accepted', async () => {
      const { response } = await submit(valid(), { secret: LIVE_SECRET });

      expect(response.status).toBe(201);
    });

    it.each([
      ['another host', { hostname: 'evil.example', action: 'submit-resource' }],
      ["Cloudflare's test hostname", { hostname: 'example.com', action: 'submit-resource' }],
      ['the staging host', { hostname: 'staging.awesomeunreal.scottkirvan.com', action: 'submit-resource' }],
      ['no hostname', { action: 'submit-resource' }],
    ])('then a token from %s is refused with 403', async (_label, live) => {
      const { response, body } = await submit(valid(), { secret: LIVE_SECRET, net: network({}, live) });

      expect(response.status).toBe(403);
      expect(body).toMatchObject({ error: 'turnstile_failed', message: expect.stringMatching(/not completed on this site/) });
      expect(await rows()).toEqual([]);
    });

    it.each([
      ['another action', { hostname: PRODUCTION_HOST, action: 'login' }],
      ['no action', { hostname: PRODUCTION_HOST }],
    ])('then a token for %s is refused with 403', async (_label, live) => {
      const { response, body } = await submit(valid(), { secret: LIVE_SECRET, net: network({}, live) });

      expect(response.status).toBe(403);
      expect(body).toMatchObject({ error: 'turnstile_failed', message: expect.stringMatching(/not completed on this site/) });
      expect(await rows()).toEqual([]);
    });
  });

  describe('when a submission is accepted, autoQA is started at once', () => {
    const autoqaDispatches = (net: ReturnType<typeof network>) =>
      net.refresh.filter((r) => r.method === 'POST' && r.path === '/repos/ScottKirvan/AwesomeUnreal/actions/workflows/autoqa.yml/dispatches');

    it('then, with the refresh App, production starts autoqa.yml from main for production', async () => {
      const { response, net } = await submit(valid(), { env: WITH_REFRESH_APP });

      expect(response.status).toBe(201);
      expect(autoqaDispatches(net).map((r) => [r.authorization, r.body])).toEqual([
        [`Bearer ${INSTALLATION_TOKEN}`, { ref: 'main', inputs: { deploy_target: 'production' } }],
      ]);
    });

    it('then staging starts it from the branch it was deployed from, for staging', async () => {
      const { net } = await submit(valid(), { env: { ...WITH_REFRESH_APP, SITE_ENV: 'staging', DEPLOY_REF: 'feat/x' } as Partial<SubmissionEnv> });

      expect(autoqaDispatches(net).map((r) => r.body)).toEqual([{ ref: 'feat/x', inputs: { deploy_target: 'staging' } }]);
    });

    it('then staging without its deploy branch starts nothing', async () => {
      const { response, net } = await submit(valid(), { env: { ...WITH_REFRESH_APP, SITE_ENV: 'staging' } as Partial<SubmissionEnv> });

      expect(response.status).toBe(201);
      expect(net.refresh).toEqual([]);
    });

    it('then, without the refresh App, nothing is started and the submission is still recorded', async () => {
      const { response, net } = await submit(valid());

      expect(response.status).toBe(201);
      expect(net.refresh).toEqual([]);
      expect(await rows()).toHaveLength(1);
    });

    it('then, when GitHub refuses the dispatch, the submission is still recorded as received', async () => {
      const net = network();
      const failing = { ...net, outbound: (async (url, init) => (url.endsWith('/autoqa.yml/dispatches') ? new Response('boom', { status: 500 }) : net.outbound(url, init))) as Outbound };

      const { response } = await submit(valid(), { net: failing, env: WITH_REFRESH_APP });

      expect(response.status).toBe(201);
      expect((await rows()).map((r) => r.status)).toEqual(['received']);
    });

    it('then a refused submission starts nothing', async () => {
      const { response, net } = await submit(valid({ url: LISTED_URL }), { env: WITH_REFRESH_APP });

      expect(response.status).toBe(409);
      expect(net.refresh).toEqual([]);
    });
  });

  describe('when the GitHub App is not configured', () => {
    it('then a submission is refused with 503 not_configured before any request is made, and nothing is stored', async () => {
      const { response, body, net } = await submit(valid(), { app: false });

      expect(response.status).toBe(503);
      expect(body.error).toBe('not_configured');
      expect(net.calls).toEqual([]);
      expect(await rows()).toEqual([]);
    });

    it('then a preview is refused with 503 not_configured, and GitHub is never asked without a token', async () => {
      const { response, body, net } = await previewOf('https://github.com/someone/rope-physics', { app: false });

      expect(response.status).toBe(503);
      expect(body.error).toBe('not_configured');
      expect(net.calls).toEqual([]);
    });

    it.each([
      ['only the client ID', { GITHUB_APP_CLIENT_ID: CLIENT_ID }],
      ['only the private key', { GITHUB_APP_PRIVATE_KEY: APP_KEY.privateKey }],
      ['an empty private key', { GITHUB_APP_CLIENT_ID: CLIENT_ID, GITHUB_APP_PRIVATE_KEY: '' }],
    ])('then with %s set, a preview is refused with 503 not_configured', async (_, partial) => {
      const net = network();
      const request = new Request(`${ORIGIN}/api/submissions/preview?${new URLSearchParams({ url: 'https://github.com/someone/rope-physics' })}`, {
        headers: { 'cf-connecting-ip': CLIENT_IP },
      });
      const response = await handle(request, { ...env, ...partial }, context(), {} as Cache, net.outbound);

      expect(response.status).toBe(503);
      expect(net.calls).toEqual([]);
    });

    it('then the form is told submissions are not accepted, even with the Turnstile secret set', async () => {
      const request = new Request(`${ORIGIN}/api/submissions/config`);
      const turnstileOnly: SubmissionEnv = { ...env, TURNSTILE_SECRET_KEY: PASSING_SECRET };
      const response = await handle(request, turnstileOnly, context(), {} as Cache, network().outbound);

      expect(((await response.json()) as { accepting: boolean }).accepting).toBe(false);
    });
  });

  describe('when no deadlines are passed, as in production', () => {
    it('then the deadlines are 5 seconds for siteverify, 8 for the submitted URL and 5 for GitHub', () => {
      expect([SITEVERIFY_TIMEOUT_MS, REACHABILITY_TIMEOUT_MS, GITHUB_TIMEOUT_MS]).toEqual([5000, 8000, 5000]);
      expect(SUBMISSION_DEADLINES).toEqual({ reachabilityMs: REACHABILITY_TIMEOUT_MS, githubMs: GITHUB_TIMEOUT_MS });
    });

    it('then a submission gives siteverify, the submitted URL and GitHub those deadlines', async () => {
      const timeouts = vi.spyOn(AbortSignal, 'timeout');
      try {
        const { response } = await submit(valid());

        expect(response.status).toBe(201);
        expect(timeouts.mock.calls.map(([ms]) => ms)).toEqual([SITEVERIFY_TIMEOUT_MS, REACHABILITY_TIMEOUT_MS, GITHUB_TIMEOUT_MS]);
      } finally {
        timeouts.mockRestore();
      }
    });

    it('then a preview gives GitHub its deadline', async () => {
      const timeouts = vi.spyOn(AbortSignal, 'timeout');
      try {
        const { response } = await previewOf('https://github.com/someone/rope-physics');

        expect(response.status).toBe(200);
        expect(timeouts.mock.calls.map(([ms]) => ms)).toEqual([GITHUB_TIMEOUT_MS]);
      } finally {
        timeouts.mockRestore();
      }
    });
  });

  describe('when the Turnstile secret is not configured', () => {
    it('then every submission is refused with 503 not_configured, before any request or write', async () => {
      const { response, body, net } = await submit(valid(), { secret: null });

      expect(response.status).toBe(503);
      expect(body).toEqual({ error: 'not_configured', message: 'Submissions are not configured on this site yet.' });
      expect(net.calls).toEqual([]);
      expect(await rows()).toEqual([]);
    });
  });

  describe('when one address submits more than the rate limit allows', () => {
    it('then the excess gets 429 with Retry-After, and another address is still served', async () => {
      await withinOneWindow(60);
      const statuses: number[] = [];
      for (let i = 0; i < 6; i++) {
        statuses.push((await submit(valid({ url: `https://example.com/plugin-${i}` }))).response.status);
      }
      const limited = await submit(valid({ url: 'https://example.com/plugin-7' }));
      const other = await submit(valid({ url: 'https://example.com/plugin-8' }), { headers: { 'cf-connecting-ip': '198.51.100.4' } });

      expect(statuses).toEqual([201, 201, 201, 201, 201, 429]);
      expect(limited.response.status).toBe(429);
      expect(limited.response.headers.get('retry-after')).toBe('60');
      expect(limited.body).toMatchObject({ error: 'rate_limited' });
      expect(other.response.status).toBe(201);
    });
  });

  describe('when a field is invalid', () => {
    it.each([
      ['name', { name: undefined, url: 'https://example.com/rope' }, /name is required/],
      ['name', { name: '   ', url: 'https://example.com/rope' }, /name is required/],
      ['name', { name: 'n'.repeat(LIMITS.name + 1), url: 'https://example.com/rope' }, /at most 100 characters/],
      ['name', { name: 'Two\nlines', url: 'https://example.com/rope' }, /single line/],
      ['description', { description: undefined }, /description is required/],
      ['description', { description: ' \n\n ' }, /description is required/],
      ['description', { description: 'd'.repeat(LIMITS.description + 1) }, /at most 300 characters/],
      ['description', { description: `${'d'.repeat(150)}\n${'d'.repeat(150)}` }, /at most 300 characters/],
      ['description', { description: 'A\ttab' }, /single line/],
      ['category', { category: undefined }, /category is required/],
      ['category', { category: 'Not A Category' }, /one of the catalog categories/],
      ['url', { url: undefined }, /url is required/],
      ['url', { url: 'not a url' }, /full http\(s\) URL/],
      ['url', { url: 'ftp://example.com/plugin' }, /http or https/],
      ['url', { url: 'javascript:alert(1)' }, /http or https/],
      ['url', { url: 'https://user:pass@example.com/plugin' }, /user name or password/],
      ['url', { url: 'http://localhost/plugin' }, /public host/],
      ['url', { url: `https://example.com/${'p'.repeat(LIMITS.url)}` }, /at most 2048 characters/],
    ])('then a bad %s (%j) is refused with 400 naming the field', async (field, overrides, message) => {
      const { response, body, net } = await submit(valid(overrides));

      expect(response.status).toBe(400);
      expect(body).toEqual({ error: 'invalid_field', field, message: expect.stringMatching(message) });
      expect(net.calls).toEqual([]);
      expect(await rows()).toEqual([]);
    });

    it('then a name and description at their length limits are accepted, measured in characters', async () => {
      const { response } = await submit(
        valid({ url: 'https://example.com/rope', name: 'ü'.repeat(LIMITS.name), description: '😀'.repeat(LIMITS.description) }),
      );

      expect(response.status).toBe(201);
    });

    it.each([
      ['not JSON', 'application/json', '{"name":', 400, 'invalid_json'],
      ['a JSON array', 'application/json', '[]', 400, 'invalid_json'],
      ['form data', 'application/x-www-form-urlencoded', 'name=x', 415, 'unsupported_media_type'],
      ['over the size limit', 'application/json', JSON.stringify(valid({ description: 'x'.repeat(LIMITS.bodyBytes) })), 413, 'too_large'],
    ])('then a body that is %s is refused', async (_label, type, text, status, error) => {
      const { response, body } = await submit(text, { headers: { 'content-type': type } });

      expect(response.status).toBe(status);
      expect(body).toMatchObject({ error });
    });
  });

  describe('when the URL is not reachable', () => {
    it.each([404, 410, 500])('then an answer of HTTP %i is refused with 400', async (status) => {
      const url = 'https://example.com/gone';
      const { response, body } = await submit(valid({ url }), { net: network({ [url]: () => new Response(null, { status }) }) });

      expect(response.status).toBe(400);
      expect(body).toEqual({ error: 'invalid_field', field: 'url', message: `url could not be reached: it answered HTTP ${status}` });
      expect(await rows()).toEqual([]);
    });

    it('then a failed request is refused with 400', async () => {
      const url = 'https://example.com/down';
      const { body } = await submit(valid({ url }), { net: network({ [url]: () => Promise.reject(new TypeError('fetch failed')) }) });

      expect(body).toMatchObject({ error: 'invalid_field', field: 'url', message: 'url could not be reached: the request failed' });
    });

    it('then a host that never answers is refused once the deadline passes', async () => {
      const url = 'https://example.com/slow';
      const net = network();
      const hanging: Outbound = (target, init) =>
        target === url
          ? new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(init.signal?.reason)))
          : net.outbound(target, init);

      const deadlines = { ...SUBMISSION_DEADLINES, reachabilityMs: SHORT_DEADLINE_MS };

      const started = Date.now();
      const response = await handle(post(valid({ url })), { ...env, ...WITH_APP, TURNSTILE_SECRET_KEY: PASSING_SECRET } as SubmissionEnv, context(), {} as Cache, hanging, deadlines);

      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ message: `url could not be reached: no answer within ${SHORT_DEADLINE_MS / 1000} seconds` });
      expect(Date.now() - started).toBeGreaterThanOrEqual(SHORT_DEADLINE_MS);
      expect(Date.now() - started).toBeLessThan(SHORT_DEADLINE_MS + 2000);
    });

    it('then redirects are followed by hand, and a chain ending in 200 is accepted', async () => {
      const url = 'https://example.com/old';
      const net = network({
        [url]: () => new Response(null, { status: 301, headers: { location: '/moved' } }),
        'https://example.com/moved': () => new Response(null, { status: 302, headers: { location: 'https://cdn.example.org/final' } }),
      });

      const { response } = await submit(valid({ url }), { net });

      expect(response.status).toBe(201);
      const hops = net.calls.filter((c) => c.url !== SITEVERIFY_URL);
      expect(hops.map((c) => c.url)).toEqual([url, 'https://example.com/moved', 'https://cdn.example.org/final']);
      expect(hops.every((c) => c.init.redirect === 'manual')).toBe(true);
    });

    it(`then more than ${MAX_REDIRECTS} redirects are refused`, async () => {
      const pages: Record<string, () => Response> = {};
      for (let i = 0; i <= MAX_REDIRECTS; i++) {
        pages[`https://example.com/r${i}`] = () => new Response(null, { status: 302, headers: { location: `/r${i + 1}` } });
      }
      const net = network(pages);

      const { body } = await submit(valid({ url: 'https://example.com/r0' }), { net });

      expect(body).toMatchObject({ field: 'url', message: `url could not be reached: more than ${MAX_REDIRECTS} redirects` });
      expect(net.calls.filter((c) => c.url !== SITEVERIFY_URL)).toHaveLength(MAX_REDIRECTS + 1);
    });

    it('then a redirect away from http(s) is refused', async () => {
      const url = 'https://example.com/ftp';
      const net = network({ [url]: () => new Response(null, { status: 302, headers: { location: 'ftp://example.com/file' } }) });

      const { body } = await submit(valid({ url }), { net });

      expect(body).toMatchObject({ field: 'url', message: 'url could not be reached: it redirects away from http(s)' });
    });
  });

  describe('when the resource is a duplicate', () => {
    it('then a GitHub URL listed in another letter case is refused with 409, as GitHub names are case-insensitive', async () => {
      const { response, body } = await submit(valid({ url: 'https://github.com/listed/PLUGIN' }));

      expect(response.status).toBe(409);
      expect(body).toEqual({ error: 'duplicate', field: 'url', message: 'This resource is already in the catalog.' });
    });

    it('then a GitHub URL with a pending submission in another letter case is refused with 409, and the first keeps its case', async () => {
      expect((await submit(valid({ url: 'https://github.com/Someone/Rope-Physics' }))).response.status).toBe(201);

      const { response, body } = await submit(valid({ url: 'https://github.com/someone/rope-physics' }));

      expect(response.status).toBe(409);
      expect(body).toMatchObject({ error: 'duplicate', message: expect.stringMatching(/already being processed/) });
      expect((await rows()).map((r) => r.subject_url)).toEqual(['https://github.com/Someone/Rope-Physics']);
    });

    it('then URLs on other hosts that differ only in path case are different resources', async () => {
      expect((await submit(valid({ url: 'https://example.com/Tool' }))).response.status).toBe(201);
      expect((await submit(valid({ url: 'https://example.com/tool' }))).response.status).toBe(201);
      expect((await submit(valid({ url: 'https://example.test/tools/OTHER' }))).response.status).toBe(201);
    });

    it('then a URL already listed in the catalog, spelled differently, is refused with 409 before Turnstile is used', async () => {
      const { response, body, net } = await submit(valid({ url: 'http://www.github.com/Listed/Plugin.git/' }));

      expect(response.status).toBe(409);
      expect(body).toEqual({ error: 'duplicate', field: 'url', message: 'This resource is already in the catalog.' });
      expect(net.calls).toEqual([]);
    });

    it('then a URL with a pending submission is refused with 409', async () => {
      expect((await submit(valid())).response.status).toBe(201);

      const { response, body } = await submit(valid({ url: 'https://github.com/someone/rope-physics/' }));

      expect(response.status).toBe(409);
      expect(body).toMatchObject({ error: 'duplicate', field: 'url', message: expect.stringMatching(/already being processed/) });
      expect(await rows()).toHaveLength(1);
    });

    it('then a URL whose earlier submission has finished without a listing can be submitted again', async () => {
      const first = await submit(valid());
      await db.prepare(`UPDATE submissions SET status = 'autoqa_failed' WHERE id = ?`).bind(first.body.id).run();

      const { response } = await submit(valid());

      expect(response.status).toBe(201);
      expect(await rows()).toHaveLength(2);
    });
  });
});

describe('given the Worker in its runtime, with no Turnstile secret, as a fresh deploy has', () => {
  let root: string;
  let server: TestHarness;

  beforeAll(async () => {
    const copy = copyWorkerProject('worker-submissions-runtime-');
    root = copy.root;
    server = createTestHarness({ root: copy.workerRoot, workers: [{ configPath: './wrangler.jsonc' }] });
    await server.listen();
    await server.getWorker().applyD1Migrations('DB');
  });

  afterAll(async () => {
    await server?.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('when a submission is posted, then it is refused with 503 not_configured', async () => {
    const response = await server.fetch('/api/submissions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(valid()) });

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'not_configured', message: 'Submissions are not configured on this site yet.' });
  });

  it('when the form asks for its configuration, then it gets the public site key and is told submissions are off', async () => {
    const response = await server.fetch('/api/submissions/config');

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ turnstileSiteKey: await configuredSiteKey(), accepting: false });
  });

  it('when the form previews a URL, then it is refused with 503 not_configured, since the GitHub App is not configured either', async () => {
    const response = await server.fetch(`/api/submissions/preview?url=${encodeURIComponent('https://example.com/rope')}`);

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: 'not_configured' });
  });

  it('when /api/submissions is read with GET, then it is a 405 allowing only POST', async () => {
    const response = await server.fetch('/api/submissions');

    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('POST');
  });
});

describe('given the Worker in its runtime with the Turnstile secret and the GitHub App set', () => {
  let root: string;
  let server: TestHarness;

  beforeAll(async () => {
    const copy = copyWorkerProject('worker-submissions-secret-');
    root = copy.root;
    server = createTestHarness({
      root: copy.workerRoot,
      workers: [{ configPath: './wrangler.jsonc', secrets: { TURNSTILE_SECRET_KEY: PASSING_SECRET, ...WITH_APP } }],
    });
    await server.listen();
    await server.getWorker().applyD1Migrations('DB');
  });

  afterAll(async () => {
    await server?.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('when the form previews a URL that is not on GitHub, then the Worker answers it, with its own rate limit binding, for the submitter to name', async () => {
    const response = await server.fetch(`/api/submissions/preview?url=${encodeURIComponent('https://example.com/rope')}`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ nameSource: 'submitter', name: null, description: '' });
  });

  it('when the form asks for its configuration, then it is told submissions are accepted', async () => {
    expect(await (await server.fetch('/api/submissions/config')).json()).toEqual({ turnstileSiteKey: await configuredSiteKey(), accepting: true });
  });

  it('when a submission without a Turnstile token is posted, then it is refused with 400', async () => {
    const response = await server.fetch('/api/submissions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(valid({ turnstileToken: undefined })),
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: 'turnstile_required' });
  });
});
