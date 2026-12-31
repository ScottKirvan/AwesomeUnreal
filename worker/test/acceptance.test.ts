import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestHarness, type TestHarness } from 'wrangler';
import { SITE_ENVIRONMENTS, siteAddress, siteEnvironment } from '../../site-address.mjs';
import { readBuildEnvironment } from '../../build-environment.mjs';
import { wranglerEnvFor } from '../scripts/check-deploy-config.mjs';
import { stageAssets } from '../scripts/stage-assets.mjs';
import { copyWorkerProject } from './workerProject.js';

const workerDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appBuildDir = path.resolve(workerDir, '../app/dist');
const docsBuildDir = path.resolve(workerDir, '../docs/.vitepress/dist');
const assetsDir = path.join(workerDir, '.assets');
// The environment the app and docs were built for (SITE_ENV, production by default), served
// by the same wrangler environment a deploy uses.
const environment = siteEnvironment();
const address = siteAddress(environment);

interface Catalog {
  categories: Array<{ slug: string }>;
  resources: Array<{ id: string; categorySlug: string; readmeHtmlPath: string | null }>;
}

function readApp(relativePath: string): Buffer {
  return readFileSync(path.join(appBuildDir, relativePath));
}

function readDocs(relativePath: string): Buffer {
  return readFileSync(path.join(docsBuildDir, relativePath));
}

async function bytesOf(response: { arrayBuffer(): Promise<ArrayBuffer> }): Promise<Buffer> {
  return Buffer.from(await response.arrayBuffer());
}

function cleanPath(file: string): string {
  return file.replace(/(^|\/)index\.html$/, '$1');
}

function textFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const file = path.join(dir, name);
    if (statSync(file).isDirectory()) textFiles(file, out);
    else if (/\.(html|js|mjs|css|json|xml|txt|webmanifest|svg)$/.test(name)) out.push(file);
  }
  return out;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// The GitHub Pages addresses the site left at the Stage 2 cutover. A base path counts
// only where it starts a path of its own: "ScottKirvan/AwesomeUnreal" is the repository.
function retiredAddressPatterns(): RegExp[] {
  return [
    new RegExp(escapeRegExp('scottkirvan.github.io'), 'g'),
    ...['/AwesomeUnreal/app', '/AwesomeUnreal'].map(
      (base) => new RegExp(`(?<!ScottKirvan)${escapeRegExp(base)}(?=[/"'\`?#\\s)]|$)`, 'g'),
    ),
  ];
}

