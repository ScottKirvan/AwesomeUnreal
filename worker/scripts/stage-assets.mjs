import { cpSync, existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readBuildEnvironment } from '../../build-environment.mjs';
import { siteAddress, siteEnvironment } from '../../site-address.mjs';

/**
 * @param {{ scope?: unknown }} manifest
 * @returns {string}
 */
export function scopeFromManifest(manifest) {
  if (typeof manifest.scope !== 'string' || !manifest.scope.startsWith('/')) {
    throw new Error('manifest.webmanifest has no absolute "scope"');
  }
  return manifest.scope;
}

/**
 * Refuses a build made for another environment than the one being staged.
 * @param {string} dir
 * @param {string} label
 * @param {import('../../site-address.d.mts').SiteEnvironment} environment
 */
function checkBuiltFor(dir, label, environment) {
  const built = readBuildEnvironment(dir, label);
  if (built !== environment) {
    throw new Error(
      `${label} was built for ${built}, but SITE_ENV is ${environment}; ` +
        `rebuild the app and docs with SITE_ENV=${environment}`,
    );
  }
}

/**
 * Copies the app and docs builds into one assets directory, each at its base path, after
 * checking both were built for `environment`.
 * @param {{
 *   appBuildDir: string,
 *   docsBuildDir: string,
 *   outDir: string,
 *   environment: import('../../site-address.d.mts').SiteEnvironment,
 * }} options
 * @returns {{ appBase: string, docsBase: string }}
 */
export function stageAssets({ appBuildDir, docsBuildDir, outDir, environment }) {
  const address = siteAddress(environment);
  if (!existsSync(appBuildDir)) {
    throw new Error(`${appBuildDir} does not exist; run "cd app && npm run build" first`);
  }
  if (!existsSync(docsBuildDir)) {
    throw new Error(`${docsBuildDir} does not exist; run "cd docs && npm run docs:build" first`);
  }
  const manifestPath = path.join(appBuildDir, 'manifest.webmanifest');
  if (!existsSync(manifestPath)) {
    throw new Error(`${manifestPath} is missing; the build has no manifest.webmanifest`);
  }
  const scope = scopeFromManifest(JSON.parse(readFileSync(manifestPath, 'utf8')));
  if (scope !== address.appBase) {
    throw new Error(
      `The app was built for "${scope}" but site-address.mjs puts it at "${address.appBase}"; ` +
        'rebuild the app and docs',
    );
  }

  checkBuiltFor(appBuildDir, 'The app build', environment);
  checkBuiltFor(docsBuildDir, 'The docs build', environment);

  const { appBase, docsBase } = address;
  rmSync(outDir, { recursive: true, force: true });
  cpSync(appBuildDir, path.join(outDir, appBase), { recursive: true });
  const docsTarget = path.join(outDir, docsBase);
  if (existsSync(docsTarget)) {
    throw new Error(`The app build already has ${docsBase}, where the docs build belongs`);
  }
  cpSync(docsBuildDir, docsTarget, { recursive: true });
  return { appBase, docsBase };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const workerDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  try {
    const environment = siteEnvironment();
    const { appBase, docsBase } = stageAssets({
      appBuildDir: path.resolve(workerDir, '../app/dist'),
      docsBuildDir: path.resolve(workerDir, '../docs/.vitepress/dist'),
      outDir: path.join(workerDir, '.assets'),
      environment,
    });
    console.log(`Staged the ${environment} build in worker/.assets: app at ${appBase}, docs at ${docsBase}`);
  } catch (error) {
    console.error(`Nothing was staged. ${error instanceof Error ? error.message : error}`);
    process.exitCode = 1;
  }
}
