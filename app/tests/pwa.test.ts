import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('PWA wiring', () => {
  it('links manifest.webmanifest and registers sw.js in Layout.astro', () => {
    const layout = readFileSync(path.resolve(process.cwd(), 'src/layouts/Layout.astro'), 'utf8');
    expect(layout).toContain('manifest.webmanifest');
    expect(layout).toContain('navigator.serviceWorker.register');
  });

  it('provides 192x192 and 512x512 PNG icons in public/', () => {
    expect(existsSync(path.resolve(process.cwd(), 'public/icon-192.png'))).toBe(true);
    expect(existsSync(path.resolve(process.cwd(), 'public/icon-512.png'))).toBe(true);
  });
});
