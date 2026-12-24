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
      `The app was built for "${scope}" but SITE_HOST=${address.host} puts it at "${address.appBase}"; ` +
        'rebuild the app and docs with the same SITE_HOST',
    );
  }

  const { appBase, docsBase } = address;
  // The shorter base goes first: on GitHub Pages the app sits inside the docs, on
  // Cloudflare the docs inside the app.
  const mounts = [
    { label: 'app', buildDir: appBuildDir, base: appBase },
    { label: 'docs', buildDir: docsBuildDir, base: docsBase },
  ].sort((a, b) => a.base.length - b.base.length);

  rmSync(outDir, { recursive: true, force: true });
  for (const [i, mount] of mounts.entries()) {
    const target = path.join(outDir, mount.base);
    if (i > 0 && existsSync(target)) {
      throw new Error(
        `The ${mounts[0].label} build already has ${mount.base}, where the ${mount.label} build belongs`,
      );
    }
    cpSync(mount.buildDir, target, { recursive: true });
  }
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
  console.log(`Staged the ${address.host} build in worker/.assets: app at ${appBase}, docs at ${docsBase}`);
}
