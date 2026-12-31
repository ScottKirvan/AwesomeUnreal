import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('header navigation and site footer', () => {
  it('renders brand, Login/Profile, search toggle, and hamburger menu items in Layout.astro', () => {
    const layout = readFileSync(path.resolve(process.cwd(), 'src/layouts/Layout.astro'), 'utf8');
    expect(layout).toContain('Awesome Unreal');
    expect(layout).toContain('id="auth-nav-link"');
    expect(layout).toContain('nav-avatar');
    expect(layout).toContain('awesomeue_avatar_url');
    expect(layout).toContain('renderAvatarFallbackSvg');
    expect(layout).not.toContain('fetchPublicBskyProfile');
    expect(layout).toContain('id="search-toggle-btn"');
    expect(layout).toContain('id="about-btn"');
    expect(layout).toContain('id="about-dialog"');
    expect(layout).not.toContain('class="dev-banner"');
    expect(layout).toContain('This material is not official and is not endorsed by Epic.');
    expect(layout).toContain('id="header-search-bar"');
    expect(layout).toContain("document.getElementById('home-catalog-panel')");
    expect(layout).toContain("document.getElementById('home-rows')");
    expect(layout).toContain('id="hamburger-btn"');
    expect(layout).toContain('>Home</a>');
    expect(layout).toContain('href={`${base}/preview/home/`}');
    expect(layout).toContain('>Members (admin)</a>');
    expect(layout).toContain('Suggest New');
  });

  const layoutSource = () =>
    readFileSync(path.resolve(process.cwd(), 'src/layouts/Layout.astro'), 'utf8');
  const section = (source: string, start: string, end: string) => {
    const from = source.indexOf(start);
    expect(from, `${start} is in Layout.astro`).toBeGreaterThan(-1);
    return source.slice(from, source.indexOf(end, from));
  };

  it('given the hamburger menu, then it no longer lists the Privacy Policy', () => {
    const menu = section(layoutSource(), '<div id="header-menu"', '</nav>');
    expect(menu).not.toContain('Privacy');
  });

  it('given the hamburger menu, then it links to the Underground page', () => {
    const menu = section(layoutSource(), '<div id="header-menu"', '</nav>');
    expect(menu).toContain('<a href={`${base}/underground/`} class="dropdown-item">Underground</a>');
  });

  it('renders the Underground ticker bar linking entries to /underground/#ug-...', () => {
    const layout = layoutSource();
    expect(layout).toContain('class="ug-ticker"');
    expect(layout).not.toContain('ug-ticker-badge');
    expect(layout).toContain('`${base}/underground/#${undergroundAnchorId(entry.id)}`');
  });

  it('renders the public /stacks/ page linking management to /profile/?view=stacks', () => {
    const stacks = readFileSync(path.resolve(process.cwd(), 'src/pages/stacks.astro'), 'utf8');
    expect(stacks).toContain('href={`${base}/profile/?view=stacks`}');
    expect(stacks).toContain('fetchStacks');
    expect(stacks).toContain('stack-poster-strip');
    expect(stacks).toContain('stack-item-full-card');
    expect(stacks).toContain('stack-item-social-img');
    expect(stacks).toContain('stack-clone-btn');
    expect(stacks).toContain('stack-vis-btn');
    expect(stacks).toContain('stack-export-btn');
    expect(stacks).toContain('stack-share-btn');
    expect(stacks).toContain('stack-delete-btn');
  });

  it('keeps the left side ribbon in Layout.astro for non-account pages and hides it on account routes', () => {
    const layout = layoutSource();
    expect(layout).toContain('id="hub-left-rail"');
    expect(layout).toContain('showLeftRibbon = !isAccountPage');
    expect(layout).toContain('/^\\/(?:profile(?:\\/|$)|hidden(?:\\/|$))/i');
  });

  it('wires Add to Stack modal across Layout, FeedCard, detail pages, and removes raw URL input from My Stacks', () => {
    const layout = layoutSource();
    const profile = readFileSync(path.resolve(process.cwd(), 'src/pages/profile.astro'), 'utf8');
    const card = readFileSync(path.resolve(process.cwd(), 'src/components/FeedCard.astro'), 'utf8');
    const detail = readFileSync(path.resolve(process.cwd(), 'src/pages/resources/[id].astro'), 'utf8');
    const member = readFileSync(path.resolve(process.cwd(), 'src/components/MemberProfileView.astro'), 'utf8');

    expect(layout).toContain('id="add-to-stack-dialog"');
    expect(layout).toContain('mountAddToStackModal');
    expect(card).toContain('data-menu-action="add-to-stack"');
    expect(detail).toContain('data-add-to-stack');
    expect(member).toContain('data-add-to-stack');
    expect(profile).not.toContain('id="my-stack-items-input"');
  });

  it('given the site footer, then it has the brand, tagline, link row and attribution', () => {
    const footer = section(layoutSource(), '<footer class="site-footer">', '</footer>');
    expect(footer).toContain('class="footer-brand"');
    expect(footer).toContain('Open-source Unreal Engine plugins, tools, and resources.');
    const links = section(footer, '<nav class="footer-links"', '</nav>');
    for (const [text, href] of [
      ['GitHub', '"https://github.com/ScottKirvan/AwesomeUnreal"'],
      ['Contributing', '"https://github.com/ScottKirvan/AwesomeUnreal/blob/main/CONTRIBUTING.md"'],
      ['Suggest New', '{submitUrl}'],
      ['Docs', "{docsHref('')}"],
      ['Code Review', "{docsHref('code-review')}"],
      ["What's New", '"https://github.com/ScottKirvan/AwesomeUnreal/releases"'],
      ['catalog.json', '{`${base}/catalog.json`}'],
      ['llms.txt', '{`${base}/llms.txt`}'],
      ['Privacy Policy', "{docsHref('privacy')}"],
      ['Support', '"https://ko-fi.com/ScottKirvan"'],
    ]) {
      expect(links).toMatch(new RegExp(`href=${escapeRe(href)}[^>]*>\\s*${escapeRe(text)}\\s*</a>`));
    }
    expect(footer).toContain('https://github.com/ScottKirvan/AwesomeUnreal/graphs/contributors');
    expect(footer).toContain('This material is not official and is not endorsed by Epic.');
  });
});

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

describe('left filter sidebar', () => {

  it('renders the left-hand filter sidebar in preview/home.astro', () => {
    const index = readFileSync(path.resolve(process.cwd(), 'src/pages/preview/home.astro'), 'utf8');
    expect(index).toContain('id="filter-sidebar"');
    expect(index).toContain('id="category-list"');
    expect(index).toContain('id="clear-filters-btn"');
  });
});
