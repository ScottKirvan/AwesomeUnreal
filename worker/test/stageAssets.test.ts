import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeBuildEnvironment } from '../../build-environment.mjs';
import type { SiteEnvironment } from '../../site-address.mjs';
import { scopeFromManifest, stageAssets } from '../scripts/stage-assets.mjs';

let root: string;
let appBuildDir: string;
let docsBuildDir: string;
let outDir: string;

function writeFile(file: string, content: string) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
}

function writeBuilds(scope: string, app: SiteEnvironment = 'production', docs: SiteEnvironment = app) {
  writeFile(path.join(appBuildDir, 'manifest.webmanifest'), JSON.stringify({ scope }));
  writeBuildEnvironment(appBuildDir, app);
  writeBuildEnvironment(docsBuildDir, docs);
  writeFile(path.join(appBuildDir, 'index.html'), '<h1>app</h1>');
  writeFile(path.join(appBuildDir, 'feeds', 'ai.xml'), '<rss/>');
  writeFile(path.join(docsBuildDir, 'index.html'), '<h1>docs</h1>');
  writeFile(path.join(docsBuildDir, 'privacy.html'), '<h1>privacy</h1>');
}

function staged(file: string): string {
  return readFileSync(path.join(outDir, file), 'utf8');
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'stage-assets-'));
  appBuildDir = path.join(root, 'app-dist');
  docsBuildDir = path.join(root, 'docs-dist');
  outDir = path.join(root, '.assets');
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('scopeFromManifest', () => {
  it('given an absolute scope, then it returns it', () => {
    expect(scopeFromManifest({ scope: '/' })).toBe('/');
  });

  it('given a manifest with no scope, then it throws', () => {
    expect(() => scopeFromManifest({})).toThrow(/scope/);
  });
});

describe('stageAssets', () => {
  it('given production builds staged for production, then the app is at the root and the docs under docs/', () => {
    writeBuilds('/');

    const result = stageAssets({ appBuildDir, docsBuildDir, outDir, environment: 'production' });

    expect(result).toEqual({ appBase: '/', docsBase: '/docs/' });
    expect(staged('index.html')).toBe('<h1>app</h1>');
    expect(staged('feeds/ai.xml')).toBe('<rss/>');
    expect(staged('docs/index.html')).toBe('<h1>docs</h1>');
    expect(staged('docs/privacy.html')).toBe('<h1>privacy</h1>');
  });

  it('given an app built for another base than the site address, then it throws and says to rebuild', () => {
    writeBuilds('/old/app/');

    expect(() => stageAssets({ appBuildDir, docsBuildDir, outDir, environment: 'production' })).toThrow(
      /built for "\/old\/app\/".*site-address\.mjs.*rebuild/,
    );
  });

  it('given an app build that already has a docs/ folder, then it throws instead of mixing the builds', () => {
    writeBuilds('/');
    writeFile(path.join(appBuildDir, 'docs', 'index.html'), 'clash');

    expect(() => stageAssets({ appBuildDir, docsBuildDir, outDir, environment: 'production' })).toThrow(
      /docs/,
    );
  });

  it('given files left over from an earlier staging, then they are removed', () => {
    writeBuilds('/');
    writeFile(path.join(outDir, 'stale.html'), 'old');

    stageAssets({ appBuildDir, docsBuildDir, outDir, environment: 'production' });

    expect(existsSync(path.join(outDir, 'stale.html'))).toBe(false);
  });

  it('given no app build, then it throws and tells you to build the app', () => {
    expect(() => stageAssets({ appBuildDir, docsBuildDir, outDir, environment: 'production' })).toThrow(
      /npm run build/,
    );
  });

  it('given no docs build, then it throws and tells you to build the docs', () => {
    writeBuilds('/');
    rmSync(docsBuildDir, { recursive: true });

    expect(() => stageAssets({ appBuildDir, docsBuildDir, outDir, environment: 'production' })).toThrow(
      /docs:build/,
    );
  });

  it('given staging builds staged for staging, then they are staged with the environment they were built for', () => {
    writeBuilds('/', 'staging');

    stageAssets({ appBuildDir, docsBuildDir, outDir, environment: 'staging' });

    expect(JSON.parse(staged('site-environment.json'))).toEqual({ environment: 'staging' });
    expect(JSON.parse(staged('docs/site-environment.json'))).toEqual({ environment: 'staging' });
  });

  it.each([
    ['a production build staged for staging', 'production', 'production', 'staging', /The app build was built for production.*staging.*SITE_ENV=staging/],
    ['a staging build staged for production', 'staging', 'staging', 'production', /The app build was built for staging.*production.*SITE_ENV=production/],
    ['a staging app with production docs, staged for staging', 'staging', 'production', 'staging', /The docs build was built for production.*SITE_ENV=staging/],
  ] as const)('given %s, then it refuses, says which build and how to rebuild, and stages nothing', (_label, app, docs, environment, message) => {
    writeBuilds('/', app, docs);
    writeFile(path.join(outDir, 'earlier.html'), 'earlier staging');

    expect(() => stageAssets({ appBuildDir, docsBuildDir, outDir, environment })).toThrow(message);
    expect(staged('earlier.html')).toBe('earlier staging');
  });

  it('given a build with no environment record, then it refuses and says to rebuild', () => {
    writeBuilds('/');
    rmSync(path.join(appBuildDir, 'site-environment.json'));

    expect(() => stageAssets({ appBuildDir, docsBuildDir, outDir, environment: 'production' })).toThrow(
      /The app build.*site-environment\.json.*rebuild/,
    );
  });

  it('given an app build without a manifest, then it throws', () => {
    writeBuilds('/');
    rmSync(path.join(appBuildDir, 'manifest.webmanifest'));

    expect(() => stageAssets({ appBuildDir, docsBuildDir, outDir, environment: 'production' })).toThrow(
      /manifest\.webmanifest/,
    );
  });
});
