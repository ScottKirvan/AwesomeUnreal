import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { readBuildEnvironment } from '../../build-environment.mjs';
import { SITE_ENVIRONMENTS, siteAddress, siteEnvironment } from '../../site-address.mjs';

const D1_DATABASE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * @typedef {{
 *   routes?: unknown[],
 *   workers_dev?: boolean,
 *   preview_urls?: boolean,
 *   d1_databases?: { binding: string, database_id?: string }[],
 *   vars?: Record<string, unknown>,
 * }} DeployConfig
 */

const PRODUCTION_REF = 'refs/heads/main';

/**
 * The wrangler environment that deploys a site environment: production is the top-level
 * config, and every other environment is the wrangler environment of the same name.
 * @param {import('../../site-address.d.mts').SiteEnvironment} environment
 * @returns {string | undefined}
 */
export function wranglerEnvFor(environment) {
  return environment === 'production' ? undefined : environment;
}

/**
 * Ways the selected wrangler environment, the build and the git ref disagree about where
 * this deploy goes, or would put a branch on production.
 * @param {{
 *   config: DeployConfig,
 *   wranglerEnv: string | undefined,
 *   buildEnv: import('../../site-address.d.mts').SiteEnvironment,
 *   gitRef: string | undefined,
 * }} options
 * @returns {string[]}
 */
export function environmentProblems({ config, wranglerEnv, buildEnv, gitRef }) {
  const served = config.vars?.SITE_ENV;
  const selected = wranglerEnv ? `--env ${wranglerEnv}` : 'the top-level config';
  if (typeof served !== 'string' || !SITE_ENVIRONMENTS.includes(/** @type {never} */ (served))) {
    return [
      `${selected} must set vars.SITE_ENV to one of ${SITE_ENVIRONMENTS.join(', ')}, not ${JSON.stringify(served)}`,
    ];
  }
  const environment = /** @type {import('../../site-address.d.mts').SiteEnvironment} */ (served);
  const problems = [];
  const expected = wranglerEnvFor(environment);
  if (expected !== wranglerEnv) {
    problems.push(
      `vars.SITE_ENV is "${environment}" in ${selected}, but ${environment} deploys with ` +
        `${expected ? `--env ${expected}` : 'the top-level config'}`,
    );
  }
  if (buildEnv !== environment) {
    problems.push(
      `The build was built for ${buildEnv} (SITE_ENV), but ${selected} deploys ${environment}; ` +
        `rebuild with SITE_ENV=${environment}`,
    );
  }
  if (environment === 'production' && gitRef !== undefined && gitRef !== PRODUCTION_REF) {
    problems.push(`production deploys only from ${PRODUCTION_REF}, not ${gitRef}`);
  }
  return problems;
}

/**
 * Ways the staged assets (`npm run stage`) were built for another environment than the
 * one this deploy serves.
 * @param {{ assetsDir: string, environment: import('../../site-address.d.mts').SiteEnvironment }} options
 * @returns {string[]}
 */
export function stagedEnvironmentProblems({ assetsDir, environment }) {
  const { appBase, docsBase } = siteAddress(environment);
  const problems = [];
  for (const [label, dir] of /** @type {const} */ ([
    ['The staged app build', path.join(assetsDir, appBase)],
    ['The staged docs build', path.join(assetsDir, docsBase)],
  ])) {
    try {
      const built = readBuildEnvironment(dir, label);
      if (built !== environment) {
        problems.push(
          `${label} was built for ${built}, but this deploys ${environment}; ` +
            `rebuild with SITE_ENV=${environment} and run npm run stage`,
        );
      }
    } catch (error) {
      problems.push(`${error instanceof Error ? error.message : error}, then run npm run stage`);
    }
  }
  return problems;
}

/**
 * Ways the config would serve the Worker anywhere but the one custom domain.
 * @param {DeployConfig} config
 * @param {string} hostname
 * @returns {string[]}
 */
export function addressProblems(config, hostname) {
  const problems = [];
  const expected = [{ pattern: hostname, custom_domain: true }];
  if (JSON.stringify(config.routes ?? []) !== JSON.stringify(expected)) {
    problems.push(
      `routes must be exactly ${JSON.stringify(expected)} (the host in site-address.mjs), ` +
        `not ${JSON.stringify(config.routes ?? [])}`,
    );
  }
  for (const key of /** @type {const} */ (['workers_dev', 'preview_urls'])) {
    if (config[key] !== false) problems.push(`${key} must be false, so the custom domain is the only public address`);
  }
  return problems;
}

/**
 * wrangler deploy creates a new database for a D1 binding with no database_id, so a
 * deploy without the real ID must stop first.
 * @param {DeployConfig} config
 * @returns {string[]}
 */
export function databaseIdProblems(config) {
  const id = config.d1_databases?.find((d) => d.binding === 'DB')?.database_id;
  if (id && D1_DATABASE_ID.test(id)) return [];
  return [
    `The D1 binding DB has no database_id${id ? ` (found "${id}")` : ''}: add the real database's ID ` +
      '(from `wrangler d1 create` or the dashboard) to its d1_databases entry in worker/wrangler.jsonc',
  ];
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { config: { type: 'string' }, env: { type: 'string' } }, strict: true });
  const { unstable_readConfig } = await import('wrangler');
  /** @type {string[]} */
  let problems;
  /** @type {string | undefined} */
  let origin;
  try {
    const config = unstable_readConfig({ ...(values.config ? { config: values.config } : {}), env: values.env });
    const buildEnv = siteEnvironment();
    problems = environmentProblems({ config, wranglerEnv: values.env, buildEnv, gitRef: process.env.GITHUB_REF });
    if (problems.length === 0) {
      origin = siteAddress(buildEnv).origin;
      const assetsDir = path.resolve(path.dirname(config.configPath ?? '.'), config.assets?.directory ?? '.assets');
      problems = [
        ...addressProblems(config, new URL(origin).hostname),
        ...databaseIdProblems(config),
        ...stagedEnvironmentProblems({ assetsDir, environment: buildEnv }),
      ];
    }
  } catch (error) {
    problems = [error instanceof Error ? error.message : String(error)];
  }
  if (problems.length > 0) {
    for (const problem of problems) console.error(`::error title=Cloudflare deploy config::${problem}`);
    console.error('The Worker config is not ready to deploy. Nothing remote was touched.');
    process.exitCode = 1;
  } else {
    console.log(`The Worker config deploys to ${origin} only, with its D1 database ID set and a build staged for it.`);
  }
}
