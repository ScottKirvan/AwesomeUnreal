import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('404 page', () => {
  it('exists in src/pages/404.astro and links back to the catalog root', () => {
    const filePath = path.resolve(process.cwd(), 'src/pages/404.astro');
    expect(existsSync(filePath)).toBe(true);
    const content = readFileSync(filePath, 'utf8');
    expect(content).toContain('Layout');
    expect(content).toContain('Browse Catalog');
  });
});
