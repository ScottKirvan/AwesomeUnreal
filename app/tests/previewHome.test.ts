import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Preview homepage mockup', () => {
  const homeAstro = readFileSync(
    resolve(import.meta.dirname, '../src/pages/preview/home.astro'),
    'utf8',
  );
  const previewIndex = readFileSync(
    resolve(import.meta.dirname, '../src/pages/preview/index.astro'),
    'utf8',
  );

  it('links from /preview/ and includes news, resources, categories, reviews, maintainers, stacks, and code reviews', () => {
    expect(previewIndex).toContain('/preview/home/');
    expect(homeAstro).toContain('loadNewsJournal');
    expect(homeAstro).toContain('loadCatalog');
    expect(homeAstro).toContain('groupCategories');
    expect(homeAstro).toContain('buildExampleReviews');
    expect(homeAstro).toContain('/api/reviews');
    expect(homeAstro).toContain('Maintainers &amp; Creators');
    expect(homeAstro).toContain('Project Stacks');
    expect(homeAstro).toContain('Top Code-Reviewed Plugins');
  });
});
