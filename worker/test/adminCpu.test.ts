import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { D1Database } from '@cloudflare/workers-types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestHarness, type TestHarness } from 'wrangler';
import { generateDpopKeyPair } from '../src/auth/atprotoOAuth.js';
import { buildSessionCookie, createOAuthSession, signSessionToken, upsertAccount } from '../src/auth/session.js';
import { catalogRecords } from './catalogRecords.js';
import { appKey } from './githubStub.js';
import { copyWorkerProject } from './workerProject.js';

const QUEUED = 150;
const RUNS = 50;
// The Free plan allows 10 ms of CPU per request; "well within" is half of it.
const BUDGET_MS = 5;

// Runs inside workerd. Each request is answered once against the real local D1, recording
// each statement's result by its SQL (the ids and times bound differ from run to run), then
// replayed with a D1 stand-in that only parses that text, as the binding does. GitHub
// answers from memory, so with no I/O left the time each replay takes is the Worker's CPU
// time, including checking the session cookie and the editor's permission.
const MEASURE_WORKER = `
import { handle } from './index';
import { forgetInstallationToken } from './github';

function recording(db, results) {
  const statement = (real, sql) => {
    const record = (method) => async (...args) => {
      const result = await real[method](...args);
      results.set(sql + method, JSON.stringify(result ?? null));
      return result;
    };
    return { raw: record('raw'), first: record('first'), all: record('all'), run: record('run') };
  };
  return {
    prepare: (sql) => ({ ...statement(db.prepare(sql), sql), bind: (...params) => statement(db.prepare(sql).bind(...params), sql) }),
    batch: async (statements) => Promise.all(statements.map((s) => s.all())),
  };
}

function replaying(results) {
  const statement = (sql) => {
    const replay = (method) => async () => JSON.parse(results.get(sql + method));
    return { raw: replay('raw'), first: replay('first'), all: replay('all'), run: replay('run') };
  };
  return { prepare: (sql) => ({ ...statement(sql), bind: () => statement(sql) }), batch: async (statements) => Promise.all(statements.map((s) => s.all())) };
}

export default {
  async fetch(request, env, ctx) {
    const input = await request.json();
    const network = async (url) => {
      if (url.endsWith('/installation')) return Response.json({ id: 4242 });
      if (url.endsWith('/access_tokens')) return Response.json({ token: 'ghs_x', expires_at: new Date(Date.now() + 3600000).toISOString() }, { status: 201 });
      if (url.endsWith('/dispatches')) return new Response(null, { status: 204 });
      throw new Error('unexpected ' + url);
    };
    const target = () => new Request('https://measure.test' + input.path, {
      method: input.method,
      headers: { cookie: input.cookie, origin: 'https://measure.test', 'content-type': 'application/json' },
      ...(input.body === undefined ? {} : { body: JSON.stringify(input.body) }),
    });
    const vars = { SESSION_SECRET: input.sessionSecret, ...input.env };
    forgetInstallationToken();
    const results = new Map();
    const recorded = await handle(target(), { ...env, ...vars, DB: recording(env.DB, results) }, ctx, caches.default, network);
    const body = await recorded.text();
    if (recorded.status !== 200) return Response.json({ status: recorded.status, body });

    const replayEnv = { ...env, ...vars, DB: replaying(results) };
    const times = [];
    for (let i = 0; i < input.runs; i += 1) {
      const start = performance.now();
      const response = await handle(target(), replayEnv, ctx, caches.default, network);
      await response.arrayBuffer();
      times.push(performance.now() - start);
    }
    return Response.json({ status: 200, bytes: body.length, body: JSON.parse(body), meanMs: times.reduce((a, b) => a + b, 0) / input.runs, maxMs: Math.max(...times) });
  },
};
`;

// A code review the size of a real one (cloudflare.md §3 stores up to about 48 KB of it).
function bigAutoqa(i: number): string {
  const findings = Array.from({ length: 120 }, (_, n) => ({
    bucket: 'quality',
    severity: n % 7 === 0 ? 'warn' : 'pass',
    rule: `rule-${n}`,
    message: `Finding ${n} of submission ${i}: ${'lorem ipsum dolor sit amet '.repeat(6)}`,
    evidence: `Source/Plugin/Private/File${n}.cpp:${n}`,
    penalty: n % 7 === 0 ? 2 : 0,
  }));
  return JSON.stringify({
    outcome: {
      version: 1,
      runId: 1000 + i,
      evaluatedAt: '2026-12-27T10:00:00.000Z',
      rules: [{ rule: 'questionable-license', outcome: 'hold', needs: 'petition', detail: 'It has no license.' }],
      safety: { verdict: 'safe', failedChecks: [], overallScore: 80 },
      blacklist: { checked: true, against: 'submissions', rejectionsChecked: 12, matches: [] },
      repository: { forkParent: null },
    },
    codeReview: {
      scope: 'tree',
      evaluatedAt: '2026-12-27T10:00:00.000Z',
      buckets: ['safety', 'style', 'quality', 'health'].map((id) => ({ id, label: id, score: 70, findings })),
    },
  });
}

