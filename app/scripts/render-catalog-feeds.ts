import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { siteAddress } from '../../site-address.mjs';
import { renderCatalogFeeds } from '../src/lib/catalogFeeds.js';
import type { CatalogOutput } from '../src/lib/types.js';

// Runs at build time, not enrichment time, so llms.txt and the feeds always carry the
// address of the build they ship in, even when the catalog comes from an earlier run's cache.
const publicDir = path.resolve(process.cwd(), process.argv[2] ?? 'public');
const catalogPath = path.join(publicDir, 'catalog.json');

if (!existsSync(catalogPath)) {
  console.log(`No ${catalogPath}; skipping llms.txt and feeds (run "npm run enrich" first).`);
} else {
  const { appUrl } = siteAddress();
  const catalog = JSON.parse(await readFile(catalogPath, 'utf8')) as CatalogOutput;
  const files = renderCatalogFeeds(catalog, appUrl);
  for (const file of files) {
    const target = path.join(publicDir, file.path);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, file.content, 'utf8');
  }
  console.log(`Wrote llms.txt and ${files.length - 1} feeds for ${appUrl}`);
}
