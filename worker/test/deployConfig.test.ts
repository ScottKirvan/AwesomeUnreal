import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { siteAddress } from '../../site-address.mjs';
import { DYNAMIC_FEED_PATH, MCP_PATH } from '../../app/src/lib/generators.js';
import { addressProblems, databaseIdProblems } from '../scripts/check-deploy-config.mjs';
const workerDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wranglerConfig = path.join(workerDir, 'wrangler.jsonc');
const checkScript = path.join(workerDir, 'scripts/check-deploy-config.mjs');
const hostname = new URL(siteAddress().origin).hostname;
const DATABASE_ID = '0b1c2d3e-4f50-4617-8293-a4b5c6d7e8f9';

async function readWorkerConfig() {
  const { unstable_readConfig } = await import('wrangler');
  return unstable_readConfig({ config: wranglerConfig });
}

describe("the Worker's wrangler.jsonc", () => {
  it('given site-address.mjs, then its only route is the custom domain of the site address', async () => {
    const config = await readWorkerConfig();
    expect(config.routes).toEqual([{ pattern: hostname, custom_domain: true }]);
    expect(addressProblems(config, hostname)).toEqual([]);
  });

  it('then it has no workers.dev or preview URLs, so the custom domain is the one public address', async () => {
    const config = await readWorkerConfig();
    expect(config.workers_dev).toBe(false);
    expect(config.preview_urls).toBe(false);
  });

  it('then the dynamic feed route runs the Worker first, so no static file can answer it', async () => {
    const config = await readWorkerConfig();
    expect(config.assets?.run_worker_first).toContain(`/${DYNAMIC_FEED_PATH}`);
  });

  it('then the MCP endpoint runs the Worker first, so no static file can answer it', async () => {
    const config = await readWorkerConfig();
    expect(config.assets?.run_worker_first).toContain(`/${MCP_PATH}`);
  });

  it('then tool calls on the MCP endpoint have a rate limit binding of their own', async () => {
    const config = await readWorkerConfig();
    const limiter = config.ratelimits?.find((binding) => binding.name === 'MCP_RATE_LIMITER');
    expect(limiter?.simple).toEqual({ limit: expect.any(Number), period: 60 });
  });

  // Workers observability is open (cloudflare.md §8); off until Scott decides.
  it('then Workers observability is off', async () => {
    const config = await readWorkerConfig();
    expect(config.observability).toEqual({ enabled: false });
  });
});

describe('addressProblems', () => {
  const good = { routes: [{ pattern: hostname, custom_domain: true }], workers_dev: false, preview_urls: false };

  it('given the custom domain alone and no workers.dev or preview URLs, then there are none', () => {
    expect(addressProblems(good, hostname)).toEqual([]);
  });

  it.each([
    ['another hostname', { ...good, routes: [{ pattern: 'other.example.com', custom_domain: true }] }],
    ['a zone route instead of a custom domain', { ...good, routes: [{ pattern: `${hostname}/*`, zone_name: 'scottkirvan.com' }] }],
    ['a second route', { ...good, routes: [...good.routes, { pattern: 'b.example.com', custom_domain: true }] }],
    ['no routes', { workers_dev: false, preview_urls: false }],
  ])('given %s, then the route is reported', (_label, config) => {
    expect(addressProblems(config, hostname).join('\n')).toMatch(new RegExp(`routes.*${hostname.replaceAll('.', '\\.')}`));
  });

  it.each([
    ['workers_dev', { ...good, workers_dev: true }],
    ['workers_dev', { routes: good.routes, preview_urls: false }],
    ['preview_urls', { ...good, preview_urls: true }],
    ['preview_urls', { routes: good.routes, workers_dev: false }],
  ])('given %s not set to false, then it is reported', (key, config) => {
    expect(addressProblems(config, hostname).join('\n')).toContain(key);
  });
});

describe('databaseIdProblems', () => {
  it('given the DB binding has a D1 database ID, then there are none', () => {
    expect(databaseIdProblems({ d1_databases: [{ binding: 'DB', database_id: DATABASE_ID }] })).toEqual([]);
  });

  it.each([
    ['no database_id', { d1_databases: [{ binding: 'DB' }] }],
    ['a placeholder database_id', { d1_databases: [{ binding: 'DB', database_id: 'TODO' }] }],
    ['no DB binding', { d1_databases: [] }],
  ])('given %s, then it says where the ID goes', (_label, config) => {
    expect(databaseIdProblems(config).join('\n')).toMatch(/database_id.*worker\/wrangler\.jsonc/);
  });
});

describe('npm run check-deploy-config', () => {
  function check(configText: string) {
    const dir = mkdtempSync(path.join(tmpdir(), 'deploy-config-'));
    try {
      const file = path.join(dir, 'wrangler.jsonc');
      writeFileSync(file, configText);
      return spawnSync(process.execPath, [checkScript, '--config', file], {
        cwd: workerDir,
        encoding: 'utf8',
        env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' },
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  const noId = readFileSync(wranglerConfig, 'utf8').replace(/^\s*"database_id":.*\r?\n/m, '');
  const withId = noId.replace('"binding": "DB",', `"binding": "DB",\n      "database_id": "${DATABASE_ID}",`);

  it('given a config with no database_id, then it fails, saying nothing remote was touched', () => {
    const result = check(noId);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('database_id');
    expect(result.stderr).toContain('Nothing remote was touched');
  });

  it('given a config with a database_id, then it passes', () => {
    expect(withId).toContain(DATABASE_ID);
    const result = check(withId);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });
});
