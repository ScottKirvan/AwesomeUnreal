import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestHarness, type TestHarness } from 'wrangler';
import { appKey, CLIENT_ID } from './githubStub.js';
import { copyWorkerProject } from './workerProject.js';

const RUNS = 50;
// The Free plan allows 10 ms of CPU per request; "well within" is half of it.
const BUDGET_MS = 5;

// Runs inside workerd. GitHub answers at once from memory, so with no I/O left the time
// each preview takes is the Worker's CPU time. ?cold=1 forgets the installation token
// before each run, so every run signs an App JWT and exchanges it, as the first preview
// in an isolate does.
const MEASURE_WORKER = `
import { handle } from './index';
import { forgetInstallationToken } from './github';

const repository = JSON.stringify({ id: 1, name: 'Rope-Physics', description: 'Verlet rope simulation for UE5.', private: false });
const github = async (url, init) => {
  if (url.endsWith('/installation')) return new Response(JSON.stringify({ id: 4242 }));
  if (url.endsWith('/access_tokens')) {
    return new Response(JSON.stringify({ token: 'ghs_x', expires_at: new Date(Date.now() + 3600000).toISOString() }), { status: 201 });
  }
  return new Response(repository);
};
const openLimiter = { limit: async () => ({ success: true }) };

export default {
  async fetch(request, env, ctx) {
    const { searchParams } = new URL(request.url);
    const runs = Number(searchParams.get('runs'));
    const cold = searchParams.get('cold') === '1';
    const testEnv = { ...env, PREVIEW_RATE_LIMITER: openLimiter };
    if (searchParams.get('app') !== '1') {
      delete testEnv.GITHUB_APP_CLIENT_ID;
      delete testEnv.GITHUB_APP_PRIVATE_KEY;
    }
    const target = () => new Request('https://measure.test/api/submissions/preview?url=' + encodeURIComponent('https://github.com/someone/rope-physics'));
    forgetInstallationToken();
    const first = await (await handle(target(), testEnv, ctx, caches.default, github)).json();
    const times = [];
    for (let i = 0; i < runs; i += 1) {
      if (cold) forgetInstallationToken();
      const start = performance.now();
      const response = await handle(target(), testEnv, ctx, caches.default, github);
      await response.arrayBuffer();
      times.push(performance.now() - start);
    }
    return Response.json({ first, meanMs: times.reduce((a, b) => a + b, 0) / runs, maxMs: Math.max(...times) });
  },
};
`;

describe('given GET /api/submissions/preview of a GitHub repository, with GitHub answering at once', () => {
  let root: string;
  let server: TestHarness;

  beforeAll(async () => {
    const copy = copyWorkerProject('worker-preview-cpu-');
    root = copy.root;
    writeFileSync(path.join(copy.workerRoot, 'src/measure.js'), MEASURE_WORKER);
    const config = readFileSync(path.join(copy.workerRoot, 'wrangler.jsonc'), 'utf8').replace('"main": "./src/index.ts"', '"main": "./src/measure.js"');
    writeFileSync(path.join(copy.workerRoot, 'wrangler.measure.jsonc'), config);
    server = createTestHarness({
      root: copy.workerRoot,
      workers: [{ configPath: './wrangler.measure.jsonc', secrets: { GITHUB_APP_CLIENT_ID: CLIENT_ID, GITHUB_APP_PRIVATE_KEY: appKey().privateKey } }],
    });
    await server.listen();
  });

  afterAll(async () => {
    await server?.close();
    rmSync(root, { recursive: true, force: true });
  });

  it.each([
    ['without the GitHub App', '0', '0'],
    ['with the GitHub App and a cached installation token', '1', '0'],
    ['with the GitHub App, signing a JWT and exchanging it for a token every time', '1', '1'],
  ])(`when it is answered %s, then the Worker CPU time stays under ${BUDGET_MS} ms`, async (_label, app, cold) => {
    const response = await server.fetch(`/measure?runs=${RUNS}&app=${app}&cold=${cold}`);
    expect(response.status).toBe(200);
    const figures = (await response.json()) as { first: unknown; meanMs: number; maxMs: number };

    console.log('preview CPU', _label, JSON.stringify(figures));
    expect(figures.first).toEqual({ nameSource: 'github', name: 'Rope-Physics', description: 'Verlet rope simulation for UE5.' });
    expect(figures.meanMs).toBeLessThan(BUDGET_MS);
  });
});
