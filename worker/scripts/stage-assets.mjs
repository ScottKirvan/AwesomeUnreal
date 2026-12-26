import { cpSync, existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { siteAddress } from '../../site-address.mjs';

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
 * Copies the app and docs builds into one assets directory, each at its base path.
 * @param {{
 *   appBuildDir: string,
 *   docsBuildDir: string,
 *   outDir: string,
 *   address: import('../../site-address.d.mts').SiteAddress,
 * }} options
 * @returns {{ appBase: string, docsBase: string }}
 */
export function stageAssets({ appBuildDir, docsBuildDir, outDir, address }) {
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
  const address = siteAddress();
  const { appBase, docsBase } = stageAssets({
    appBuildDir: path.resolve(workerDir, '../app/dist'),
    docsBuildDir: path.resolve(workerDir, '../docs/.vitepress/dist'),
    outDir: path.join(workerDir, '.assets'),
    address,
  });
  console.log(`Staged the build in worker/.assets: app at ${appBase}, docs at ${docsBase}`);
}
