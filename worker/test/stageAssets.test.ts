import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { siteAddress } from '../../site-address.mjs';
import { scopeFromManifest, stageAssets } from '../scripts/stage-assets.mjs';

let root: string;
let appBuildDir: string;
let docsBuildDir: string;
let outDir: string;

const githubPages = siteAddress({});
const cloudflare = siteAddress({ SITE_HOST: 'cloudflare' });

function writeFile(file: string, content: string) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
}

function writeBuilds(scope: string) {
  writeFile(path.join(appBuildDir, 'manifest.webmanifest'), JSON.stringify({ scope }));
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
    expect(scopeFromManifest({ scope: '/AwesomeUnreal/app/' })).toBe('/AwesomeUnreal/app/');
  });

  it('given a manifest with no scope, then it throws', () => {
    expect(() => scopeFromManifest({})).toThrow(/scope/);
  });
});

describe('stageAssets', () => {
  it('given Cloudflare builds, then the app is at the root and the docs under docs/', () => {
    writeBuilds('/');

    const result = stageAssets({ appBuildDir, docsBuildDir, outDir, address: cloudflare });

    expect(result).toEqual({ appBase: '/', docsBase: '/docs/' });
    expect(staged('index.html')).toBe('<h1>app</h1>');
    expect(staged('feeds/ai.xml')).toBe('<rss/>');
    expect(staged('docs/index.html')).toBe('<h1>docs</h1>');
    expect(staged('docs/privacy.html')).toBe('<h1>privacy</h1>');
  });

  it('given GitHub Pages builds, then the docs are at /AwesomeUnreal/ and the app inside them at app/', () => {
    writeBuilds('/AwesomeUnreal/app/');

    stageAssets({ appBuildDir, docsBuildDir, outDir, address: githubPages });

    expect(staged('AwesomeUnreal/index.html')).toBe('<h1>docs</h1>');
    expect(staged('AwesomeUnreal/app/index.html')).toBe('<h1>app</h1>');
  });

  it('given an app built for another host than the one selected, then it throws and says to rebuild', () => {
    writeBuilds('/AwesomeUnreal/app/');

    expect(() => stageAssets({ appBuildDir, docsBuildDir, outDir, address: cloudflare })).toThrow(
      /built for "\/AwesomeUnreal\/app\/".*SITE_HOST/,
    );
  });

  it('given an app build that already has a docs/ folder, then it throws instead of mixing the builds', () => {
    writeBuilds('/');
    writeFile(path.join(appBuildDir, 'docs', 'index.html'), 'clash');

    expect(() => stageAssets({ appBuildDir, docsBuildDir, outDir, address: cloudflare })).toThrow(
      /docs/,
    );
  });

  it('given files left over from an earlier staging, then they are removed', () => {
    writeBuilds('/');
    writeFile(path.join(outDir, 'stale.html'), 'old');

    stageAssets({ appBuildDir, docsBuildDir, outDir, address: cloudflare });

    expect(existsSync(path.join(outDir, 'stale.html'))).toBe(false);
  });

  it('given no app build, then it throws and tells you to build the app', () => {
    expect(() => stageAssets({ appBuildDir, docsBuildDir, outDir, address: cloudflare })).toThrow(
      /npm run build/,
    );
  });

  it('given no docs build, then it throws and tells you to build the docs', () => {
    writeBuilds('/');
    rmSync(docsBuildDir, { recursive: true });

    expect(() => stageAssets({ appBuildDir, docsBuildDir, outDir, address: cloudflare })).toThrow(
      /docs:build/,
    );
  });

  it('given an app build without a manifest, then it throws', () => {
    writeBuilds('/');
    rmSync(path.join(appBuildDir, 'manifest.webmanifest'));

    expect(() => stageAssets({ appBuildDir, docsBuildDir, outDir, address: cloudflare })).toThrow(
      /manifest\.webmanifest/,
    );
  });
});
