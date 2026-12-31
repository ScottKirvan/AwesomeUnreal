import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Sidebar filters and search-preserving Back button', () => {
  const indexHtml = readFileSync(resolve(import.meta.dirname, '../src/pages/explore/index.astro'), 'utf8');
  const detailHtml = readFileSync(
    resolve(import.meta.dirname, '../src/pages/resources/[id].astro'),
    'utf8',
  );

  it('includes top-level Plugins, News, and Members filters', () => {
    expect(indexHtml).toContain('data-section="plugins"');
    expect(indexHtml).toContain('data-section="news"');
    expect(indexHtml).toContain('data-section="members"');
  });

  it('uses expandable checkbox filter groups and a Sort by section in the sidebar', () => {
    const sidebarMatch = indexHtml.match(/<aside id="filter-sidebar"[\s\S]*?<\/aside>/);
    expect(sidebarMatch).not.toBeNull();
    const sidebar = sidebarMatch![0];

    expect(sidebar).not.toContain('<select');
    expect(sidebar).toContain('name="filter-group"');
    expect(sidebar).toContain('name="filter-cat"');
    expect(sidebar).toContain('data-filter-group="group"');
    expect(indexHtml).toContain('data-category-group=');
    expect(indexHtml).toContain('data-filter-key="categoryGroup"');
    expect(detailHtml).toContain('resource.categoryGroup');
    expect(sidebar).toContain('name="filter-ue"');
    expect(sidebar).toContain('name="filter-module"');
    expect(sidebar).toContain('name="filter-license"');
    expect(sidebar).toContain('data-filter-group="ue"');
    expect(sidebar).toContain('data-filter-group="module"');
    expect(sidebar).toContain('data-filter-group="license"');
    expect(sidebar).toContain('data-filter-group="status"');
    expect(sidebar).toContain('data-filter-group="sort"');
    expect(sidebar).toContain('id="sidebar-sort-list"');
  });

  it('preserves search query URL on the Back link', () => {
    expect(detailHtml).toContain('id="back-to-catalog"');
    expect(detailHtml).toContain('awesomeue_last_catalog_url');
    expect(detailHtml).toContain('document.referrer');
    expect(indexHtml).toContain('awesomeue_last_catalog_url');
  });

  it('uses the topbar search input and single-level sorting without toolbar sort controls', () => {
    expect(indexHtml).not.toContain('class="hero"');
    expect(indexHtml).toContain('class="main-toolbar"');
    expect(indexHtml).not.toContain('id="open-sort-btn"');
    expect(indexHtml).not.toContain('id="filter-q"');
    expect(indexHtml).not.toContain('id="sort-modal"');
    expect(indexHtml).not.toContain('id="sort-then"');
    expect(indexHtml).toContain("getElementById('header-search-input')");
  });

  it('renders placeholder thumbnails, hanging card avatars, release/date meta, and mobile hamburger', () => {
    expect(indexHtml).toContain('card-thumb-placeholder');
    expect(indexHtml).toContain('card-avatar-hang');
    expect(indexHtml).not.toContain('class="card-author"');
    expect(indexHtml).toContain('aria-controls="filter-sidebar"');
    expect(indexHtml).toContain('data-sort-key="popular"');
    expect(indexHtml).not.toContain('data-sort-key="readme"');
    expect(indexHtml).toContain('archived-ribbon');
    expect(indexHtml).toContain('Hidden, older versions');
    expect(indexHtml).toContain('id="active-filter-chips"');
    expect(indexHtml).toContain('id="ue-preset-current"');
    expect(indexHtml).toContain('id="ue-preset-all"');
    expect(indexHtml).not.toContain('id="ue-preset-none"');
    expect(indexHtml).not.toContain('id="all-plugins-btn"');
    expect(detailHtml).toContain('class="plugin-hero"');
    expect(detailHtml).toContain('archived-ribbon');
    expect(detailHtml).toContain('detail-version');
    expect(detailHtml).toContain('maintainer-avatar-hang');
    expect(detailHtml).toContain('latestRelease');
    expect(detailHtml).toContain('defaultBranchCommittedAt');
  });
});
