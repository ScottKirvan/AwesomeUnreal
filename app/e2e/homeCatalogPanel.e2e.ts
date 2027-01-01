import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import type { CommunityMemberEntry } from '../src/lib/membersDirectory.js';
import { expect, test, type Page } from './pageErrors.js';
import { stubApi, type ApiHandlers } from './signedInApi.js';
import { startStaticServer, type StaticServer } from './staticServer.js';

const distDir = fileURLToPath(new URL('../dist', import.meta.url));
const { scope: base } = JSON.parse(
  readFileSync(path.join(distDir, 'manifest.webmanifest'), 'utf8'),
) as { scope: string };

let site: StaticServer;

test.use({ serviceWorkers: 'block' });

test.beforeAll(async () => {
  site = await startStaticServer({ distDir, base, dynamicPaths: [] });
});

test.afterAll(async () => {
  await site.close();
});

const RESOURCE_GROUPS = [
  'tools-and-integrations',
  'templates-and-sample-projects',
  'assets-and-media',
  'documentation-and-learning',
];

// The fixture catalog's resources, newest push first, as the default Updated ↓ sort lists them.
const ORBIT = 'OrbitCameraKit';
const REM = 'RemAbilityUtility';
const LINTER = 'BlueprintLinter';
const LEGACY = 'LegacyWeatherFX';
const PENDING = 'PendingToolkit';

const panel = (page: Page) => page.locator('#home-catalog-panel');
const visibleTitles = (page: Page) => page.locator('#home-catalog-grid .card:visible .card-title');
const count = (page: Page) => page.locator('#catalog-count');
const title = (page: Page) => page.locator('#catalog-panel-title');
const filtersCount = (page: Page) => page.locator('#catalog-filters-count');
const dialog = (page: Page) => page.locator('#catalog-filter-dialog');
const filterInput = (page: Page, name: string, value: string) =>
  dialog(page).locator(`input[name="${name}"][value="${value}"]`);
const railLink = (page: Page, view: string) => page.locator(`#hub-left-rail [data-rail-view="${view}"]`);
const chips = (page: Page) => page.locator('#catalog-active-filter-chips .active-search-chip > span');
const search = (page: Page) => new URL(page.url()).search;

async function openHome(page: Page, query = '', handlers: ApiHandlers = {}) {
  await stubApi(page, site.origin, handlers);
  await page.goto(`${site.origin}${base}${query}`);
}

/** Opens the catalog panel on every resource, with no filters, from a sort-only address. */
async function openCatalog(page: Page) {
  await openHome(page, '?sort=updated');
  await expect(panel(page)).toBeVisible();
}

async function openFilters(page: Page) {
  await page.locator('#catalog-filters-btn').click();
  await expect(dialog(page)).toBeVisible();
}

async function checkFilter(page: Page, name: string, value: string) {
  await openFilters(page);
  await filterInput(page, name, value).check();
  await page.locator('#catalog-filter-done-btn').click();
}

