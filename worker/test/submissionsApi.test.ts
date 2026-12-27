import { rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { D1Database } from '@cloudflare/workers-types';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestHarness, type TestHarness } from 'wrangler';
import { normalizeSubjectUrl } from '../../app/src/lib/subjectUrl.js';
import { handle } from '../src/index.js';
import { LIMITS, MAX_REDIRECTS, type Outbound, REACHABILITY_TIMEOUT_MS, SITEVERIFY_URL, type SubmissionEnv } from '../src/submissions.js';
import { catalogRecords } from './catalogRecords.js';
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

interface Call {
  url: string;
  init: RequestInit;
}

// Stands in for the network: siteverify answers as Cloudflare does for each test secret,
// and every other URL answers from `pages` (200 when absent).
function network(
  pages: Record<string, () => Response | Promise<Response>> = {},
  live: { hostname?: string; action?: string } = { hostname: PRODUCTION_HOST, action: 'submit-resource' },
) {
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
    const page = pages[url];
    return page ? page() : new Response('<html>a plugin</html>', { status: 200 });
  };
  return { outbound, calls, siteverify };
}

function context(): ExecutionContext {
  return { waitUntil: () => {}, passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext;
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
  let env: SubmissionEnv;
  let db: D1Database;

  async function submit(body: unknown, options: { secret?: string | null; net?: ReturnType<typeof network>; headers?: Record<string, string> } = {}) {
    const net = options.net ?? network();
    const secret = options.secret === undefined ? PASSING_SECRET : options.secret;
    const testEnv = { ...env, ...(secret === null ? { TURNSTILE_SECRET_KEY: undefined } : { TURNSTILE_SECRET_KEY: secret }) };
    const response = await handle(post(body, options.headers), testEnv, context(), {} as Cache, net.outbound);
    return { response, body: (await response.json()) as Record<string, unknown>, net };
  }

  async function rows(): Promise<Record<string, unknown>[]> {
    return (await db.prepare('SELECT * FROM submissions ORDER BY created_at').all<Record<string, unknown>>()).results;
  }

  beforeAll(async () => {
    const copy = copyWorkerProject('worker-submissions-');
    root = copy.root;
    server = createTestHarness({ root: copy.workerRoot, workers: [{ configPath: './wrangler.jsonc' }] });
    await server.listen();
  });

  beforeEach(async () => {
    await server.reset();
    const worker = server.getWorker<SubmissionEnv>();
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

  describe('when a visitor submits a valid resource with a passing Turnstile token', () => {
    it('then it is recorded as received and its id and status are returned', async () => {
      const { response, body } = await submit(valid());

      expect(response.status).toBe(201);
      expect(body).toEqual({ id: expect.stringMatching(/^[0-9a-f-]{36}$/), status: 'received' });
      expect(await rows()).toEqual([
        {
          id: body.id, submitter_did: null, name: 'Rope Physics', description: 'Verlet rope simulation for UE5.',
          submitted_url: 'https://github.com/someone/rope-physics', subject_url: 'https://github.com/someone/rope-physics',
          subject_key: 'https://github.com/someone/rope-physics',
          category: 'AI', status: 'received', status_detail: null, autoqa_run_id: null, resource_id: null,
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

    it('then the only requests made are siteverify and the submitted URL: nothing goes to GitHub\'s API', async () => {
      const { net } = await submit(valid());

      expect(net.calls.map((c) => c.url)).toEqual([SITEVERIFY_URL, 'https://github.com/someone/rope-physics']);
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
      ['name', { name: undefined }, /name is required/],
      ['name', { name: '   ' }, /name is required/],
      ['name', { name: 'n'.repeat(LIMITS.name + 1) }, /at most 100 characters/],
      ['name', { name: 'Two\nlines' }, /single line/],
      ['description', { description: undefined }, /description is required/],
      ['description', { description: 'd'.repeat(LIMITS.description + 1) }, /at most 300 characters/],
      ['description', { description: 'Two\r\nlines' }, /single line/],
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
      const { response } = await submit(valid({ name: 'ü'.repeat(LIMITS.name), description: '😀'.repeat(LIMITS.description) }));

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

      const started = Date.now();
      const response = await handle(post(valid({ url })), { ...env, TURNSTILE_SECRET_KEY: PASSING_SECRET } as SubmissionEnv, context(), {} as Cache, hanging);

      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ message: `url could not be reached: no answer within ${REACHABILITY_TIMEOUT_MS / 1000} seconds` });
      expect(Date.now() - started).toBeLessThan(REACHABILITY_TIMEOUT_MS + 2000);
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

  it('when /api/submissions is read with GET, then it is a 405 allowing only POST', async () => {
    const response = await server.fetch('/api/submissions');

    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('POST');
  });
});

describe('given the Worker in its runtime with the Turnstile secret set', () => {
  let root: string;
  let server: TestHarness;

  beforeAll(async () => {
    const copy = copyWorkerProject('worker-submissions-secret-');
    root = copy.root;
    server = createTestHarness({
      root: copy.workerRoot,
      workers: [{ configPath: './wrangler.jsonc', secrets: { TURNSTILE_SECRET_KEY: PASSING_SECRET } }],
    });
    await server.listen();
    await server.getWorker().applyD1Migrations('DB');
  });

  afterAll(async () => {
    await server?.close();
    rmSync(root, { recursive: true, force: true });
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
