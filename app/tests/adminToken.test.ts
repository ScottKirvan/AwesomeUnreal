import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  PAT_STORAGE_KEY,
  clearAdminToken,
  isAdminTokenHidden,
  readAdminToken,
  saveAdminToken,
  setAdminTokenHidden,
  type TokenStorage,
} from '../src/lib/adminToken.js';

function memoryStorage(): TokenStorage {
  const data = new Map<string, string>();
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

describe('admin token', () => {
  it('given a saved PAT, when it is not hidden, then it is returned', () => {
    const s = memoryStorage();
    saveAdminToken(s, 'github_pat_x');
    expect(readAdminToken(s)).toBe('github_pat_x');
    expect(isAdminTokenHidden(s)).toBe(false);
  });

  it('given a saved PAT, when it is hidden, then no token is returned but the PAT stays saved', () => {
    const s = memoryStorage();
    saveAdminToken(s, 'github_pat_x');
    setAdminTokenHidden(s, true);
    expect(readAdminToken(s)).toBeNull();
    expect(isAdminTokenHidden(s)).toBe(true);
    expect(s.getItem(PAT_STORAGE_KEY)).toBe('github_pat_x');
  });

  it('given a hidden PAT, when it is unhidden, then it is returned again', () => {
    const s = memoryStorage();
    saveAdminToken(s, 'github_pat_x');
    setAdminTokenHidden(s, true);
    setAdminTokenHidden(s, false);
    expect(readAdminToken(s)).toBe('github_pat_x');
  });

  it('given a saved PAT, when it is cleared, then nothing is returned even after unhiding', () => {
    const s = memoryStorage();
    saveAdminToken(s, 'github_pat_x');
    clearAdminToken(s);
    expect(readAdminToken(s)).toBeNull();
  });

  it('given broken storage, when reading, then it behaves as if no PAT is saved', () => {
    const throwing: TokenStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {},
      removeItem: () => {},
    };
    expect(readAdminToken(throwing)).toBeNull();
    expect(isAdminTokenHidden(throwing)).toBe(false);
  });
});

describe('pages read the PAT only through the admin token helper', () => {
  const srcDir = path.resolve(process.cwd(), 'src');
  const files = readdirSync(srcDir, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.astro') || (f.endsWith('.ts') && !f.endsWith('adminToken.ts')))
    .map((f) => path.join(srcDir, f));

  it.each(files.map((f) => [path.relative(srcDir, f), f]))('%s has no direct PAT access', (_rel, file) => {
    expect(readFileSync(file, 'utf8')).not.toContain('awesomeue_gh_pat');
  });

  it('the settings page offers a hide-PAT checkbox', () => {
    const settings = readFileSync(path.join(srcDir, 'pages/settings.astro'), 'utf8');
    expect(settings).toMatch(/<input[^>]*id="hide-pat-toggle"[^>]*type="checkbox"/s);
  });
});