test.describe('rail views', () => {
  test('given the homepage, then the feed shows and the catalog panel does not', async ({ page }) => {
    await openHome(page);
    await expect(page.locator('#home-rows')).toBeVisible();
    await expect(page.locator('.feed-tabs')).toBeVisible();
    await expect(panel(page)).toBeHidden();
    await expect(railLink(page, 'home')).toHaveClass(/\bis-active\b/);
  });

  test('when Plugins is chosen, then the panel shows every unarchived plugin, newest first, and the address records it', async ({ page }) => {
    await openHome(page);
    await railLink(page, 'plugins').click();

    await expect(panel(page)).toBeVisible();
    await expect(page.locator('#home-rows')).toBeHidden();
    await expect(page.locator('.feed-tabs')).toBeHidden();
    await expect(title(page)).toHaveText('Plugins');
    await expect(visibleTitles(page)).toHaveText([ORBIT, REM, PENDING]);
    await expect(count(page)).toHaveText('3 resources');
    await expect(filtersCount(page)).toHaveText('1');
    await expect(filtersCount(page)).toBeVisible();
    await expect(chips(page)).toHaveText(['Type: plugins']);
    await expect(filterInput(page, 'catalog-filter-group', 'plugins')).toBeChecked();
    await expect(railLink(page, 'plugins')).toHaveClass(/\bis-active\b/);
    await expect(railLink(page, 'home')).not.toHaveClass(/\bis-active\b/);
    expect(search(page)).toBe('?categoryGroup=plugins');
  });

  test('when Resources is chosen, then the panel shows the resource groups and the address records them', async ({ page }) => {
    await openHome(page);
    await railLink(page, 'resources').click();

    await expect(title(page)).toHaveText('Resources');
    await expect(visibleTitles(page)).toHaveText([LINTER]);
    await expect(count(page)).toHaveText('1 resource');
    await expect(railLink(page, 'resources')).toHaveClass(/\bis-active\b/);
    const checkedGroups = await dialog(page)
      .locator('input[name="catalog-filter-group"]:checked')
      .evaluateAll((inputs) => inputs.map((i) => (i as HTMLInputElement).value));
    expect(checkedGroups.every((g) => RESOURCE_GROUPS.includes(g))).toBe(true);
    expect(checkedGroups).toContain('tools-and-integrations');
    expect(new URLSearchParams(search(page)).get('categoryGroup')).toBe(checkedGroups.join(','));
    await expect(filtersCount(page)).toHaveText(String(checkedGroups.length));
  });

  test('when Plugins is chosen and then Resources, then only the resource groups stay chosen', async ({ page }) => {
    await openHome(page);
    await railLink(page, 'plugins').click();
    await railLink(page, 'resources').click();
    await expect(filterInput(page, 'catalog-filter-group', 'plugins')).not.toBeChecked();
    await expect(visibleTitles(page)).toHaveText([LINTER]);
  });

  test('when Home is chosen from a catalog view, then the feed returns, filters and sort reset and the address is bare', async ({ page }) => {
    await openHome(page);
    await railLink(page, 'plugins').click();
    await checkFilter(page, 'catalog-filter-license', 'MIT');
    await openFilters(page);
    await page.locator('#catalog-sort-select').selectOption('stars');
    await page.locator('#catalog-filter-done-btn').click();

    await railLink(page, 'home').click();

    await expect(page.locator('#home-rows')).toBeVisible();
    await expect(page.locator('.feed-tabs')).toBeVisible();
    await expect(panel(page)).toBeHidden();
    await expect(railLink(page, 'home')).toHaveClass(/\bis-active\b/);
    await expect(railLink(page, 'plugins')).not.toHaveClass(/\bis-active\b/);
    expect(search(page)).toBe('');
    await expect(dialog(page).locator('input[type="checkbox"]:checked')).toHaveCount(0);
    await expect(page.locator('#catalog-sort-select')).toHaveValue('updated');
    await expect(page.locator('#catalog-sort-dir-btn')).toHaveText('↓');
  });

  test('when Plugins is chosen, then the page stays put and no history entry is added', async ({ page }) => {
    await openHome(page);
    const before = await page.evaluate(() => history.length);
    await railLink(page, 'plugins').click();
    await checkFilter(page, 'catalog-filter-license', 'MIT');
    await expect(visibleTitles(page)).toHaveText([REM, PENDING]);
    expect(await page.evaluate(() => history.length)).toBe(before);
  });
});

