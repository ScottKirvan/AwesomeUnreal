import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { CatalogOutput } from '../src/lib/types.js';
import { startStaticServer, type StaticServer } from './staticServer.js';

// The build CI makes from the committed fixture catalog (worker/test/fixtures/app-public).
const distDir = fileURLToPath(new URL('../dist', import.meta.url));
const { scope: base } = JSON.parse(readFileSync(path.join(distDir, 'manifest.webmanifest'), 'utf8')) as { scope: string };
const catalog = JSON.parse(readFileSync(path.join(distDir, 'catalog.json'), 'utf8')) as CatalogOutput;

const REM = 'remremremre-remabilityutility-1fd781';
const PENDING = 'example-org-pendingtoolkit-0b8b0f';
const ORBIT = 'fixture-cams-orbitcamerakit-d3a17a';
const LINTER = 'fixture-tools-blueprintlinter-d99918';
const LEGACY = 'fixture-fx-legacyweatherfx-5ed0c2';
const UNARCHIVED = [REM, PENDING, ORBIT, LINTER];

let site: StaticServer;

test.beforeAll(async () => {
  expect(
    catalog.resources.map((r) => r.id).sort(),
    'the build is not from the fixture catalog; copy worker/test/fixtures/app-public into public/ and build',
  ).toEqual([...UNARCHIVED, LEGACY].sort());
  site = await startStaticServer({ distDir, base, dynamicPaths: [] });
});

test.afterAll(async () => {
  await site.close();
});

test.use({ viewport: { width: 1280, height: 900 } });

const explorer = (search = '') => `${site.origin}${base}explore/${search}`;

async function shownIds(page: Page): Promise<string[]> {
  const ids = await page.locator('#card-grid .card').evaluateAll((cards) =>
    cards
      .filter((card) => !(card as HTMLElement).hidden)
      .map((card) => /\/resources\/([^/]+)\/$/.exec(card.querySelector('a.card-title')?.getAttribute('href') ?? '')?.[1] ?? ''),
  );
  return ids.sort();
}

async function expectShown(page: Page, ids: string[]): Promise<void> {
  await expect.poll(() => shownIds(page)).toEqual([...ids].sort());
}

function search(page: Page): URLSearchParams {
  return new URL(page.url()).searchParams;
}

async function openGroup(page: Page, selector: string): Promise<void> {
  const group = page.locator(selector);
  if (!(await group.evaluate((el) => (el as HTMLDetailsElement).open))) {
    await group.locator(':scope > summary').click();
  }
}

async function check(page: Page, groupSelector: string, name: string, value: string): Promise<void> {
  await openGroup(page, groupSelector);
  await page.locator(`${groupSelector} input[name="${name}"][value="${value}"]`).check();
}

test('given no query or filters, then every resource but the archived one is shown', async ({ page }) => {
  await page.goto(explorer());
  await expectShown(page, UNARCHIVED);
  await expect(page.locator('#result-count')).toHaveText('4 resources');
  await expect(page.locator('#active-search-chip')).toBeHidden();
});

test.describe('search', () => {
  test('given ?q= in the URL, then only the matching resources are shown and the search chip shows the query', async ({
    page,
  }) => {
    await page.goto(explorer('?q=orbit'));
    await expectShown(page, [ORBIT]);
    await expect(page.locator('#active-search-chip')).toBeVisible();
    await expect(page.locator('#active-search-text')).toHaveText('orbit');
    await expect(page.locator('#header-search-input')).toHaveValue('orbit');
  });

  test('given a query, when the search chip is cleared, then the full set comes back and the URL has no query', async ({
    page,
  }) => {
    await page.goto(explorer('?q=orbit'));
    await expectShown(page, [ORBIT]);
    await page.locator('#clear-search-btn').click();
    await expectShown(page, UNARCHIVED);
    await expect(page.locator('#active-search-chip')).toBeHidden();
    expect(search(page).has('q')).toBe(false);
  });

  test('when a query is typed into the header search, then the cards narrow as it is typed and the URL records it', async ({
    page,
  }) => {
    await page.goto(explorer());
    await page.locator('#search-toggle-btn').click();
    await page.locator('#header-search-input').fill('static-analysis');
    await expectShown(page, [LINTER]);
    await expect(page.locator('#active-search-text')).toHaveText('static-analysis');
    expect(search(page).get('q')).toBe('static-analysis');

    await page.reload();
    await expectShown(page, [LINTER]);
  });

  test('given a query that matches only an archived resource, then nothing is shown and the empty state says so', async ({
    page,
  }) => {
    await page.goto(explorer('?q=weather'));
    await expectShown(page, []);
    await expect(page.locator('#empty-state')).toBeVisible();
  });
});

