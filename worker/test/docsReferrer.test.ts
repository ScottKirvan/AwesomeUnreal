import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const docsBuildDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../docs/.vitepress/dist',
);
const pages = readdirSync(docsBuildDir, { recursive: true, encoding: 'utf8' }).filter((f) =>
  f.endsWith('.html'),
);

describe('given the docs build, then outbound links tell other sites they were referred by Awesome Unreal', () => {
  it('has pages to check', () => {
    expect(pages.length).toBeGreaterThan(0);
  });

  it.each(pages)('%s hides no referrer', (page) => {
    const html = readFileSync(path.join(docsBuildDir, page), 'utf8');
    expect(html.match(/rel="[^"]*no-?referrer[^"]*"/gi) ?? []).toEqual([]);
  });
});