test.describe('filter dialog', () => {
  test('when Filters is pressed, then the dialog opens expanded; Done, the close button and the backdrop close it', async ({ page }) => {
    await openCatalog(page);
    const btn = page.locator('#catalog-filters-btn');

    await openFilters(page);
    await expect(btn).toHaveAttribute('aria-expanded', 'true');
    await page.locator('#catalog-filter-done-btn').click();
    await expect(dialog(page)).toBeHidden();
    await expect(btn).toHaveAttribute('aria-expanded', 'false');

    await openFilters(page);
    await page.locator('#catalog-filter-close-btn').click();
    await expect(dialog(page)).toBeHidden();
    await expect(btn).toHaveAttribute('aria-expanded', 'false');

    await openFilters(page);
    await page.mouse.click(5, 5);
    await expect(dialog(page)).toBeHidden();
    await expect(btn).toHaveAttribute('aria-expanded', 'false');
  });

  test('given the catalog with no filters, then every unarchived resource shows, newest first, with no chips or badge', async ({ page }) => {
    await openCatalog(page);
    await expect(title(page)).toHaveText('Catalog');
    await expect(visibleTitles(page)).toHaveText([ORBIT, REM, LINTER, PENDING]);
    await expect(count(page)).toHaveText('4 resources');
    await expect(filtersCount(page)).toBeHidden();
    await expect(page.locator('#catalog-active-bar')).toBeHidden();
    await expect(page.locator('#catalog-inline-clear-btn')).toBeHidden();
    await expect(page.locator('#catalog-empty')).toBeHidden();
    expect(search(page)).toBe('?sort=updated');
  });

  const single: Array<{ name: string; value: string; titles: string[]; address: string; chip: string }> = [
    { name: 'catalog-filter-group', value: 'tools-and-integrations', titles: [LINTER], address: '?categoryGroup=tools-and-integrations', chip: 'Type: tools-and-integrations' },
    { name: 'catalog-filter-cat', value: 'ability-system', titles: [REM, PENDING], address: '?category=ability-system', chip: 'Category: ability-system' },
    { name: 'catalog-filter-ue', value: '5.5', titles: [ORBIT], address: '?ue=5.5', chip: 'UE: 5.5' },
    { name: 'catalog-filter-module', value: 'editor', titles: [LINTER], address: '?moduleType=editor', chip: 'Scope: editor' },
    { name: 'catalog-filter-license', value: 'Apache-2.0', titles: [ORBIT], address: '?license=Apache-2.0', chip: 'License: Apache-2.0' },
  ];
  for (const f of single) {
    test(`when ${f.name} "${f.value}" is checked, then only matching resources show and the address records it`, async ({ page }) => {
      await openCatalog(page);
      await checkFilter(page, f.name, f.value);
      await expect(visibleTitles(page)).toHaveText(f.titles);
      await expect(count(page)).toHaveText(`${f.titles.length} resource${f.titles.length === 1 ? '' : 's'}`);
      await expect(filtersCount(page)).toHaveText('1');
      await expect(chips(page)).toHaveText([f.chip]);
      await expect(page.locator('#catalog-active-bar')).toBeVisible();
      await expect(page.locator('#catalog-inline-clear-btn')).toBeVisible();
      expect(search(page)).toBe(f.address);
    });
  }

  test('given a fixed date, when an activity window is chosen, then only resources pushed within it show', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2027-02-10T00:00:00Z'));
    await openCatalog(page);
    await checkFilter(page, 'catalog-filter-active', '3mo');
    await expect(visibleTitles(page)).toHaveText([ORBIT, REM]);
    await expect(chips(page)).toHaveText(['Active within: 3mo']);
    await expect(filtersCount(page)).toHaveText('1');
    expect(search(page)).toBe('?activeWithin=3mo');

    await checkFilter(page, 'catalog-filter-active', '6mo');
    await expect(visibleTitles(page)).toHaveText([ORBIT, REM, LINTER]);
    expect(search(page)).toBe('?activeWithin=6mo');

    await checkFilter(page, 'catalog-filter-active', '');
    await expect(visibleTitles(page)).toHaveText([ORBIT, REM, LINTER, PENDING]);
    await expect(filtersCount(page)).toBeHidden();
    expect(search(page)).toBe('');
  });

  test('when Show archived is checked, then archived resources show too', async ({ page }) => {
    await openCatalog(page);
    await openFilters(page);
    await page.locator('#catalog-filter-archived').check();
    await page.locator('#catalog-filter-done-btn').click();
    await expect(visibleTitles(page)).toHaveText([ORBIT, REM, LINTER, LEGACY, PENDING]);
    await expect(chips(page)).toHaveText(['Status: Archived']);
    await expect(count(page)).toHaveText('5 resources');
    expect(search(page)).toBe('?showArchived=1');
  });

  test('when filters of several groups are combined, then a resource must match each group, and the address lists them in a fixed order', async ({ page }) => {
    await openCatalog(page);
    await openFilters(page);
    await filterInput(page, 'catalog-filter-license', 'MIT').check();
    await dialog(page).locator('.filter-older-summary').click();
    await filterInput(page, 'catalog-filter-ue', 'UE5').check();
    await filterInput(page, 'catalog-filter-cat', 'ability-system').check();
    await filterInput(page, 'catalog-filter-cat', 'camera').check();
    await page.locator('#catalog-filter-done-btn').click();

    await expect(visibleTitles(page)).toHaveText([REM]);
    await expect(filtersCount(page)).toHaveText('4');
    await expect(chips(page)).toHaveText(['Category: ability-system', 'Category: camera', 'UE: UE5', 'License: MIT']);
    expect(search(page)).toBe('?category=ability-system%2Ccamera&ue=UE5&license=MIT');
  });

  test('when two values of one group are checked, then a resource matching either shows', async ({ page }) => {
    await openCatalog(page);
    await openFilters(page);
    await filterInput(page, 'catalog-filter-ue', '5.5').check();
    await filterInput(page, 'catalog-filter-ue', '4.27').check();
    await page.locator('#catalog-filter-done-btn').click();
    await expect(visibleTitles(page)).toHaveText([ORBIT, LINTER]);
  });

  test('when no resource matches, then the empty message shows and the count is zero', async ({ page }) => {
    await openCatalog(page);
    await openFilters(page);
    await filterInput(page, 'catalog-filter-ue', '5.5').check();
    await filterInput(page, 'catalog-filter-module', 'editor').check();
    await page.locator('#catalog-filter-done-btn').click();

    await expect(visibleTitles(page)).toHaveCount(0);
    await expect(page.locator('#catalog-empty')).toBeVisible();
    await expect(count(page)).toHaveText('0 resources');
  });

  test('when a chip is removed, then its filter is unchecked and the address follows', async ({ page }) => {
    await openCatalog(page);
    await openFilters(page);
    await filterInput(page, 'catalog-filter-ue', '5.5').check();
    await filterInput(page, 'catalog-filter-module', 'editor').check();
    await page.locator('#catalog-filter-done-btn').click();

    await page.getByRole('button', { name: 'Remove Scope editor' }).click();
    await expect(filterInput(page, 'catalog-filter-module', 'editor')).not.toBeChecked();
    await expect(chips(page)).toHaveText(['UE: 5.5']);
    await expect(visibleTitles(page)).toHaveText([ORBIT]);
    expect(search(page)).toBe('?ue=5.5');
  });

  test('when the activity and archived chips are removed, then those filters reset', async ({ page }) => {
    await openHome(page, '?activeWithin=1yr&showArchived=1&category=camera');
    await page.getByRole('button', { name: 'Remove Active within 1yr' }).click();
    await expect(dialog(page).locator('input[name="catalog-filter-active"][value=""]')).toBeChecked();
    await page.getByRole('button', { name: 'Remove Status Archived' }).click();
    await expect(page.locator('#catalog-filter-archived')).not.toBeChecked();
    expect(search(page)).toBe('?category=camera');
  });

  test('given the catalog view with no search, when the last chip is removed, then the homepage feed returns', async ({ page }) => {
    await openCatalog(page);
    await checkFilter(page, 'catalog-filter-ue', '5.5');
    await page.getByRole('button', { name: 'Remove UE 5.5' }).click();
    await expect(panel(page)).toBeHidden();
    await expect(page.locator('#home-rows')).toBeVisible();
    await expect(railLink(page, 'home')).toHaveClass(/\bis-active\b/);
    expect(search(page)).toBe('');
  });

  test('given the Plugins view, when its last chip is removed, then the panel stays with every resource', async ({ page }) => {
    await openHome(page);
    await railLink(page, 'plugins').click();
    await page.getByRole('button', { name: 'Remove Type plugins' }).click();
    await expect(panel(page)).toBeVisible();
    await expect(title(page)).toHaveText('Plugins');
    await expect(visibleTitles(page)).toHaveText([ORBIT, REM, LINTER, PENDING]);
    expect(search(page)).toBe('');
  });

  test('given the Plugins view, when Clear filters is pressed, then it becomes the Catalog view with nothing chosen', async ({ page }) => {
    await openHome(page);
    await railLink(page, 'plugins').click();
    await openFilters(page);
    await filterInput(page, 'catalog-filter-license', 'MIT').check();
    await page.locator('#catalog-sort-select').selectOption('name');
    await page.locator('#catalog-clear-filters-btn').click();

    await expect(title(page)).toHaveText('Catalog');
    await expect(dialog(page).locator('input[type="checkbox"]:checked')).toHaveCount(0);
    await expect(page.locator('#catalog-sort-select')).toHaveValue('updated');
    await expect(page.locator('#catalog-sort-dir-btn')).toHaveText('↓');
    await page.locator('#catalog-filter-done-btn').click();
    await expect(panel(page)).toBeVisible();
    await expect(visibleTitles(page)).toHaveText([ORBIT, REM, LINTER, PENDING]);
    await expect(railLink(page, 'plugins')).not.toHaveClass(/\bis-active\b/);
    await expect(railLink(page, 'home')).not.toHaveClass(/\bis-active\b/);
    await expect(filtersCount(page)).toBeHidden();
    expect(search(page)).toBe('');
  });

  test('given the Plugins view with more filters, when Clear all is pressed, then only the Plugins view filter remains', async ({ page }) => {
    await openHome(page);
    await railLink(page, 'plugins').click();
    await checkFilter(page, 'catalog-filter-license', 'Apache-2.0');
    await expect(visibleTitles(page)).toHaveText([ORBIT]);

    await page.locator('#catalog-inline-clear-btn').click();
    await expect(title(page)).toHaveText('Plugins');
    await expect(chips(page)).toHaveText(['Type: plugins']);
    await expect(visibleTitles(page)).toHaveText([ORBIT, REM, PENDING]);
    expect(search(page)).toBe('?categoryGroup=plugins');
  });

  test('given the Catalog view, when Clear all is pressed, then the homepage feed returns', async ({ page }) => {
    await openCatalog(page);
    await checkFilter(page, 'catalog-filter-license', 'MIT');
    await page.locator('#catalog-inline-clear-btn').click();
    await expect(panel(page)).toBeHidden();
    await expect(page.locator('#home-rows')).toBeVisible();
    await expect(dialog(page).locator('input[type="checkbox"]:checked')).toHaveCount(0);
    expect(search(page)).toBe('');
  });
});

