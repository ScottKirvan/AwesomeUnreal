import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { auditBuild, findPrecacheProblems, parsePrecacheUrls } from '../src/lib/precache.js';

const scope = '/AwesomeUnreal/app/';

const distFiles = new Set([
  'index.html',
  '404.html',
  'settings/index.html',
  'resources/foo-1/index.html',
  'resources/bar-2/index.html',
  'readmes/foo-1.html',
  'readmes/bar-2.html',
  'catalog.json',
  'feeds/ai.xml',
  'icon.svg',
  'icon-192.png',
  '_astro/app.abc123.js',
]);

describe('parsePrecacheUrls', () => {
  it('extracts every url from a minified generateSW precache list, in order', () => {
    const sw =
      'importScripts("./workbox-2ae83c91.js");self.skipWaiting(),e(),r([' +
      '{url:`_astro/app.abc123.js`,revision:null},' +
      "{url:'catalog.json',revision:'55fb'}," +
      '{url:"index.html",revision:"9a1c"}' +
      '],{directoryIndex:`index.html`,cleanURLs:!0}),t(new i(n(`index.html`)));';
    expect(parsePrecacheUrls(sw)).toEqual(['_astro/app.abc123.js', 'catalog.json', 'index.html']);
  });
});

describe('findPrecacheProblems', () => {
  it('reports nothing when every url is unique and names a file the host serves', () => {
    const urls = [
      'index.html',
      '404.html',
      'settings/index.html',
      'resources/foo-1/index.html',
      'readmes/foo-1.html',
      'readmes/bar-2.html',
      'catalog.json',
      'feeds/ai.xml',
      '_astro/app.abc123.js',
      '/AwesomeUnreal/app/icon-192.png',
    ];
    expect(findPrecacheProblems(urls, { scope, files: distFiles })).toEqual([]);
  });

  it('accepts a directory url with a trailing slash when its index.html exists', () => {
    expect(
      findPrecacheProblems(['/AwesomeUnreal/app/', 'resources/foo-1/'], { scope, files: distFiles }),
    ).toEqual([]);
  });

  it('flags README files collapsed to their folder name, as in the broken build', () => {
    const problems = findPrecacheProblems(['readmes', 'readmes'], { scope, files: distFiles });
    expect(problems).toContain('duplicate: readmes (2 entries)');
    expect(problems).toContain('not a file: readmes');
  });

  it('flags page paths with neither .html nor a trailing slash', () => {
    const problems = findPrecacheProblems(['/AwesomeUnreal/app', 'resources/foo-1', 'settings'], {
      scope,
      files: distFiles,
    });
    expect(problems).toEqual([
      'outside scope: /AwesomeUnreal/app',
      'not a file: resources/foo-1',
      'not a file: settings',
    ]);
  });

  it('flags two spellings of one url as duplicates', () => {
    const problems = findPrecacheProblems(['icon.svg', '/AwesomeUnreal/app/icon.svg'], {
      scope,
      files: distFiles,
    });
    expect(problems).toEqual(['duplicate: icon.svg, /AwesomeUnreal/app/icon.svg (2 entries)']);
  });

  it('flags urls whose file is missing from the build', () => {
    expect(findPrecacheProblems(['missing.json', 'gone/'], { scope, files: distFiles })).toEqual([
      'not a file: missing.json',
      'not a file: gone/',
    ]);
  });

  it('flags an empty precache list', () => {
    expect(findPrecacheProblems([], { scope, files: distFiles })).toEqual(['precache list is empty']);
  });

  it('flags urls under a prefix kept out of the precache, however they are spelled', () => {
    const problems = findPrecacheProblems(
      ['index.html', 'resources/foo-1/index.html', '/AwesomeUnreal/app/readmes/foo-1.html'],
      { scope, files: distFiles, excludedPrefixes: ['resources/', 'readmes/'] },
    );
    expect(problems).toEqual([
      'not app shell: resources/foo-1/index.html',
      'not app shell: /AwesomeUnreal/app/readmes/foo-1.html',
    ]);
  });
});

describe('auditBuild', () => {
  const manifest = JSON.stringify({ start_url: scope, scope });
  const dists: string[] = [];

  function makeDist(files: Record<string, string>): string {
    const dir = mkdtempSync(path.join(tmpdir(), 'precache-dist-'));
    dists.push(dir);
    for (const [file, content] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      writeFileSync(path.join(dir, file), content);
    }
    return dir;
  }

  afterEach(() => {
    for (const dir of dists.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('reports the duplicate and unresolvable entries of the broken generateSW output', () => {
    const brokenSw =
      'r([{url:`readmes`,revision:`aaa`},{url:`readmes`,revision:`bbb`},' +
      '{url:`resources/foo-1`,revision:`ccc`},{url:`/AwesomeUnreal/app`,revision:`ddd`}],' +
      '{directoryIndex:`index.html`}),t(new i(n(`/AwesomeUnreal/app/`)));';
    const dist = makeDist({
      'sw.js': brokenSw,
      'manifest.webmanifest': manifest,
      'index.html': '<!doctype html>',
      'resources/foo-1/index.html': '<!doctype html>',
      'readmes/foo-1.html': '<p>a</p>',
      'readmes/bar-2.html': '<p>b</p>',
    });

    expect(auditBuild(dist).problems).toEqual([
      'not a file: readmes',
      'not a file: readmes',
      'not a file: resources/foo-1',
      'not app shell: resources/foo-1',
      'outside scope: /AwesomeUnreal/app',
      'duplicate: readmes (2 entries)',
    ]);
  });

  it('flags resource detail pages and README previews in the precache list', () => {
    const sw =
      'r([{url:`index.html`,revision:`a`},{url:`resources/foo-1/index.html`,revision:`b`},' +
      '{url:`readmes/foo-1.html`,revision:`c`}]);';
    const dist = makeDist({
      'sw.js': sw,
      'manifest.webmanifest': manifest,
      'index.html': '<!doctype html>',
      'resources/foo-1/index.html': '<!doctype html>',
      'readmes/foo-1.html': '<p>a</p>',
    });

    expect(auditBuild(dist).problems).toEqual([
      'page precached: index.html',
      'not app shell: resources/foo-1/index.html',
      'not app shell: readmes/foo-1.html',
    ]);
  });

  it('given the home page or another page in the precache list, then it is flagged so pages stay network-first', () => {
    const sw =
      'r([{url:`index.html`,revision:`a`},{url:`settings/index.html`,revision:`b`},' +
      '{url:`404.html`,revision:`c`}]);';
    const dist = makeDist({
      'sw.js': sw,
      'manifest.webmanifest': manifest,
      'index.html': '<!doctype html>',
      'settings/index.html': '<!doctype html>',
      '404.html': '<!doctype html>',
    });

    expect(auditBuild(dist).problems).toEqual([
      'page precached: index.html',
      'page precached: settings/index.html',
    ]);
  });

  it('counts entries and the bytes of their files when the precache list is sound', () => {
    const sw =
      'r([{url:`_astro/app.js`,revision:`a`},{url:`404.html`,revision:`b`},' +
      '{url:`icon.svg`,revision:`c`}]);';
    const dist = makeDist({
      'sw.js': sw,
      'manifest.webmanifest': manifest,
      '_astro/app.js': '12345',
      '404.html': '123',
      'icon.svg': '12',
    });

    expect(auditBuild(dist)).toEqual({ problems: [], entries: 3, bytes: 10 });
  });
});
