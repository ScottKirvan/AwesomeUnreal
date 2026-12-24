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
    expect(detail).toContain('/members/${encodeURIComponent(resource.githubOwner.toLowerCase())}/');

    const memberPage = readFileSync(
      path.resolve(process.cwd(), 'src/pages/members/[owner].astro'),
      'utf8',
    );
    expect(memberPage).toContain('Unclaimed GitHub Profile');
    expect(memberPage).toContain('<h2>Maintained</h2>');
    expect(memberPage).toContain('Other Members You Should Know');
    expect(memberPage).toContain('social-pills');
  });
});