test.describe('sort', () => {
  test('given the catalog, then the sort control shows Updated, newest first', async ({ page }) => {
    await openCatalog(page);
    await expect(page.locator('#catalog-sort-select')).toHaveValue('updated');
    await expect(page.locator('#catalog-sort-dir-btn')).toHaveText('↓');
    await expect(page.locator('#catalog-sort-dir-btn')).toHaveAttribute('aria-label', 'Sort descending');
  });

  test('when a sort field is chosen, then the cards reorder in its default direction and the address records it', async ({ page }) => {
    await openCatalog(page);
    await openFilters(page);
    await page.locator('#catalog-sort-select').selectOption('stars');
    await expect(visibleTitles(page)).toHaveText([ORBIT, LINTER, REM, PENDING]);
    expect(search(page)).toBe('?sort=stars&dir=desc');

    await page.locator('#catalog-sort-select').selectOption('name');
    await expect(visibleTitles(page)).toHaveText([LINTER, ORBIT, PENDING, REM]);
    await expect(page.locator('#catalog-sort-dir-btn')).toHaveText('↑');
    await expect(page.locator('#catalog-sort-dir-btn')).toHaveAttribute('aria-label', 'Sort ascending');
    expect(search(page)).toBe('?sort=name&dir=asc');
  });

  test('when the direction is toggled, then the order reverses and the address records it; back to the default drops it', async ({ page }) => {
    await openCatalog(page);
    await openFilters(page);
    const dir = page.locator('#catalog-sort-dir-btn');
    await page.locator('#catalog-sort-select').selectOption('stars');
    await dir.click();
    await expect(dir).toHaveText('↑');
    await expect(visibleTitles(page)).toHaveText([PENDING, REM, LINTER, ORBIT]);
    expect(search(page)).toBe('?sort=stars&dir=asc');

    await page.locator('#catalog-sort-select').selectOption('updated');
    await expect(dir).toHaveText('↓');
    expect(search(page)).toBe('');
    await dir.click();
    await expect(visibleTitles(page)).toHaveText([PENDING, LINTER, REM, ORBIT]);
    expect(search(page)).toBe('?sort=updated&dir=asc');
  });
});

