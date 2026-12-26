import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { siteAddress } from '../../site-address.mjs';

const D1_DATABASE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * @typedef {{
 *   routes?: unknown[],
 *   workers_dev?: boolean,
 *   preview_urls?: boolean,
 *   d1_databases?: { binding: string, database_id?: string }[],
 * }} DeployConfig
 */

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
      `routes must be exactly ${JSON.stringify(expected)} (the Cloudflare host in site-address.mjs), ` +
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
  const { values } = parseArgs({ options: { config: { type: 'string' } }, strict: true });
  const { unstable_readConfig } = await import('wrangler');
  const config = unstable_readConfig(values.config ? { config: values.config } : {});
  const hostname = new URL(siteAddress({ SITE_HOST: 'cloudflare' }).origin).hostname;
  const problems = [...addressProblems(config, hostname), ...databaseIdProblems(config)];
  if (problems.length > 0) {
    for (const problem of problems) console.error(`::error title=Cloudflare deploy config::${problem}`);
    console.error('The Worker config is not ready to deploy. Nothing remote was touched.');
    process.exitCode = 1;
  } else {
    console.log(`The Worker config deploys to https://${hostname} only, with its D1 database ID set.`);
  }
}
