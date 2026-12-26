import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { SITE_ENVIRONMENTS, siteAddress } from './site-address.mjs';

/**
 * Each build (the app's and the docs') writes this file into its output, naming the
 * site-address.mjs environment it was built for, so staging and the deploy check can
 * refuse a build made for another one. It holds only that name.
 */
export const BUILD_ENVIRONMENT_FILE = 'site-environment.json';

/**
 * @param {string} dir the build output folder
 * @param {import('./site-address.d.mts').SiteEnvironment} environment
 */
export function writeBuildEnvironment(dir, environment) {
  siteAddress(environment);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, BUILD_ENVIRONMENT_FILE), `${JSON.stringify({ environment })}\n`);
}

/**
 * @param {string} dir the build output folder
 * @param {string} label what the folder is, for the error ("The app build")
 * @returns {import('./site-address.d.mts').SiteEnvironment}
 */
export function readBuildEnvironment(dir, label) {
  const file = path.join(dir, BUILD_ENVIRONMENT_FILE);
  if (!existsSync(file)) {
    throw new Error(`${label} has no ${BUILD_ENVIRONMENT_FILE} (${file}), so its environment is unknown; rebuild it`);
  }
  /** @type {unknown} */
  let environment;
  try {
    environment = /** @type {{ environment?: unknown }} */ (JSON.parse(readFileSync(file, 'utf8'))).environment;
  } catch {
    environment = undefined;
  }
  if (typeof environment !== 'string' || !SITE_ENVIRONMENTS.includes(/** @type {never} */ (environment))) {
    throw new Error(
      `${label} has an unreadable ${BUILD_ENVIRONMENT_FILE} (${file}); it must name one of ` +
        `${SITE_ENVIRONMENTS.join(', ')}. Rebuild it`,
    );
  }
  return /** @type {import('./site-address.d.mts').SiteEnvironment} */ (environment);
}