test.describe('opening from an address', () => {
  test('given filters and sort in the address, then the panel opens with them applied and the address is left as it was', async ({ page }) => {
    await openHome(page, '?category=ability-system,camera&license=MIT&sort=stars&dir=asc');
    await expect(panel(page)).toBeVisible();
    await expect(page.locator('#home-rows')).toBeHidden();
    await expect(title(page)).toHaveText('Catalog');
    await expect(filterInput(page, 'catalog-filter-cat', 'ability-system')).toBeChecked();
    await expect(filterInput(page, 'catalog-filter-cat', 'camera')).toBeChecked();
    await expect(filterInput(page, 'catalog-filter-license', 'MIT')).toBeChecked();
    await expect(page.locator('#catalog-sort-select')).toHaveValue('stars');
    await expect(page.locator('#catalog-sort-dir-btn')).toHaveText('↑');
    await expect(visibleTitles(page)).toHaveText([PENDING, REM]);
    await expect(filtersCount(page)).toHaveText('3');
    await expect(chips(page)).toHaveText(['Category: ability-system', 'Category: camera', 'License: MIT']);
    expect(search(page)).toBe('?category=ability-system,camera&license=MIT&sort=stars&dir=asc');
  });

  test('given each filter group in the address, then each is applied', async ({ page }) => {
    await openHome(page, '?categoryGroup=plugins,tools-and-integrations&ue=5.5,5.3&moduleType=both&activeWithin=1yr&showArchived=1');
    await expect(filterInput(page, 'catalog-filter-group', 'plugins')).toBeChecked();
    await expect(filterInput(page, 'catalog-filter-group', 'tools-and-integrations')).toBeChecked();
    await expect(filterInput(page, 'catalog-filter-ue', '5.3')).toBeChecked();
    await expect(filterInput(page, 'catalog-filter-module', 'both')).toBeChecked();
    await expect(filterInput(page, 'catalog-filter-active', '1yr')).toBeChecked();
    await expect(page.locator('#catalog-filter-archived')).toBeChecked();
    await expect(title(page)).toHaveText('Catalog');
    await expect(visibleTitles(page)).toHaveText([ORBIT]);
  });

  test('given a sort but no direction, then the sort uses its default direction', async ({ page }) => {
    await openHome(page, '?sort=name');
    await expect(page.locator('#catalog-sort-select')).toHaveValue('name');
    await expect(page.locator('#catalog-sort-dir-btn')).toHaveText('↑');
    await expect(visibleTitles(page)).toHaveText([LINTER, ORBIT, PENDING, REM]);
  });

  test('given an unknown sort, an unknown direction or an unknown activity window, then the defaults apply', async ({ page }) => {
    await openHome(page, '?sort=bogus&dir=asc&activeWithin=2yr');
    await expect(panel(page)).toBeVisible();
    await expect(page.locator('#catalog-sort-select')).toHaveValue('updated');
    await expect(page.locator('#catalog-sort-dir-btn')).toHaveText('↓');
    await expect(dialog(page).locator('input[name="catalog-filter-active"][value=""]')).toBeChecked();
    await expect(visibleTitles(page)).toHaveText([ORBIT, REM, LINTER, PENDING]);

    await openHome(page, '?sort=stars&dir=sideways');
    await expect(page.locator('#catalog-sort-dir-btn')).toHaveText('↓');
    await expect(visibleTitles(page)).toHaveText([ORBIT, LINTER, REM, PENDING]);
  });

  test('given the Plugins address, then the Plugins view opens', async ({ page }) => {
    await openHome(page, '?categoryGroup=plugins');
    await expect(title(page)).toHaveText('Plugins');
    await expect(railLink(page, 'plugins')).toHaveClass(/\bis-active\b/);
    await expect(railLink(page, 'home')).not.toHaveClass(/\bis-active\b/);
    await expect(visibleTitles(page)).toHaveText([ORBIT, REM, PENDING]);
  });

  test('given the Resources address, in any order, then the Resources view opens', async ({ page }) => {
    await openHome(page, `?categoryGroup=${[...RESOURCE_GROUPS].reverse().join(',')}`);
    await expect(title(page)).toHaveText('Resources');
    await expect(railLink(page, 'resources')).toHaveClass(/\bis-active\b/);
  });

  test('given a search in the address, then the search bar opens with it and the panel shows Search Results', async ({ page }) => {
    await openHome(page, '?q=Orbit');
    await expect(page.locator('#header-search-bar')).toBeVisible();
    await expect(page.locator('#header-search-input')).toHaveValue('Orbit');
    await expect(page.locator('#search-toggle-btn')).toHaveAttribute('aria-expanded', 'true');
    await expect(title(page)).toHaveText('Search Results');
    await expect(page.locator('#catalog-active-search-chip')).toBeVisible();
    await expect(page.locator('#catalog-active-search-text')).toHaveText('Orbit');
    await expect(visibleTitles(page)).toHaveText([ORBIT]);
    await expect(railLink(page, 'home')).not.toHaveClass(/\bis-active\b/);
  });

  test('given an address with no catalog keys, then the homepage feed shows', async ({ page }) => {
    await openHome(page, '?utm_source=x');
    await expect(panel(page)).toBeHidden();
    await expect(page.locator('#home-rows')).toBeVisible();
    expect(search(page)).toBe('?utm_source=x');
  });

  test('given a search and sort in the address, when members merge, then the search is re-run without rewriting the address', async ({ page }) => {
    const member: CommunityMemberEntry = {
      did: 'did:plc:newbee',
      handle: 'zanzibee.bsky.social',
      displayName: 'Zanzi Bee',
      bio: null,
      avatarUrl: null,
      bannerUrl: null,
      websiteUrl: null,
      ueVersions: [],
      platforms: [],
      githubLogin: null,
      isMaintainer: false,
      updatedAt: null,
    };
    await page.route('https://public.api.bsky.app/**', (route) => route.fulfill({ status: 404, json: {} }));
    await openHome(page, '?q=zanzibee&sort=updated&dir=desc', { 'GET /api/members': () => ({ json: { members: [member] } }) });
    const card = page.locator('#maintainer-grid .maintainer-card').filter({ hasText: 'Zanzi Bee' });
    await expect(card).toBeVisible();
    await expect(page.locator('#maintainer-results-heading')).toHaveText('Maintainers & Members (1)');
    expect(search(page)).toBe('?q=zanzibee&sort=updated&dir=desc');
  });
});

