import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Sidebar filters and search-preserving Back button', () => {
  const indexHtml = readFileSync(resolve(import.meta.dirname, '../src/pages/index.astro'), 'utf8');
  const detailHtml = readFileSync(
    resolve(import.meta.dirname, '../src/pages/resources/[id].astro'),
    'utf8',
  );

  it('includes top-level Plugins, News, and Members filters', () => {
    expect(indexHtml).toContain('data-section="plugins"');
    expect(indexHtml).toContain('data-section="news"');
    expect(indexHtml).toContain('data-section="members"');
  });

  it('uses expandable text sections instead of visible dropdowns in the sidebar', () => {
    const sidebarMatch = indexHtml.match(/<aside id="filter-sidebar"[\s\S]*?<\/aside>/);
    expect(sidebarMatch).not.toBeNull();
    const sidebar = sidebarMatch![0];

    const selects = sidebar.match(/<select\b[^>]*>/g) ?? [];
    expect(selects.length).toBeGreaterThan(0);
    for (const tag of selects) {
      expect(tag).toContain('sr-only');
    }

    expect(sidebar).toContain('data-filter-group="ue"');
    expect(sidebar).toContain('data-filter-group="module"');
    expect(sidebar).toContain('data-filter-group="license"');
    expect(sidebar).toContain('data-filter-group="status"');
  });

  it('preserves search query URL on the Back link', () => {
    expect(detailHtml).toContain('id="back-to-catalog"');
    expect(detailHtml).toContain('awesomeue_last_catalog_url');
    expect(detailHtml).toContain('document.referrer');
    expect(indexHtml).toContain('awesomeue_last_catalog_url');
  });

  it('uses the topbar search input instead of a hero or inline search bar', () => {
    expect(indexHtml).not.toContain('class="hero"');
    expect(indexHtml).not.toContain('id="filter-q"');
    expect(indexHtml).toContain("getElementById('header-search-input')");
  });
});
