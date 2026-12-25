import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function astroFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) return astroFiles(full);
    return full.endsWith('.astro') ? [full] : [];
  });
}

describe('JSON script embeds in pages', () => {
  const srcDir = join(__dirname, '..', 'src');
  const embeds = astroFiles(srcDir).flatMap((file) =>
    readFileSync(file, 'utf8')
      .split('\n')
      .filter((line) => /<script\b[^>]*type="application\/(?:ld\+)?json"/.test(line))
      .map((line) => ({ file, line: line.trim() })),
  );

  it('given the app source, when scanned, then JSON script embeds exist', () => {
    expect(embeds.length).toBeGreaterThan(0);
  });

  it('given every JSON script embed, when inspected, then it serializes with serializeJsonForScript', () => {
    for (const { file, line } of embeds) {
      expect(line, file).toMatch(/set:html=\{serializeJsonForScript\(/);
    }
  });
});
