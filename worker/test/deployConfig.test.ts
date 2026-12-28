import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SITE_ENVIRONMENTS, siteAddress, type SiteEnvironment } from '../../site-address.mjs';
import { DYNAMIC_FEED_PATH, MCP_PATH } from '../../app/src/lib/generators.js';
import { writeBuildEnvironment } from '../../build-environment.mjs';
import {
  addressProblems,
  databaseIdProblems,
  environmentProblems,
  wranglerEnvFor,
} from '../scripts/check-deploy-config.mjs';
const workerDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wranglerConfig = path.join(workerDir, 'wrangler.jsonc');
const checkScript = path.join(workerDir, 'scripts/check-deploy-config.mjs');
const hostname = new URL(siteAddress('production').origin).hostname;
const DATABASE_ID = '0b1c2d3e-4f50-4617-8293-a4b5c6d7e8f9';

async function readWorkerConfig(env?: string) {
  const { unstable_readConfig } = await import('wrangler');
  return unstable_readConfig({ config: wranglerConfig, env });
}

describe("the Worker's wrangler.jsonc", () => {
  describe.each(SITE_ENVIRONMENTS)('given the %s environment', (environment) => {
    const host = new URL(siteAddress(environment).origin).hostname;
    const read = () => readWorkerConfig(wranglerEnvFor(environment));

    it(`then its only route is the custom domain of the ${environment} site address`, async () => {
      const config = await read();
      expect(config.routes).toEqual([{ pattern: host, custom_domain: true }]);
      expect(addressProblems(config, host)).toEqual([]);
    });

    it('then it tells the Worker which site environment it serves, and the public Turnstile site key', async () => {
      expect((await read()).vars).toEqual({
        SITE_ENV: environment,
        TURNSTILE_SITE_KEY: expect.stringMatching(/^\S+$/),
        ACCESS_TEAM_DOMAIN: expect.any(String),
        ACCESS_AUD: expect.any(String),
      });
    });

    it('then it declares its own Access team domain and audience tag vars, which the admin routes verify tokens against', async () => {
      const vars = (await read()).vars as Record<string, unknown>;
      expect(Object.keys(vars)).toEqual(expect.arrayContaining(['ACCESS_TEAM_DOMAIN', 'ACCESS_AUD']));
    });

    it('then the editor queue page runs the Worker first, so only a verified editor gets it', async () => {
      expect((await read()).assets?.run_worker_first).toContain('/admin/');
    });

    it('then the refresh GitHub App secrets are not in the config: they are optional Worker secrets', async () => {
      expect(readFileSync(wranglerConfig, 'utf8')).not.toMatch(/GITHUB_REFRESH_APP_(CLIENT_ID|PRIVATE_KEY)"\s*:/);
    });

    it('then the Turnstile secret is not in the config: it is a Worker secret, and a deploy without it still succeeds', async () => {
      expect(readFileSync(wranglerConfig, 'utf8')).not.toMatch(/TURNSTILE_SECRET_KEY"\s*:/);
      expect(Object.keys((await read()).vars)).not.toContain('TURNSTILE_SECRET_KEY');
    });

    it('then submissions have a per-address rate limit binding of their own', async () => {
      const limiter = (await read()).ratelimits?.find((binding) => binding.name === 'SUBMISSION_RATE_LIMITER');
      expect(limiter?.simple).toEqual({ limit: expect.any(Number), period: 60 });
    });

    it('then submission previews have a per-address rate limit binding of their own', async () => {
      const limiter = (await read()).ratelimits?.find((binding) => binding.name === 'PREVIEW_RATE_LIMITER');
      expect(limiter?.simple).toEqual({ limit: 30, period: 60 });
    });

    it('then the GitHub App secrets are not in the config: they are optional Worker secrets', async () => {
      expect(readFileSync(wranglerConfig, 'utf8')).not.toMatch(/GITHUB_APP_(CLIENT_ID|PRIVATE_KEY)"\s*:/);
      const vars = Object.keys((await read()).vars);
      expect(vars).not.toContain('GITHUB_APP_CLIENT_ID');
      expect(vars).not.toContain('GITHUB_APP_PRIVATE_KEY');
    });

    it('then it has no workers.dev or preview URLs, so the custom domain is the one public address', async () => {
      const config = await read();
      expect(config.workers_dev).toBe(false);
      expect(config.preview_urls).toBe(false);
    });

    it('then the dynamic feed route runs the Worker first, so no static file can answer it', async () => {
      expect((await read()).assets?.run_worker_first).toContain(`/${DYNAMIC_FEED_PATH}`);
    });

    // Workers observability is open (cloudflare.md §8); off until Scott decides.
    it('then Workers observability is off', async () => {
      expect((await read()).observability).toEqual({ enabled: false });
    });

    it('then its D1 binding has a database ID', async () => {
      expect(databaseIdProblems(await read())).toEqual([]);
    });
  });

  it('given production, then the Worker, its domain, its database and its bucket are the ones already live', async () => {
    const config = await readWorkerConfig();
    expect(config.name).toBe('awesome-unreal');
    expect(config.d1_databases).toEqual([
      { binding: 'DB', database_id: '9db4b8d2-44fc-430c-8f88-a154390b9ac5', database_name: 'awesome-unreal' },
    ]);
    expect(config.r2_buckets).toEqual([{ binding: 'BUCKET', bucket_name: 'awesome-unreal-images' }]);
  });

  it('given staging, then it is its own Worker with its own database and bucket', async () => {
    const config = await readWorkerConfig('staging');
    expect(config.name).toBe('awesome-unreal-staging');
    expect(config.d1_databases).toEqual([
      { binding: 'DB', database_id: '12c9dfad-8a85-49d6-9918-bb080a388f24', database_name: 'awesome-unreal-staging' },
    ]);
    expect(config.r2_buckets).toEqual([{ binding: 'BUCKET', bucket_name: 'awesome-unreal-images-staging' }]);
  });

  it.each(SITE_ENVIRONMENTS)(
    'given the %s environment, then the MCP endpoint runs the Worker first, so no static file can answer it',
    async (environment) => {
      const config = await readWorkerConfig(wranglerEnvFor(environment));
      expect(config.assets?.run_worker_first).toContain(`/${MCP_PATH}`);
    },
  );

  it.each(SITE_ENVIRONMENTS)(
    'given the %s environment, then tool calls on the MCP endpoint have a rate limit binding of their own',
    async (environment) => {
      const config = await readWorkerConfig(wranglerEnvFor(environment));
      const limiter = config.ratelimits?.find((binding) => binding.name === 'MCP_RATE_LIMITER');
      expect(limiter?.simple).toEqual({ limit: expect.any(Number), period: 60 });
    },
  );

  it('then production and staging count MCP tool calls in separate rate limit namespaces', async () => {
    const namespaces = await Promise.all(
      SITE_ENVIRONMENTS.map(async (environment) => {
        const config = await readWorkerConfig(wranglerEnvFor(environment));
        return config.ratelimits?.find((binding) => binding.name === 'MCP_RATE_LIMITER')?.namespace_id;
      }),
    );
    expect(namespaces.every(Boolean)).toBe(true);
    expect(new Set(namespaces).size).toBe(SITE_ENVIRONMENTS.length);
  });

  it('then production and staging count submissions in separate rate limit namespaces, apart from the MCP ones', async () => {
    const namespaces = await Promise.all(
      SITE_ENVIRONMENTS.map(async (environment) => {
        const config = await readWorkerConfig(wranglerEnvFor(environment));
        return (config.ratelimits ?? []).map((binding) => binding.namespace_id);
      }),
    );
    const all = namespaces.flat();
    expect(all.every(Boolean)).toBe(true);
    expect(new Set(all).size).toBe(all.length);
  });

  it('then no two environments share a Worker, a route, a database or a bucket', async () => {
    const configs = await Promise.all(SITE_ENVIRONMENTS.map((e) => readWorkerConfig(wranglerEnvFor(e))));
    for (const pick of [
      (c: (typeof configs)[number]) => c.name,
      (c: (typeof configs)[number]) => JSON.stringify(c.routes),
      (c: (typeof configs)[number]) => c.d1_databases[0]?.database_id,
      (c: (typeof configs)[number]) => c.d1_databases[0]?.database_name,
      (c: (typeof configs)[number]) => c.r2_buckets[0]?.bucket_name,
    ]) {
      expect(new Set(configs.map(pick)).size).toBe(configs.length);
    }
  });
});

describe('wranglerEnvFor', () => {
  it('given production, then it is the top-level config; given staging, then the staging environment', () => {
    expect(wranglerEnvFor('production')).toBeUndefined();
    expect(wranglerEnvFor('staging')).toBe('staging');
  });
});

describe('environmentProblems', () => {
  const staging = { vars: { SITE_ENV: 'staging' } };
  const production = { vars: { SITE_ENV: 'production' } };

  it.each<[string, typeof staging, string | undefined, SiteEnvironment, string | undefined]>([
    ['production, built for production, from main', production, undefined, 'production', 'refs/heads/main'],
    ['production, built for production, run locally', production, undefined, 'production', undefined],
    ['staging, built for staging, from main', staging, 'staging', 'staging', 'refs/heads/main'],
    ['staging, built for staging, from a branch', staging, 'staging', 'staging', 'refs/heads/feat/x'],
  ])('given %s, then there are none', (_label, config, wranglerEnv, buildEnv, gitRef) => {
    expect(environmentProblems({ config, wranglerEnv, buildEnv, gitRef })).toEqual([]);
  });

  it.each(['refs/heads/feat/x', 'refs/heads/mainline', 'refs/tags/v1.0.0', 'refs/pull/1/merge'])(
    'given production from %s, then it is refused',
    (gitRef) => {
      const problems = environmentProblems({ config: production, wranglerEnv: undefined, buildEnv: 'production', gitRef });
      expect(problems.join('\n')).toMatch(/production.*refs\/heads\/main/);
    },
  );

  it('given a staging config but a production build, then it is refused', () => {
    const problems = environmentProblems({ config: staging, wranglerEnv: 'staging', buildEnv: 'production', gitRef: undefined });
    expect(problems.join('\n')).toMatch(/built for production.*staging/);
  });

  it('given a production config but a staging build, then it is refused', () => {
    const problems = environmentProblems({ config: production, wranglerEnv: undefined, buildEnv: 'staging', gitRef: undefined });
    expect(problems.join('\n')).toMatch(/built for staging.*production/);
  });

  it.each([
    ['no SITE_ENV var', {}],
    ['an unknown SITE_ENV var', { vars: { SITE_ENV: 'prod' } }],
  ])('given %s, then it is refused', (_label, config) => {
    const problems = environmentProblems({ config, wranglerEnv: undefined, buildEnv: 'production', gitRef: undefined });
    expect(problems.join('\n')).toMatch(/SITE_ENV/);
  });

  it('given the staging var in the top-level config, then it is refused: production is the top level', () => {
    const problems = environmentProblems({ config: staging, wranglerEnv: undefined, buildEnv: 'staging', gitRef: undefined });
    expect(problems.join('\n')).toMatch(/--env staging/);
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
  // `staged` is the environment the staged app and docs were built for: by default the
  // SITE_ENV of the check, as `npm run stage` would leave it; null stages nothing.
  function check(
    configText: string,
    args: string[] = [],
    env: Record<string, string> = {},
    staged: SiteEnvironment | null = (env.SITE_ENV as SiteEnvironment | undefined) ?? 'production',
  ) {
    const dir = mkdtempSync(path.join(tmpdir(), 'deploy-config-'));
    try {
      const file = path.join(dir, 'wrangler.jsonc');
      writeFileSync(file, configText);
      if (staged) {
        writeBuildEnvironment(path.join(dir, '.assets'), staged);
        writeBuildEnvironment(path.join(dir, '.assets', 'docs'), staged);
      }
      const childEnv: Record<string, string | undefined> = { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' };
      for (const name of ['SITE_ENV', 'GITHUB_REF', 'CLOUDFLARE_ENV']) delete childEnv[name];
      return spawnSync(process.execPath, [checkScript, '--config', file, ...args], {
        cwd: workerDir,
        encoding: 'utf8',
        env: { ...childEnv, ...env },
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  const current = readFileSync(wranglerConfig, 'utf8');
  const noId = current.replace(/^\s*"database_id":.*\r?\n/m, '');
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

  it('given a production build from main, then production passes, naming its address', () => {
    const result = check(current, [], { GITHUB_REF: 'refs/heads/main' });
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('https://awesomeunreal.scottkirvan.com');
  });

  it('given a staging build from a branch, then --env staging passes, naming the staging address', () => {
    const result = check(current, ['--env', 'staging'], { SITE_ENV: 'staging', GITHUB_REF: 'refs/heads/feat/x' });
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('https://staging.awesomeunreal.scottkirvan.com');
  });

  it('given staged builds made for production, then deploying them to staging fails, naming the build', () => {
    const result = check(current, ['--env', 'staging'], { SITE_ENV: 'staging' }, 'production');
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/staged app build was built for production.*staging/);
    expect(result.stderr).toContain('Nothing remote was touched');
  });

  it('given staged builds made for staging, then deploying them to production fails, naming the build', () => {
    const result = check(current, [], { GITHUB_REF: 'refs/heads/main' }, 'staging');
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/staged app build was built for staging.*production/);
  });

  it('given nothing staged, then it fails and says to stage the build', () => {
    const result = check(current, [], {}, null);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('npm run stage');
  });

  it('given a production deploy from a branch, then it fails before anything remote', () => {
    const result = check(current, [], { GITHUB_REF: 'refs/heads/feat/x' });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('refs/heads/main');
    expect(result.stderr).toContain('Nothing remote was touched');
  });

  it.each([
    ['a production build checked against staging', ['--env', 'staging'], {}],
    ['a staging build checked against production', [], { SITE_ENV: 'staging' }],
  ])('given %s, then it fails', (_label, args, env) => {
    const result = check(current, args, env);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/built for/);
  });

  it('given an unknown SITE_ENV, then it fails, naming the accepted environments', () => {
    const result = check(current, [], { SITE_ENV: 'prod' }, 'production');
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/SITE_ENV.*production.*staging/);
  });
});
