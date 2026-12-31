import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('unclaimed GitHub author stubs', () => {
  it('renders GitHub author avatar chips on homepage cards', () => {
    const index = readFileSync(path.resolve(process.cwd(), 'src/pages/explore/index.astro'), 'utf8');
    expect(index).toContain('card-avatar-hang');
    expect(index).toContain('github.com/${r.githubOwner}.png');
  });

  it('renders the unclaimed GitHub profile on member pages via MemberProfileView', () => {
    const memberPage = readFileSync(
      path.resolve(process.cwd(), 'src/pages/members/[owner].astro'),
      'utf8',
    );
    const mpv = readFileSync(
      path.resolve(process.cwd(), 'src/components/MemberProfileView.astro'),
      'utf8',
    );
    expect(memberPage).toContain('Unclaimed GitHub Profile');
    expect(memberPage).toContain('<MemberProfileView');
    expect(memberPage).toContain('Other Members You Should Know');
    expect(mpv).toContain('<h2>Maintained</h2>');
    expect(mpv).toContain('social-pills');
  });
});
