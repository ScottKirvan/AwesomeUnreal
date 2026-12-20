import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { basePathFromManifest, stageAssets } from '../scripts/stage-assets.mjs';

let root: string;
let buildDir: string;
let outDir: string;

function writeFile(file: string, content: string) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'stage-assets-'));
  buildDir = path.join(root, 'dist');
  outDir = path.join(root, '.assets');
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('basePathFromManifest', () => {
  it('given a manifest scope with slashes, then it returns the path without slashes at either end', () => {
    expect(basePathFromManifest({ scope: '/AwesomeUnreal/app/' })).toBe('AwesomeUnreal/app');
  });

  it('given a root scope, then it returns an empty base path', () => {
    expect(basePathFromManifest({ scope: '/' })).toBe('');
  });

  it('given a manifest with no scope, then it throws', () => {
    expect(() => basePathFromManifest({})).toThrow(/scope/);
  });
});

describe('stageAssets', () => {
  it('given a build, then it copies it under the base path taken from the manifest scope', () => {
    writeFile(
      path.join(buildDir, 'manifest.webmanifest'),
      JSON.stringify({ scope: '/AwesomeUnreal/app/' }),
    );
    writeFile(path.join(buildDir, 'index.html'), '<h1>home</h1>');
    writeFile(path.join(buildDir, 'feeds', 'ai.xml'), '<rss/>');

    const result = stageAssets({ buildDir, outDir });

    expect(result.basePath).toBe('AwesomeUnreal/app');
    expect(readFileSync(path.join(outDir, 'AwesomeUnreal/app/index.html'), 'utf8')).toBe(
      '<h1>home</h1>',
    );
    expect(readFileSync(path.join(outDir, 'AwesomeUnreal/app/feeds/ai.xml'), 'utf8')).toBe(
      '<rss/>',
    );
  });

  it('given files left over from an earlier staging, then they are removed', () => {
    writeFile(path.join(buildDir, 'manifest.webmanifest'), JSON.stringify({ scope: '/app/' }));
    writeFile(path.join(outDir, 'app', 'stale.html'), 'old');

    stageAssets({ buildDir, outDir });

    expect(existsSync(path.join(outDir, 'app', 'stale.html'))).toBe(false);
  });

  it('given no build directory, then it throws and tells you to build the app', () => {
    expect(() => stageAssets({ buildDir, outDir })).toThrow(/npm run build/);
  });

  it('given a build without a manifest, then it throws', () => {
    writeFile(path.join(buildDir, 'index.html'), '<h1>home</h1>');

    expect(() => stageAssets({ buildDir, outDir })).toThrow(/manifest\.webmanifest/);
  });
});
