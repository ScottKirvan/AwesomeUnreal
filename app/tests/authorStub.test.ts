import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('unclaimed GitHub author stubs', () => {
  it('renders GitHub author avatar chips on homepage cards', () => {
    const index = readFileSync(path.resolve(process.cwd(), 'src/pages/index.astro'), 'utf8');
    expect(index).toContain('card-avatar-hang');
    expect(index).toContain('github.com/${r.githubOwner}.png');
  });

  it('renders unclaimed GitHub profile stub panel on resource detail pages', () => {
    const detail = readFileSync(
      path.resolve(process.cwd(), 'src/pages/resources/[id].astro'),
      'utf8',
    );
    expect(detail).toContain('author-stub');
    expect(detail).toContain('Unclaimed GitHub Profile');
    expect(detail).toContain('github.com/${resource.githubOwner}.png');
    expect(detail).toContain('/authors/${encodeURIComponent(resource.githubOwner.toLowerCase())}/');

    const authorPage = readFileSync(
      path.resolve(process.cwd(), 'src/pages/authors/[owner].astro'),
      'utf8',
    );
    expect(authorPage).toContain('Unclaimed GitHub Profile');
    expect(authorPage).toContain('<h2>Maintained</h2>');
    expect(authorPage).toContain('Other Members You Should Know');
    expect(authorPage).toContain('social-pills');
  });
});