interface FilterCase {
  group: string;
  groupSelector: string;
  input: string;
  value: string;
  param: string;
  shown: string[];
}

const filterCases: FilterCase[] = [
  {
    group: 'Resource Type',
    groupSelector: 'details[data-filter-group="group"]',
    input: 'filter-group',
    value: 'tools-and-integrations',
    param: 'categoryGroup',
    shown: [LINTER],
  },
  {
    group: 'Resource Type',
    groupSelector: 'details[data-filter-group="group"]',
    input: 'filter-group',
    value: 'plugins',
    param: 'categoryGroup',
    shown: [REM, PENDING, ORBIT],
  },
  {
    group: 'category',
    groupSelector: 'details[data-group-id="plugins"]',
    input: 'filter-cat',
    value: 'camera',
    param: 'category',
    shown: [ORBIT],
  },
  {
    group: 'category',
    groupSelector: 'details[data-group-id="plugins"]',
    input: 'filter-cat',
    value: 'ability-system',
    param: 'category',
    shown: [REM, PENDING],
  },
  {
    group: 'UE Version',
    groupSelector: 'details[data-filter-group="ue"]',
    input: 'filter-ue',
    value: '5.4',
    param: 'ue',
    shown: [ORBIT],
  },
  {
    group: 'UE Version (older versions)',
    groupSelector: 'details.older-ue-group',
    input: 'filter-ue',
    value: '5.3',
    param: 'ue',
    shown: [LINTER],
  },
  {
    group: 'Module Scope',
    groupSelector: 'details[data-filter-group="module"]',
    input: 'filter-module',
    value: 'editor',
    param: 'moduleType',
    shown: [LINTER],
  },
  {
    group: 'Module Scope',
    groupSelector: 'details[data-filter-group="module"]',
    input: 'filter-module',
    value: 'runtime',
    param: 'moduleType',
    shown: [REM],
  },
  {
    group: 'License',
    groupSelector: 'details[data-filter-group="license"]',
    input: 'filter-license',
    value: 'Apache-2.0',
    param: 'license',
    shown: [ORBIT],
  },
  {
    group: 'License',
    groupSelector: 'details[data-filter-group="license"]',
    input: 'filter-license',
    value: 'MIT',
    param: 'license',
    shown: [REM, PENDING, LINTER],
  },
];

