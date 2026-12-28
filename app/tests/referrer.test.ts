import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderSanitizedReadme } from '../src/lib/readmeHtml.js';

describe('outbound links tell other sites they were referred by Awesome Unreal', () => {
  const srcDir = path.resolve(process.cwd(), 'src');
  const files = readdirSync(srcDir, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.(astro|ts)$/.test(f))
    .map((f) => [f, path.join(srcDir, f)]);

  it.each(files)('%s does not hide the referrer', (_rel, file) => {
    expect(readFileSync(file, 'utf8')).not.toMatch(/noreferrer|no-referrer/i);
  });

  it('given a README link, then it keeps noopener and nofollow but sends the referrer', () => {
    const html = renderSanitizedReadme('[site](https://example.com)', 'o', 'r', 'main');
    expect(html).toContain('rel="noopener nofollow"');
  });
});
