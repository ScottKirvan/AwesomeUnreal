import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('header navigation and left filter sidebar', () => {
  it('renders brand, Login/Profile, search toggle, and hamburger menu items in Layout.astro', () => {
    const layout = readFileSync(path.resolve(process.cwd(), 'src/layouts/Layout.astro'), 'utf8');
    expect(layout).toContain('Awesome Unreal');
    expect(layout).toContain('id="auth-nav-link"');
    expect(layout).toContain('nav-avatar');
    expect(layout).toContain('awesomeue_avatar_url');
    expect(layout).toContain('id="search-toggle-btn"');
    expect(layout).toContain('id="about-btn"');
    expect(layout).toContain('id="about-dialog"');
    expect(layout).toContain('class="dev-banner"');
    expect(layout).toContain('This material is not official and is not endorsed by Epic.');
    expect(layout).toContain('id="header-search-bar"');
    expect(layout).toContain('id="hamburger-btn"');
    expect(layout).toContain('>Home</a>');
    expect(layout).toContain('>Members</a>');
    expect(layout).toContain('Suggest New');
    expect(layout).toContain('>Settings</a>');
    expect(layout).toContain('Privacy Policy');
    expect(layout).toContain('https://www.scottkirvan.com/AwesomeUnreal/privacy');
  });

  it('renders the left-hand filter sidebar in index.astro', () => {
    const index = readFileSync(path.resolve(process.cwd(), 'src/pages/index.astro'), 'utf8');
    expect(index).toContain('id="filter-sidebar"');
    expect(index).toContain('id="category-list"');
    expect(index).toContain('id="clear-filters-btn"');
  });
});