test.describe('search', () => {
  async function typeSearch(page: Page, text: string) {
    if (!(await page.locator('#header-search-bar').isVisible())) await page.locator('#search-toggle-btn').click();
    await page.locator('#header-search-input').fill(text);
  }

  test('given the homepage, when a search is typed, then the panel shows Search Results and the address records the search', async ({ page }) => {
    await openHome(page);
    await typeSearch(page, '  OrbitCamera ');
    await expect(panel(page)).toBeVisible();
    await expect(title(page)).toHaveText('Search Results');
    await expect(visibleTitles(page)).toHaveText([ORBIT]);
    await expect(count(page)).toHaveText('1 resource');
    await expect(page.locator('#catalog-active-search-text')).toHaveText('OrbitCamera');
    await expect(page.locator('#maintainer-results')).toBeHidden();
    await expect(page.locator('#catalog-resources-heading')).toBeHidden();
    expect(search(page)).toBe('?q=OrbitCamera');
  });

  test('given a search, when it is emptied, then the homepage feed returns', async ({ page }) => {
    await openHome(page);
    await typeSearch(page, 'orbit');
    await expect(panel(page)).toBeVisible();
    await typeSearch(page, '');
    await expect(panel(page)).toBeHidden();
    await expect(page.locator('#home-rows')).toBeVisible();
    expect(search(page)).toBe('');
  });

  test('given the Plugins view, when a search is typed and emptied, then the Plugins view stays', async ({ page }) => {
    await openHome(page);
    await railLink(page, 'plugins').click();
    await typeSearch(page, 'remability');
    await expect(title(page)).toHaveText('Plugins');
    await expect(visibleTitles(page)).toHaveText([REM]);
    expect(search(page)).toBe('?q=remability&categoryGroup=plugins');
    await typeSearch(page, '');
    await expect(visibleTitles(page)).toHaveText([ORBIT, REM, PENDING]);
    expect(search(page)).toBe('?categoryGroup=plugins');
  });

  test('given a search with filters, when the search is emptied, then the panel stays with the filters', async ({ page }) => {
    await openHome(page);
    await typeSearch(page, 'fixture');
    await checkFilter(page, 'catalog-filter-license', 'MIT');
    await typeSearch(page, '');
    await expect(panel(page)).toBeVisible();
    await expect(title(page)).toHaveText('Search Results');
    await expect(visibleTitles(page)).toHaveText([REM, LINTER, PENDING]);
    expect(search(page)).toBe('?license=MIT');
  });

  test('given a search alone, when its chip is cleared, then the homepage feed returns', async ({ page }) => {
    await openHome(page, '?q=orbit');
    await page.getByRole('button', { name: 'Clear search' }).click();
    await expect(panel(page)).toBeHidden();
    await expect(page.locator('#header-search-input')).toHaveValue('');
    expect(search(page)).toBe('');
  });

  test('given a search with a filter, when its chip is cleared, then the filter stays', async ({ page }) => {
    await openHome(page, '?q=orbit&license=Apache-2.0');
    await page.getByRole('button', { name: 'Clear search' }).click();
    await expect(panel(page)).toBeVisible();
    await expect(page.locator('#catalog-active-search-chip')).toBeHidden();
    await expect(visibleTitles(page)).toHaveText([ORBIT]);
    expect(search(page)).toBe('?license=Apache-2.0');
  });

  test('when a search matches maintainers, then they show with their count, the resources get a heading and the count totals every result', async ({ page }) => {
    await openHome(page, '?q=fixture');
    const maintainers = page.locator('#maintainer-grid .maintainer-card:visible');
    await expect(page.locator('#maintainer-results')).toBeVisible();
    const owners = await maintainers.evaluateAll((cards) => cards.map((c) => (c as HTMLElement).dataset.owner));
    expect(owners.length).toBeGreaterThan(0);
    expect(owners.every((o) => (o ?? '').includes('fixture'))).toBe(true);
    await expect(page.locator('#maintainer-results-heading')).toHaveText(`Maintainers & Members (${owners.length})`);

    const resources = await visibleTitles(page).count();
    const news = await page.locator('#news-results .news-search-card:visible').count();
    expect(resources).toBeGreaterThan(0);
    await expect(page.locator('#catalog-resources-heading')).toBeVisible();
    await expect(page.locator('#catalog-resources-heading')).toHaveText(`Plugins & Resources (${resources})`);
    const total = resources + owners.length + news;
    await expect(count(page)).toHaveText(`${total} result${total === 1 ? '' : 's'}`);
  });

  test('when a search matches a maintainer but no resource, then the empty message stays hidden and there is no resources heading', async ({ page }) => {
    await openHome(page, '?q=fixturecontributor&ue=4.26');
    await expect(visibleTitles(page)).toHaveCount(0);
    await expect(page.locator('#maintainer-results')).toBeVisible();
    await expect(page.locator('#catalog-empty')).toBeHidden();
    await expect(page.locator('#catalog-resources-heading')).toBeHidden();
  });
});

