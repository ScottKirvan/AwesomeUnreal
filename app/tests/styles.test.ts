import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('global.css [hidden] rule', () => {
  it('forces [hidden] to display: none !important so flex/inline-flex classes cannot override it', () => {
    const css = readFileSync(path.resolve(process.cwd(), 'src/styles/global.css'), 'utf8');
    expect(css).toMatch(/\[hidden\]\s*\{[^}]*display:\s*none\s*!important/s);
  });

  it('uses a full-width .container without a max-width cap', () => {
    const css = readFileSync(path.resolve(process.cwd(), 'src/styles/global.css'), 'utf8');
    expect(css).toMatch(/\.container\s*\{[^}]*width:\s*100%[^}]*max-width:\s*none/s);
  });
});