test.describe('filters', () => {
  for (const c of filterCases) {
    test(`when ${c.group} ${c.value} is checked, then only its resources are shown, the URL records it and a reload keeps it`, async ({
      page,
    }) => {
      await page.goto(explorer());
      if (c.groupSelector === 'details.older-ue-group') await openGroup(page, 'details[data-filter-group="ue"]');
      await check(page, c.groupSelector, c.input, c.value);
      await expectShown(page, c.shown);
      expect(search(page).get(c.param)).toBe(c.value);

      await page.reload();
      await expectShown(page, c.shown);
      await expect(page.locator(`input[name="${c.input}"][value="${c.value}"]`)).toBeChecked();
    });
  }

  test('when two values of one group are checked, then resources matching either are shown', async ({ page }) => {
    await page.goto(explorer());
    await check(page, 'details[data-filter-group="ue"]', 'filter-ue', '5.4');
    await check(page, 'details[data-filter-group="ue"]', 'filter-ue', '4.27');
    await expectShown(page, [ORBIT, LINTER]);
    expect(search(page).get('ue')?.split(',').sort()).toEqual(['4.27', '5.4']);
  });

  test('when filters from two groups are checked, then only resources matching both are shown', async ({ page }) => {
    await page.goto(explorer());
    await check(page, 'details[data-filter-group="group"]', 'filter-group', 'plugins');
    await check(page, 'details[data-filter-group="license"]', 'filter-license', 'MIT');
    await expectShown(page, [REM, PENDING]);
  });

  test.describe('UE version presets and the No version tag checkbox', () => {
    const ueGroup = 'details[data-filter-group="ue"]';

    test('the No version tag checkbox is the last row of the version list, below the older versions', async ({ page }) => {
      await page.goto(explorer());
      await openGroup(page, ueGroup);
      const rows = page.locator('#ue-filter-list > li');
      await expect(rows.last().locator('input[name="filter-ue"][value="untagged"]')).toHaveCount(1);
      await expect(rows.nth(-2).locator('.older-ue-group')).toHaveCount(1);
    });

    test('the fixture build counts 5.5, 5.4 and 4.27 as the current versions', async ({ page }) => {
      await page.goto(explorer());
      await expect(page.locator('#ue-preset-current')).toHaveAttribute('data-versions', '5.5,5.4,4.27');
    });

    test('when Current versions is chosen, then only resources tagged with a current version are shown, the URL records it and a reload keeps it', async ({
      page,
    }) => {
      await page.goto(explorer());
      await openGroup(page, ueGroup);
      await page.locator('#ue-preset-current').click();
      await expectShown(page, [ORBIT, LINTER]);
      expect(search(page).get('ue')?.split(',').sort()).toEqual(['4.27', '5.4', '5.5']);
      await expect(page.locator('#ue-preset-current')).toHaveClass(/is-active/);

      await page.reload();
      await expectShown(page, [ORBIT, LINTER]);
      await expect(page.locator('#ue-preset-current')).toHaveClass(/is-active/);
    });

    test('given Current versions, when its chips are removed, then the full set comes back', async ({ page }) => {
      await page.goto(explorer('?ue=5.5,5.4,4.27'));
      await expectShown(page, [ORBIT, LINTER]);
      for (const v of ['5.5', '5.4', '4.27']) {
        await page.getByRole('button', { name: `Remove UE ${v}` }).click();
      }
      await expectShown(page, UNARCHIVED);
      expect(search(page).has('ue')).toBe(false);
      await expect(page.locator('#ue-preset-current')).not.toHaveClass(/is-active/);
    });

    test('when All versions is chosen, then every resource is shown, including the one with no version tag, and a reload keeps it', async ({
      page,
    }) => {
      await page.goto(explorer());
      await openGroup(page, ueGroup);
      await page.locator('#ue-preset-all').click();
      await expectShown(page, UNARCHIVED);
      await expect(page.locator('input[name="filter-ue"][value="untagged"]')).toBeChecked();
      expect(search(page).get('ue')?.split(',')).toContain('untagged');
      await expect(page.locator('#ue-preset-all')).toHaveClass(/is-active/);

      await page.reload();
      await expectShown(page, UNARCHIVED);
      await expect(page.locator('#ue-preset-all')).toHaveClass(/is-active/);
    });

    test('when No version tag is checked, then only resources without a version tag are shown, its chip says so and a reload keeps it', async ({
      page,
    }) => {
      await page.goto(explorer());
      await check(page, ueGroup, 'filter-ue', 'untagged');
      await expectShown(page, [PENDING]);
      expect(search(page).get('ue')).toBe('untagged');
      await expect(page.locator('#active-filter-chips')).toContainText('No version tag');

      await page.reload();
      await expectShown(page, [PENDING]);
      await expect(page.locator('input[name="filter-ue"][value="untagged"]')).toBeChecked();

      await page.getByRole('button', { name: 'Remove UE No version tag' }).click();
      await expectShown(page, UNARCHIVED);
      expect(search(page).has('ue')).toBe(false);
    });

    test('when No version tag and 5.4 are checked, then resources matching either are shown', async ({ page }) => {
      await page.goto(explorer());
      await check(page, ueGroup, 'filter-ue', 'untagged');
      await check(page, ueGroup, 'filter-ue', '5.4');
      await expectShown(page, [ORBIT, PENDING]);
      expect(search(page).get('ue')?.split(',').sort()).toEqual(['5.4', 'untagged']);
    });

    test('given All versions is active, when it is chosen again, then every version checkbox is cleared, the URL and chips drop them and a reload keeps that', async ({
      page,
    }) => {
      await page.goto(explorer());
      await openGroup(page, ueGroup);
      await page.locator('#ue-preset-all').click();
      await expect(page.locator('#ue-preset-all')).toHaveClass(/is-active/);
      await expect(page.locator('#active-filter-chips')).toContainText('No version tag');

      await page.locator('#ue-preset-all').click();
      await expectShown(page, UNARCHIVED);
      await expect(page.locator('input[name="filter-ue"]:checked')).toHaveCount(0);
      expect(search(page).has('ue')).toBe(false);
      await expect(page.locator('#active-filter-chips')).toBeHidden();
      await expect(page.locator('#ue-preset-all')).not.toHaveClass(/is-active/);

      await page.reload();
      await expectShown(page, UNARCHIVED);
      await expect(page.locator('input[name="filter-ue"]:checked')).toHaveCount(0);
      await expect(page.locator('#ue-preset-all')).not.toHaveClass(/is-active/);
    });

    test('there is no No versions preset', async ({ page }) => {
      await page.goto(explorer());
      await expect(page.locator('#ue-preset-none')).toHaveCount(0);
    });

    test('given an old URL with ueNone=1, then it is ignored and the other filters still apply', async ({ page }) => {
      const errors: Error[] = [];
      page.on('pageerror', (e) => errors.push(e));
      await page.goto(explorer('?ueNone=1'));
      await expectShown(page, UNARCHIVED);
      await expect(page.locator('#active-filter-chips')).toBeHidden();
      expect(search(page).has('ueNone')).toBe(false);

      await page.goto(explorer('?ueNone=1&ue=5.4'));
      await expectShown(page, [ORBIT]);
      await expect(page.locator('input[name="filter-ue"][value="5.4"]')).toBeChecked();
      expect(errors).toEqual([]);
    });

    for (const preset of ['current', 'all']) {
      test(`given the ${preset} preset, when Clear is chosen, then the version filter is reset`, async ({ page }) => {
        await page.goto(explorer());
        await openGroup(page, ueGroup);
        await page.locator(`#ue-preset-${preset}`).click();
        await page.locator('#clear-filters-btn').click();
        await expectShown(page, UNARCHIVED);
        expect(new URL(page.url()).search).toBe('');
        await expect(page.locator('#ue-filter-list .is-active')).toHaveCount(0);
        await expect(page.locator('#active-filter-chips')).toBeHidden();
      });
    }
  });

  test('when Show archived is checked, then the archived resource is shown too, the URL records it and a reload keeps it', async ({
    page,
  }) => {
    await page.goto(explorer());
    await openGroup(page, 'details[data-filter-group="status"]');
    await page.locator('#filter-show-archived').check();
    await expectShown(page, [...UNARCHIVED, LEGACY]);
    expect(search(page).get('showArchived')).toBe('1');

    await page.reload();
    await expectShown(page, [...UNARCHIVED, LEGACY]);
    await expect(page.locator('#filter-show-archived')).toBeChecked();
  });

  test("when a filter's chip is removed, then that filter is unchecked and the full set comes back", async ({ page }) => {
    await page.goto(explorer('?license=Apache-2.0'));
    await expectShown(page, [ORBIT]);
    await page.getByRole('button', { name: 'Remove License Apache-2.0' }).click();
    await expectShown(page, UNARCHIVED);
    await expect(page.locator('input[name="filter-license"][value="Apache-2.0"]')).not.toBeChecked();
    expect(search(page).has('license')).toBe(false);
  });

  test("when a card's licence badge is clicked, then the catalog is filtered to that licence", async ({ page }) => {
    await page.goto(explorer());
    await page
      .locator(`#card-grid .card:has(a.card-title[href$="/resources/${ORBIT}/"]) a.badge-link[data-filter-key="license"]`)
      .click();
    await expectShown(page, [ORBIT]);
    expect(search(page).get('license')).toBe('Apache-2.0');
  });

  test('given a query and filters from every group, when Clear is chosen, then everything is reset', async ({ page }) => {
    await page.goto(
      explorer('?q=orbit&categoryGroup=plugins&category=camera&ue=5.4&moduleType=both&license=Apache-2.0&showArchived=1'),
    );
    await expectShown(page, [ORBIT]);
    await page.locator('#clear-filters-btn').click();
    await expectShown(page, UNARCHIVED);
    expect(new URL(page.url()).search).toBe('');
    await expect(page.locator('#category-list input[type="checkbox"]:checked')).toHaveCount(0);
    await expect(page.locator('#active-search-chip')).toBeHidden();
    await expect(page.locator('#active-filter-chips')).toBeHidden();
  });
});