test.describe('card links in the panel', () => {
  test('when a card badge is pressed, then its filter is checked in place instead of leaving', async ({ page }) => {
    await openCatalog(page);
    const orbit = page.locator('#home-catalog-grid .card').filter({ has: page.locator('.card-title', { hasText: ORBIT }) });
    await orbit.locator('.badge-link[data-filter-key="license"]').click();
    await expect(filterInput(page, 'catalog-filter-license', 'Apache-2.0')).toBeChecked();
    await expect(visibleTitles(page)).toHaveText([ORBIT]);
    expect(search(page)).toBe('?license=Apache-2.0');

    await orbit.locator('.badge-link[data-filter-key="ue"][data-filter-val="5.4"]').click();
    expect(search(page)).toBe('?ue=5.4&license=Apache-2.0');
  });

  test('when an activity badge is pressed, then that activity window is chosen', async ({ page }) => {
    await openCatalog(page);
    const badge = page.locator('#home-catalog-grid .card:visible .badge-link[data-filter-key="activeWithin"]').first();
    const window = await badge.getAttribute('data-filter-val');
    await badge.click();
    await expect(filterInput(page, 'catalog-filter-active', window ?? '')).toBeChecked();
    expect(search(page)).toBe(`?activeWithin=${window}`);
  });

  test('when a maintainer avatar is pressed, then the search opens filled with the owner', async ({ page }) => {
    await openCatalog(page);
    const orbit = page.locator('#home-catalog-grid .card').filter({ has: page.locator('.card-title', { hasText: ORBIT }) });
    await orbit.locator('.card-avatar-hang').click();
    await expect(page.locator('#header-search-bar')).toBeVisible();
    await expect(page.locator('#header-search-input')).toHaveValue('fixture-cams');
    await expect(page.locator('#search-toggle-btn')).toHaveAttribute('aria-expanded', 'true');
    await expect(visibleTitles(page)).toHaveText([ORBIT]);
    expect(search(page)).toBe('?q=fixture-cams');
    expect(new URL(page.url()).pathname).toBe(base);
  });
});
