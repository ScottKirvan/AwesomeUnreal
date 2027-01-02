import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BADGES_ENABLED } from '../src/lib/badgeFeature.js';

const file = (rel: string) => path.resolve(process.cwd(), rel);
const read = (rel: string) => readFileSync(file(rel), 'utf8');

describe('member badges feature switch', () => {
  it('is off, so member badges are hidden', () => {
    expect(BADGES_ENABLED).toBe(false);
  });

  it('keeps the Badge Manager source out of file routing, beside the badge library and assets', () => {
    expect(existsSync(file('src/pages/admin/badges.astro'))).toBe(false);
    expect(existsSync(file('src/pages/admin/_badges.astro'))).toBe(true);
    expect(existsSync(file('src/lib/badges.ts'))).toBe(true);
    expect(existsSync(file('public/badges/manifest.json'))).toBe(true);
    expect(existsSync(file('public/badges/default.svg'))).toBe(true);
  });

  it('routes the Badge Manager and keeps the badge assets in the build only when it is on', () => {
    const config = read('astro.config.mjs');
    expect(config).toContain("import { BADGES_ENABLED } from './src/lib/badgeFeature.ts'");
    expect(config).toContain("entrypoint: './src/pages/admin/_badges.astro'");
  });

  it('puts the admin dashboard link and the Members page earned badges behind it', () => {
    expect(read('src/pages/admin/index.astro')).toMatch(/\{BADGES_ENABLED && \(\s*<a href=\{`\$\{base\}\/admin\/badges\/`\}/);
    expect(read('src/pages/members.astro')).toMatch(/const earnedBadges = BADGES_ENABLED\s*\?/);
  });
});
