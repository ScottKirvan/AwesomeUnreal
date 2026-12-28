import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { D1Database } from '@cloudflare/workers-types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestHarness, type TestHarness } from 'wrangler';
import { catalogRecords } from './catalogRecords.js';
import { loadIntoD1 } from './d1Target.js';
import { copyWorkerProject } from './workerProject.js';

const RECORDS = 240;
const RUNS = 50;
// The Free plan allows 10 ms of CPU per request; "well within" is half of it.
const BUDGET_MS = 5;

// Runs inside workerd. It answers each request once against the real local D1 and records
// each result as the JSON text D1 sends, then replays the request with a D1 stand-in that
// only parses that text, as the binding does, and a cache that always misses. With no I/O
// left, the time each replay takes is the Worker's CPU time for a cache miss.
const MEASURE_WORKER = `
import { handle } from './index';

function recording(db, results) {
  return {
    prepare: (sql) => ({
      ...statement(db.prepare(sql), sql + '[]', results),
      bind: (...params) => statement(db.prepare(sql).bind(...params), sql + JSON.stringify(params), results),
    }),
    batch: async (statements) => Promise.all(statements.map((s) => s.all())),
  };
}

function statement(real, key, results) {
  const record = (method) => async (...args) => {
    const result = await real[method](...args);
    results.set(key + method, JSON.stringify(result ?? null));
    return result;
  };
  return { raw: record('raw'), first: record('first'), all: record('all'), run: record('run') };
}

function replaying(results) {
  const replay = (key) => (method) => async () => JSON.parse(results.get(key + method));
  const statement = (key) => {
    const forKey = replay(key);
    return { raw: forKey('raw'), first: forKey('first'), all: forKey('all'), run: forKey('run') };
  };
  return {
    prepare: (sql) => ({ ...statement(sql + '[]'), bind: (...params) => statement(sql + JSON.stringify(params)) }),
    batch: async (statements) => Promise.all(statements.map((s) => s.all())),
  };
}

const missingCache = { match: async () => undefined, put: async () => {} };
const openLimiter = { limit: async () => ({ success: true }) };

// ?mcp= is a JSON-RPC message POSTed to /mcp as a 2025-11-25 client sends it; ?path= is a GET.
function requestFor(searchParams) {
  const message = searchParams.get('mcp');
  if (message === null) return new Request('https://measure.test' + searchParams.get('path'));
  return new Request('https://measure.test/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-11-25' },
    body: message,
  });
}

function resourcesIn(body) {
  if (body.startsWith('<?xml')) return body.split('<item>').length - 1;
  const parsed = JSON.parse(body);
  if (!parsed.result) return parsed.resources.length;
  if (parsed.result.isError) throw new Error(parsed.result.content[0].text);
  const tool = JSON.parse(parsed.result.content[0].text);
  return tool.resources ? tool.resources.length : 1;
}

export default {
  async fetch(request, env, ctx) {
    const { searchParams } = new URL(request.url);
    const target = () => requestFor(searchParams);
    const runs = Number(searchParams.get('runs'));
    const results = new Map();

    const recorded = await handle(target(), { ...env, DB: recording(env.DB, results), MCP_RATE_LIMITER: openLimiter }, ctx, missingCache);
    const body = await recorded.text();

    const replayEnv = { ...env, DB: replaying(results), MCP_RATE_LIMITER: openLimiter };
    const times = [];
    const start = performance.now();
    for (let i = 0; i < runs; i += 1) {
      const runStart = performance.now();
      const response = await handle(target(), replayEnv, ctx, missingCache);
      await response.arrayBuffer();
      times.push(performance.now() - runStart);
    }
    const meanMs = (performance.now() - start) / runs;
    const replayed = await (await handle(target(), replayEnv, ctx, missingCache)).text();
    if (replayed !== body) throw new Error('the replay differs from the recorded response');
    const resources = resourcesIn(body);
    return Response.json({ meanMs, maxMs: Math.max(...times), bytes: body.length, resources });
  },
};
`;

function mcpCall(name: string, args: Record<string, unknown>): string {
  return JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
}

describe(`given ${RECORDS} catalog records in local D1`, () => {
  let root: string;
  let server: TestHarness;

  beforeAll(async () => {
    const copy = copyWorkerProject('worker-cpu-');
    root = copy.root;
    writeFileSync(path.join(copy.workerRoot, 'src/measure.js'), MEASURE_WORKER);
    const config = readFileSync(path.join(copy.workerRoot, 'wrangler.jsonc'), 'utf8')
      .replace('"main": "./src/index.ts"', '"main": "./src/measure.js"');
    writeFileSync(path.join(copy.workerRoot, 'wrangler.measure.jsonc'), config);
    server = createTestHarness({ root: copy.workerRoot, workers: [{ configPath: './wrangler.measure.jsonc' }] });
    await server.listen();

    const worker = server.getWorker<{ DB: D1Database }>();
    await worker.applyD1Migrations('DB');
    const { DB: db } = await worker.getEnv();
    await loadIntoD1(db, catalogRecords(RECORDS));
  });

  afterAll(async () => {
    await server?.close();
    rmSync(root, { recursive: true, force: true });
  });

  it.each([
    ['the first page of the full catalog, in the default order', '/api/catalog?showArchived=1&limit=100'],
    ['the last page of the full catalog, sorted by name', '/api/catalog?showArchived=1&limit=100&offset=200&sort=name'],
    ['a search with filters', '/api/catalog?q=lorem&ue=UE5,5.4&showArchived=1&limit=100'],
    ['the RSS feed of the first 100 of the full catalog, in the default order', '/feeds/rss.xml?showArchived=1&limit=100'],
    ['the RSS feed of the last page of the full catalog, sorted by name', '/feeds/rss.xml?showArchived=1&limit=100&offset=200&sort=name'],
    ['the RSS feed of a search with filters', '/feeds/rss.xml?q=lorem&ue=UE5,5.4&showArchived=1&limit=100'],
    ['MCP search_catalog of the first 100 of the full catalog', mcpCall('search_catalog', { showArchived: true, limit: 100 })],
    ['MCP search_catalog of the last page, sorted by name', mcpCall('search_catalog', { showArchived: true, limit: 100, offset: 200, sort: 'name' })],
    ['MCP search_catalog of a search with filters', mcpCall('search_catalog', { q: 'lorem', ue: ['UE5', '5.4'], showArchived: true, limit: 100 })],
    ['MCP get_resource', mcpCall('get_resource', { id: 'res-1' })],
    ['MCP list_filter_values', mcpCall('list_filter_values', {})],
  ])(`when %s is answered from D1 on a cache miss, then the Worker CPU time stays under ${BUDGET_MS} ms`, async (_label, target) => {
    const query = target.startsWith('/') ? 'path' : 'mcp';
    const response = await server.fetch(`/measure?runs=${RUNS}&${query}=${encodeURIComponent(target)}`);
    expect(response.status).toBe(200);
    const figures = (await response.json()) as { meanMs: number; maxMs: number; bytes: number; resources: number };

    console.log('catalog CPU', target, JSON.stringify(figures));
    expect(figures.resources).toBeGreaterThan(0);
    expect(figures.meanMs).toBeLessThan(BUDGET_MS);
  });
});