describe(`given the build of the app and docs for ${environment}, when the ${environment} Worker serves it`, () => {
  let server: TestHarness;
  let catalog: Catalog;

  beforeAll(async () => {
    stageAssets({ appBuildDir, docsBuildDir, outDir: assetsDir, environment });
    catalog = JSON.parse(readApp('catalog.json').toString('utf8')) as Catalog;
    if (catalog.resources.length === 0) {
      throw new Error('app/public/catalog.json has no resources; detail pages cannot be checked');
    }
    server = createTestHarness({
      root: workerDir,
      workers: [{ configPath: './wrangler.jsonc', env: wranglerEnvFor(environment) }],
    });
    await server.listen();
  });

  afterAll(async () => {
    await server?.close();
  });

  function appFiles(): Array<[string, string]> {
    const resource = catalog.resources[0];
    const withReadme = catalog.resources.find((r) => r.readmeHtmlPath);
    if (!withReadme?.readmeHtmlPath) throw new Error('no resource in the catalog has a README preview');
    return [
      ['home page', 'index.html'],
      ['Catalog Explorer', 'explore/index.html'],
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

  const docsFiles: Array<[string, string]> = [
    ['docs home page', 'index.html'],
    ['privacy page', 'privacy.html'],
    ['code review page', 'code-review.html'],
  ];

  it(`then every Stage 1 app file is served under ${address.appBase} with status 200 and the same bytes as the build`, async () => {
    for (const [label, file] of appFiles()) {
      const url = address.appBase + cleanPath(file);
      const response = await server.fetch(url, { redirect: 'manual' });
      expect(response.status, `${label} (${url})`).toBe(200);
      expect((await bytesOf(response)).equals(readApp(file)), `${label} bytes`).toBe(true);
    }
  });

  it(`then the docs are served under ${address.docsBase} with status 200 and the same bytes as the docs build`, async () => {
    for (const [label, file] of docsFiles) {
      const url = address.docsBase + file;
      const response = await server.fetch(url, { redirect: 'manual' });
      expect(response.status, `${label} (${url})`).toBe(200);
      expect((await bytesOf(response)).equals(readDocs(file)), `${label} bytes`).toBe(true);
    }
  });

  it('then the home page asked for as index.html is also served with status 200 and the same bytes', async () => {
    const response = await server.fetch(`${address.appBase}index.html`, { redirect: 'manual' });

    expect(response.status).toBe(200);
    expect((await bytesOf(response)).equals(readApp('index.html'))).toBe(true);
  });

  for (const oldPath of ['preview/home/', 'preview/home', 'preview/home/index.html']) {
    for (const search of ['', '?q=foo%20bar&sort=popular']) {
      it(`then the Catalog Explorer's old address ${oldPath}${search} redirects permanently to explore/ with the same query`, async () => {
        const response = await server.fetch(`${address.appBase}${oldPath}${search}`, { redirect: 'manual' });

        expect(response.status).toBe(301);
        expect(response.headers.get('location')).toBe(`${address.appBase}explore/${search}`);
      });
    }
  }

  it("then a missing app page answers 404 with the app's 404 page", async () => {
    const response = await server.fetch(`${address.appBase}no-such-page-anywhere/`);

    expect(response.status).toBe(404);
    expect((await bytesOf(response)).equals(readApp('404.html'))).toBe(true);
  });

  it("then a missing docs page answers 404 with the docs' 404 page", async () => {
    const response = await server.fetch(`${address.docsBase}no-such-page-anywhere`);

    expect(response.status).toBe(404);
    expect((await bytesOf(response)).equals(readDocs('404.html'))).toBe(true);
  });

  it('then GET /api/health is answered by the Worker code', async () => {
    const response = await server.fetch('/api/health');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
  });

  it("then the manifest and the service worker registration use the app's base", () => {
    const manifest = JSON.parse(readApp('manifest.webmanifest').toString('utf8')) as {
      start_url: string;
      scope: string;
      icons: Array<{ src: string }>;
    };
    expect(manifest.start_url).toBe(address.appBase);
    expect(manifest.scope).toBe(address.appBase);
    for (const icon of manifest.icons) {
      expect(icon.src.startsWith(address.appBase), icon.src).toBe(true);
      expect(icon.src.slice(address.appBase.length)).not.toContain('/');
    }
    expect(readApp('registerSW.js').toString('utf8')).toContain(
      `register(\`${address.appBase}sw.js\`,{scope:\`${address.appBase}\``,
    );
  });

  it("then every absolute URL in llms.txt and the feeds is on the app's address", () => {
    const appUrlNoSlash = address.appUrl.replace(/\/$/, '');
    const files = ['llms.txt', ...readdirSync(path.join(appBuildDir, 'feeds')).map((f) => `feeds/${f}`)];
    for (const file of files) {
      const own = (readApp(file).toString('utf8').match(/https?:\/\/[^\s<>"]+/g) ?? []).filter(
        (url) => !/^https:\/\/github\.com\//.test(url) && !url.startsWith('http://www.w3.org/'),
      );
      expect(own.length, `${file} has absolute URLs of its own`).toBeGreaterThan(0);
      for (const url of own) {
        expect(url === appUrlNoSlash || url.startsWith(address.appUrl), `${file}: ${url}`).toBe(true);
      }
    }
  });

  it('then no file served refers to the retired GitHub Pages addresses', () => {
    const patterns = retiredAddressPatterns();
    const leftovers: string[] = [];
    for (const file of textFiles(assetsDir)) {
      const text = readFileSync(file, 'utf8');
      for (const pattern of patterns) {
        for (const match of text.matchAll(pattern)) {
          const at = match.index ?? 0;
          leftovers.push(`${path.relative(assetsDir, file)}: …${text.slice(Math.max(0, at - 40), at + 40)}…`);
        }
      }
    }
    expect(leftovers).toEqual([]);
  });

  it(`then no file served names another environment's address, only ${address.origin}`, () => {
    const others = SITE_ENVIRONMENTS.filter((e) => e !== environment).map((e) => new URL(siteAddress(e).origin).hostname);
    expect(others.length).toBeGreaterThan(0);
    // A host counts only as a whole name: the production host is the tail of the staging one.
    const patterns = others.map((host) => new RegExp(`(?<![\\w.-])${escapeRegExp(host)}(?![\\w-])`, 'g'));
    const found: string[] = [];
    for (const file of textFiles(assetsDir)) {
      const text = readFileSync(file, 'utf8');
      for (const pattern of patterns) {
        for (const match of text.matchAll(pattern)) {
          const at = match.index ?? 0;
          found.push(`${path.relative(assetsDir, file)}: …${text.slice(Math.max(0, at - 40), at + 60)}…`);
        }
      }
    }
    expect(found).toEqual([]);
    expect(readApp('llms.txt').toString('utf8')).toContain(address.appUrl);
  });

  it(`then the app and docs builds record that they were built for ${environment}, and the staged copy says so`, () => {
    for (const dir of [appBuildDir, docsBuildDir, assetsDir, path.join(assetsDir, address.docsBase)]) {
      expect(readBuildEnvironment(dir, dir), dir).toBe(environment);
    }
  });
});

describe('given a static file at a Worker route path, when the Worker serves the assets', () => {
  let server: TestHarness;
  let root: string;

  beforeAll(async () => {
    const copy = copyWorkerProject('worker-shadow-');
    root = copy.root;
    mkdirSync(path.join(copy.workerRoot, '.assets/api'), { recursive: true });
    writeFileSync(path.join(copy.workerRoot, '.assets/api/health'), 'static decoy');
    server = createTestHarness({ root: copy.workerRoot, workers: [{ configPath: './wrangler.jsonc' }] });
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
