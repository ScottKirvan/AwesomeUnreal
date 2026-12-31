import { rmSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createTestHarness, type TestHarness } from 'wrangler';
import type { AuthEnv } from '../src/auth/routes.js';
import { handle } from '../src/index.js';
import { d1Baseline } from './freshState.js';
import { copyWorkerProject } from './workerProject.js';

const ORIGIN = 'https://awesomeunreal.scottkirvan.com';

function makeCtx(): ExecutionContext {
  return { waitUntil: () => {}, passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext;
}

const dummyCache = {
  match: async () => undefined,
  put: async () => {},
  delete: async () => false,
} as unknown as Cache;

describe('rank history API (GET /api/devrank-history, GET /api/plugin-rank-history)', () => {
  let root: string;
  let server: TestHarness;
  let env: AuthEnv;
  let restoreDb: () => Promise<void>;

  beforeAll(async () => {
    let workerRoot: string;
    ({ root, workerRoot } = copyWorkerProject('worker-rank-history-api-'));
    server = createTestHarness({ root: workerRoot, workers: [{ configPath: './wrangler.jsonc' }] });
    await server.listen();
    const worker = server.getWorker<Env>();
    await worker.applyD1Migrations('DB');
    env = (await worker.getEnv()) as unknown as AuthEnv;
    restoreDb = await d1Baseline(env.DB);
  });

  afterEach(async () => {
    await restoreDb();
  });

  afterAll(async () => {
    await server?.close();
    rmSync(root, { recursive: true, force: true });
  });

  const get = (path: string, method = 'GET') => handle(new Request(`${ORIGIN}${path}`, { method }), env, makeCtx(), dummyCache);

  async function seedDev(owner: string, rank: number, score: number, at: number) {
    await env.DB.prepare('INSERT INTO devrank_history (owner_slug, dev_rank, score, recorded_at) VALUES (?, ?, ?, ?)')
      .bind(owner, rank, score, at)
      .run();
  }

  async function seedPlugin(id: string, rank: number, score: number, stars: number, at: number) {
    await env.DB.prepare(
      'INSERT INTO plugin_rank_history (resource_id, popularity_rank, score, stars, recorded_at) VALUES (?, ?, ?, ?, ?)',
    )
      .bind(id, rank, score, stars, at)
      .run();
  }

  describe('GET /api/devrank-history', () => {
    it('given no owner, then it answers 400 naming the parameter', async () => {
      for (const path of ['/api/devrank-history', '/api/devrank-history?owner=%20%20']) {
        const res = await get(path);
        expect(res.status).toBe(400);
        const body = (await res.json()) as { error?: unknown; parameter?: unknown };
        expect(JSON.stringify(body)).toContain('owner');
      }
    });

    it("given recorded snapshots, then it returns that owner's, oldest first, matching the owner case-insensitively", async () => {
      await seedDev('alice', 4, 2.5, 2000);
      await seedDev('alice', 7, 1.25, 1000);
      await seedDev('bob', 1, 9, 1500);
      const res = await get('/api/devrank-history?owner=Alice');
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('public, max-age=300');
      expect(await res.json()).toEqual({
        ok: true,
        owner: 'alice',
        history: [
          { devRank: 7, score: 1.25, recordedAt: 1000 },
          { devRank: 4, score: 2.5, recordedAt: 2000 },
        ],
      });
    });

    it('given an owner with no history, then it returns an empty history', async () => {
      const res = await get('/api/devrank-history?owner=nobody');
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, owner: 'nobody', history: [] });
    });

    it('given a write method, then it is refused', async () => {
      const res = await get('/api/devrank-history?owner=alice', 'DELETE');
      expect(res.status).toBe(405);
    });
  });

  describe('GET /api/plugin-rank-history', () => {
    it('given no id, then it answers 400 naming the parameter', async () => {
      for (const path of ['/api/plugin-rank-history', '/api/plugin-rank-history?id=']) {
        const res = await get(path);
        expect(res.status).toBe(400);
        expect(JSON.stringify(await res.json())).toContain('id');
      }
    });

    it("given recorded snapshots, then it returns that resource's, oldest first, with stars", async () => {
      await seedPlugin('res-a', 12, 0.5, 40, 3000);
      await seedPlugin('res-a', 20, 0.25, 30, 1000);
      await seedPlugin('res-b', 1, 3, 900, 2000);
      const res = await get('/api/plugin-rank-history?id=res-a');
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('public, max-age=300');
      expect(await res.json()).toEqual({
        ok: true,
        id: 'res-a',
        history: [
          { popularityRank: 20, score: 0.25, stars: 30, recordedAt: 1000 },
          { popularityRank: 12, score: 0.5, stars: 40, recordedAt: 3000 },
        ],
      });
    });

    it('given a resource with no history, then it returns an empty history', async () => {
      const res = await get('/api/plugin-rank-history?id=res-none');
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, id: 'res-none', history: [] });
    });
  });
});
