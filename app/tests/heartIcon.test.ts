import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const srcDir = path.resolve(process.cwd(), 'src');
const sources = readdirSync(srcDir, { recursive: true, encoding: 'utf8' })
  .filter((f) => /\.(astro|ts)$/.test(f) && !f.startsWith('data'))
  .map((f) => [f, readFileSync(path.join(srcDir, f), 'utf8')] as const);

describe('hearts use the pink Lucide heart icon', () => {
  it.each(sources)('%s has no heart emoji', (_file, text) => {
    expect(text).not.toMatch(/[♥❤💖💗🩷]|&hearts;|&#9829;/u);
  });

  it('given the heart icon component, then it is the Lucide heart, filled pink', () => {
    const icon = readFileSync(path.join(srcDir, 'components/HeartIcon.astro'), 'utf8');
    expect(icon).toContain('M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z');
    expect(icon).toContain('#ec4899');
  });

  it.each(['pages/members/[owner].astro', 'components/MemberCard.astro', 'pages/resources/[id].astro'])(
    '%s uses the pink heart for sponsor links',
    (page) => {
      const text = readFileSync(path.join(srcDir, page), 'utf8');
      expect(text).toContain('<HeartIcon');
      expect(text).not.toContain('tone="plain"');
    },
  );

  it('given the news heart counts, then they use the plain, uncoloured heart', () => {
    const news = readFileSync(path.join(srcDir, 'pages/news.astro'), 'utf8');
    expect(news).toMatch(/<HeartIcon[^>]*tone="plain"/);
  });
});
