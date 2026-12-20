import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestHarness, type TestHarness } from 'wrangler';
import { stageAssets } from '../scripts/stage-assets.mjs';

const workerDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const buildDir = path.resolve(workerDir, '../app/dist');

interface Catalog {
  categories: Array<{ slug: string }>;
  resources: Array<{ id: string; categorySlug: string; readmeHtmlPath: string | null }>;
}

function readBuild(relativePath: string): Buffer {
  return readFileSync(path.join(buildDir, relativePath));
}

async function bytesOf(response: { arrayBuffer(): Promise<ArrayBuffer> }): Promise<Buffer> {
  return Buffer.from(await response.arrayBuffer());
}

describe('given the built app, when the Worker serves it', () => {
  let server: TestHarness;
  let base: string;
  let catalog: Catalog;

  beforeAll(async () => {
    const staged = stageAssets({ buildDir, outDir: path.join(workerDir, '.assets') });
    base = staged.basePath ? `/${staged.basePath}` : '';
    catalog = JSON.parse(readBuild('catalog.json').toString('utf8')) as Catalog;
    if (catalog.resources.length === 0) {
      throw new Error('app/public/catalog.json has no resources; detail pages cannot be checked');
    }
    server = createTestHarness({ root: workerDir, workers: [{ configPath: './wrangler.jsonc' }] });
    await server.listen();
  });

  afterAll(async () => {
    await server?.close();
  });

  function staticFiles(): Array<[string, string]> {
    const resource = catalog.resources[0];
    const withReadme = catalog.resources.find((r) => r.readmeHtmlPath);
    if (!withReadme?.readmeHtmlPath) throw new Error('no resource in the catalog has a README preview');
    return [
      ['home page', 'index.html'],
      ['resource detail page', `resources/${resource.id}/index.html`],
      ['catalog.json', 'catalog.json'],
      ['llms.txt', 'llms.txt'],
      ['category RSS feed', `feeds/${resource.categorySlug}.xml`],
      ['README preview', withReadme.readmeHtmlPath],
      ['manifest.webmanifest', 'manifest.webmanifest'],
      ['sw.js', 'sw.js'],
      ['icon-192.png', 'icon-192.png'],
      ['icon-512.png', 'icon-512.png'],
      ['icon.svg', 'icon.svg'],
    ];
  }

  function urlFor(file: string): string {
    return `${base}/${file.replace(/(^|\/)index\.html$/, '$1')}`;
  }

  it('then every Stage 1 static file is served with status 200 and the same bytes as the build', async () => {
    for (const [label, file] of staticFiles()) {
      const response = await server.fetch(urlFor(file), { redirect: 'manual' });
      expect(response.status, `${label} (${urlFor(file)})`).toBe(200);
      expect((await bytesOf(response)).equals(readBuild(file)), `${label} bytes`).toBe(true);
    }
  });

  it('then the home page asked for as index.html is also served with status 200 and the same bytes', async () => {
    const response = await server.fetch(`${base}/index.html`, { redirect: 'manual' });

    expect(response.status).toBe(200);
    expect((await bytesOf(response)).equals(readBuild('index.html'))).toBe(true);
  });

  it('then a path that does not exist answers 404, not the home page', async () => {
    const response = await server.fetch(`${base}/no-such-page-anywhere/`);
    const body = await bytesOf(response);

    expect(response.status).toBe(404);
    expect(body.equals(readBuild('index.html'))).toBe(false);
  });

  it('then GET /api/health is answered by the Worker code', async () => {
    const response = await server.fetch('/api/health');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
  });
});

describe('given a static file at a Worker route path, when the Worker serves the assets', () => {
  let server: TestHarness;
  let root: string;

  beforeAll(async () => {
    root = mkdtempSync(path.join(tmpdir(), 'worker-shadow-'));
    copyFileSync(path.join(workerDir, 'wrangler.jsonc'), path.join(root, 'wrangler.jsonc'));
    mkdirSync(path.join(root, 'src'));
    copyFileSync(path.join(workerDir, 'src/index.ts'), path.join(root, 'src/index.ts'));
    mkdirSync(path.join(root, '.assets/api'), { recursive: true });
    writeFileSync(path.join(root, '.assets/api/health'), 'static decoy');
    server = createTestHarness({ root, workers: [{ configPath: './wrangler.jsonc' }] });
    await server.listen();
  });

  afterAll(async () => {
    await server?.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('then the Worker route still wins over the static file', async () => {
    const response = await server.fetch('/api/health');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
  });
});