describe(`given ${QUEUED} queued submissions in local D1, each with a full code review`, () => {
  let root: string;
  let server: TestHarness;
  const sessionSecret = 'test-session-secret-for-admin-cpu';
  let cookie: string;
  const refresh = appKey();

  beforeAll(async () => {
    const copy = copyWorkerProject('worker-admin-cpu-');
    root = copy.root;
    writeFileSync(path.join(copy.workerRoot, 'src/measure.js'), MEASURE_WORKER);
    const config = readFileSync(path.join(copy.workerRoot, 'wrangler.jsonc'), 'utf8').replace('"main": "./src/index.ts"', '"main": "./src/measure.js"');
    writeFileSync(path.join(copy.workerRoot, 'wrangler.measure.jsonc'), config);
    server = createTestHarness({ root: copy.workerRoot, workers: [{ configPath: './wrangler.measure.jsonc' }] });
    await server.listen();

    const worker = server.getWorker<{ DB: D1Database }>();
    await worker.applyD1Migrations('DB');
    const { DB: db } = await worker.getEnv();
    const [record] = catalogRecords(1);
    await db.prepare('INSERT INTO resources (id, record_json) VALUES (?, ?)').bind(record.id, JSON.stringify({ ...record, category: 'AI' })).run();
    const statements = Array.from({ length: QUEUED }, (_, i) =>
      db
        .prepare(
          `INSERT INTO submissions (id, name, name_source, description, submitted_url, subject_url, category, status, status_detail, autoqa_json, created_at, updated_at)
           VALUES (?, ?, 'github', 'A plugin.', ?, ?, 'AI', 'held', 'It has no license.', ?, ?, ?)`,
        )
        .bind(`s${i}`, `Plugin ${i}`, `https://github.com/o/p${i}`, `https://github.com/o/p${i}`, bigAutoqa(i), new Date(Date.UTC(2026, 11, 1) + i * 60_000).toISOString(), '2026-12-27T00:00:00.000Z'),
    );
    await db.batch(statements);

    const did = 'did:plc:cpu-editor';
    await upsertAccount(db as unknown as D1Database, did, new Date().toISOString(), 'editor.example.com');
    await db.prepare("INSERT INTO role_grants (did, role, granted_by_did, granted_at) VALUES (?, 'editor', 'did:plc:owner', '2026-12-01T00:00:00.000Z')").bind(did).run();
    const sessionId = crypto.randomUUID();
    await createOAuthSession(db as unknown as D1Database, {
      sessionId, did, handle: 'editor.example.com', pdsUrl: 'https://pds.example.com', issuer: 'https://auth.example.com',
      accessToken: 'a', refreshToken: 'r', dpopJwkJson: (await generateDpopKeyPair()).privateJwkJson, expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    });
    cookie = buildSessionCookie(await signSessionToken(sessionId, sessionSecret), 'https://measure.test').split(';')[0];
  });

  afterAll(async () => {
    await server?.close();
    rmSync(root, { recursive: true, force: true });
  });

  async function measure(path: string, method = 'GET', body?: unknown, env: Record<string, string> = {}) {
    const response = await server.fetch('/measure', {
      method: 'POST',
      body: JSON.stringify({ runs: RUNS, path, method, body, env, cookie, sessionSecret }),
    });
    expect(response.status).toBe(200);
    return (await response.json()) as { status: number; bytes: number; body: Record<string, unknown>; meanMs: number; maxMs: number };
  }

  it(`when an editor loads a full page of the queue (100), then the Worker CPU time, the session and permission check included, stays under ${BUDGET_MS} ms`, async () => {
    const figures = await measure('/api/admin/queue?limit=100');
    console.log('admin CPU queue', JSON.stringify({ ...figures, body: undefined }));
    expect(figures.status).toBe(200);
    expect((figures.body.submissions as unknown[]).length).toBe(100);
    expect(figures.meanMs).toBeLessThan(BUDGET_MS);
  });

  it(`when an editor accepts one and the refresh App starts a deploy, then the Worker CPU time stays under ${BUDGET_MS} ms`, async () => {
    const figures = await measure('/api/admin/submissions/s5/accept', 'POST', {}, {
      GITHUB_REFRESH_APP_CLIENT_ID: 'Iv23liRefreshAppTest',
      GITHUB_REFRESH_APP_PRIVATE_KEY: refresh.privateKey,
    });
    console.log('admin CPU accept', JSON.stringify({ ...figures, body: undefined }));
    expect(figures.status).toBe(200);
    expect(figures.body.deploy).toEqual({ status: 'started' });
    expect(figures.meanMs).toBeLessThan(BUDGET_MS);
  });
});
