import { cpSync, existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The PWA manifest's scope is the app's base path, so the build itself says where it
 * expects to be mounted and no second copy of the base has to be kept here.
 * @param {{ scope?: unknown }} manifest
 * @returns {string}
 */
export function basePathFromManifest(manifest) {
  if (typeof manifest.scope !== 'string' || !manifest.scope.startsWith('/')) {
    throw new Error('manifest.webmanifest has no absolute "scope" to take the base path from');
  }
  return manifest.scope.replace(/^\/+|\/+$/g, '');
}

/**
 * @param {{ buildDir: string, outDir: string }} options
 * @returns {{ basePath: string }}
 */
export function stageAssets({ buildDir, outDir }) {
  if (!existsSync(buildDir)) {
    throw new Error(`${buildDir} does not exist; run "cd app && npm run build" first`);
  }
  const manifestPath = path.join(buildDir, 'manifest.webmanifest');
  if (!existsSync(manifestPath)) {
    throw new Error(`${manifestPath} is missing; the build has no manifest.webmanifest`);
  }
  const basePath = basePathFromManifest(JSON.parse(readFileSync(manifestPath, 'utf8')));
  rmSync(outDir, { recursive: true, force: true });
  cpSync(buildDir, path.join(outDir, basePath), { recursive: true });
  return { basePath };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const workerDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const { basePath } = stageAssets({
    buildDir: path.resolve(workerDir, '../app/dist'),
    outDir: path.join(workerDir, '.assets'),
  });
  console.log(`Staged app/dist at /${basePath}${basePath ? '/' : ''} in worker/.assets`);
}
