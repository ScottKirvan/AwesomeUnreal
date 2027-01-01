import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import type { MeResponse } from '../src/lib/authLoginUi.js';
import type { CatalogOutput } from '../src/lib/types.js';
import { expect, test, type Page } from './pageErrors.js';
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

// Five plugins, their five owners and one non-bot contributor who isn't an owner: 11 stars.
// Five "maintains" links plus FixtureContributor's links to RemAbilityUtility and
// OrbitCameraKit: 7 links.
const ALL_STATS = '11 active · 7 links';

// The recency buckets count from the page's clock, so it is pinned a few weeks after the
// fixture's last pushes: OrbitCameraKit is active, RemAbilityUtility and BlueprintLinter
// recent, LegacyWeatherFX and PendingToolkit (no push date) dormant.
const NOW = new Date('2027-01-01T00:00:00Z');

let site: StaticServer;

test.beforeAll(async () => {
  expect(
    catalog.resources.map((r) => r.id).sort(),
    'the build is not from the fixture catalog; copy worker/test/fixtures/app-public into public/ and build',
  ).toEqual([REM, PENDING, ORBIT, LINTER, LEGACY].sort());
  site = await startStaticServer({ distDir, base, dynamicPaths: [] });
});

test.afterAll(async () => {
  await site.close();
});

const networkUrl = () => `${site.origin}${base}network/`;

async function openNetwork(page: Page): Promise<void> {
  await page.clock.install({ time: NOW });
  await page.goto(networkUrl());
  await expect(page.locator('#galaxy-stats')).toHaveText(ALL_STATS);
}

/** Opens the page with the clock stopped, so the stars hold still and only move when a test advances time. */
async function openNetworkFrozen(page: Page): Promise<void> {
  await page.clock.install({ time: NOW });
  await page.clock.pauseAt(new Date(NOW.getTime() + 1000));
  await page.goto(networkUrl());
  await page.clock.runFor(3000);
  await expect(page.locator('#galaxy-stats')).toHaveText(ALL_STATS);
}

interface Blob {
  x: number;
  y: number;
}

/**
 * The background starfield is grey; graph stars are drawn in their family's colour. Returns the
 * centres of the coloured blobs on the canvas, i.e. the stars of nodes that are drawn in colour.
 */
async function colouredBlobs(page: Page): Promise<Blob[]> {
  return page.evaluate(() => {
    const canvas = document.getElementById('galaxy-canvas') as HTMLCanvasElement;
    const scale = canvas.width / canvas.getBoundingClientRect().width;
    const { data, width, height } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    const blobs: Array<{ sx: number; sy: number; n: number }> = [];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const max = Math.max(data[i], data[i + 1], data[i + 2]);
        const min = Math.min(data[i], data[i + 1], data[i + 2]);
        if (max <= 150 || max - min <= 80) continue;
        const near = blobs.find((b) => Math.hypot(b.sx / b.n - x, b.sy / b.n - y) < 6 * scale);
        if (near) {
          near.sx += x;
          near.sy += y;
          near.n += 1;
        } else {
          blobs.push({ sx: x, sy: y, n: 1 });
        }
      }
    }
    return blobs.map((b) => ({ x: b.sx / b.n / scale, y: b.sy / b.n / scale }));
  });
}

function spanX(blobs: Blob[]): number {
  const xs = blobs.map((b) => b.x);
  return Math.max(...xs) - Math.min(...xs);
}

/** Hovers coloured stars until one shows the tooltip, and returns where it was. */
async function hoverSomeStar(page: Page): Promise<Blob> {
  const tooltip = page.locator('#galaxy-tooltip');
  for (const blob of await colouredBlobs(page)) {
    const onCanvas = await page.evaluate(
      ({ x, y }) => document.elementFromPoint(x, y)?.id === 'galaxy-canvas',
      blob,
    );
    if (!onCanvas) continue;
    await page.mouse.move(blob.x, blob.y);
    if (await tooltip.isVisible()) return blob;
  }
  throw new Error('no coloured star on the canvas answered a hover');
}

async function checkFilter(page: Page, name: string, value: string): Promise<void> {
  const box = page.locator(`input[name="${name}"][value="${value}"]`);
  const group = page.locator('#galaxy-filters > details.tree-group').filter({ has: box });
  if (!(await group.evaluate((el) => (el as HTMLDetailsElement).open))) {
    await group.locator(':scope > summary').click();
  }
  const nested = group.locator('details.tree-group').filter({ has: box });
  if ((await nested.count()) > 0 && !(await nested.evaluate((el) => (el as HTMLDetailsElement).open))) {
    await nested.locator(':scope > summary').click();
  }
  await box.check();
}

async function copiedSnapshot(page: Page): Promise<{
  camera: { mode: string; zoom: number };
  visuals: { colorBy: string };
  filters: Record<string, unknown>;
}> {
  if (await page.locator('#galaxy-visuals-hud').isHidden()) await page.click('#toggle-visuals-btn');
  await page.evaluate(() => navigator.clipboard.writeText(''));
  await page.click('#v-copy-btn');
  let text = '';
  await expect.poll(async () => (text = await page.evaluate(() => navigator.clipboard.readText()))).not.toBe('');
  return JSON.parse(text);
}

test.describe('the graph', () => {
  test('given the fixture catalog, when the Network page opens, then the stats count its stars and links', async ({
    page,
  }) => {
    await openNetwork(page);
    await expect(page).toHaveTitle('Au Universe · Awesome Unreal');
    await expect(page.locator('#galaxy-stats')).toHaveText(ALL_STATS);
  });

  test('given the Network page, when it has drawn, then the canvas shows the graph stars in colour', async ({ page }) => {
    await openNetwork(page);
    await expect.poll(async () => (await colouredBlobs(page)).length).toBeGreaterThanOrEqual(5);
  });

  test('given the Network page, when every plugin is filtered out with "No versions", then no star is drawn in colour', async ({
    page,
  }) => {
    await openNetwork(page);
    await page.click('#g-ue-none');
    await expect(page.locator('#galaxy-stats')).toHaveText('0 active · 0 links');
    await expect.poll(async () => (await colouredBlobs(page)).length).toBe(0);
  });
});

test.describe('filter lists', () => {
  test('given the fixture catalog, when the filters render, then the category groups are named with their resource counts', async ({
    page,
  }) => {
    await openNetwork(page);
    const groups = page.locator('#galaxy-filters > details.tree-group').filter({ has: page.locator('input[name="filter-cat"]') });
    await expect(groups.locator(':scope > summary .tree-label > span:not(.chevron)')).toHaveText(['Plugins', 'Tools and Integrations']);
    await expect(groups.locator(':scope > summary .pill-count')).toHaveText(['4', '1']);
  });

  test('given the fixture catalog, when the filters render, then each category lists its resource count', async ({ page }) => {
    await openNetwork(page);
    const rows = page.locator('input[name="filter-cat"]').locator('xpath=..');
    await expect(rows).toHaveText([/Ability System\s*2/, /Camera\s*1/, /Effects\s*1/, /Build Tools and CI\s*1/]);
  });

  test('given the fixture catalog, when the filters render, then UE versions split into current and older with counts', async ({
    page,
  }) => {
    await openNetwork(page);
    const versions = await page
      .locator('input[name="filter-ue"]')
      .evaluateAll((els) =>
        els.map((el) => [
          (el as HTMLInputElement).value,
          el.closest('details.tree-group')?.querySelector(':scope > summary')?.textContent?.includes('older') ?? false,
          el.parentElement?.querySelector('.pill-count')?.textContent ?? null,
        ]),
      );
    expect(versions).toEqual([
      ['5.5', false, '1'],
      ['5.4', false, '1'],
      ['4.27', false, '1'],
      ['5.3', true, '1'],
      ['UE5', true, '1'],
      ['4.26', true, '1'],
      ['__none__', false, null],
    ]);
    await expect(page.locator('#galaxy-ue-list').locator('xpath=../summary').locator('.pill-count')).toHaveText('6');
  });

  test('given the fixture catalog, when the filters render, then module scopes and licences carry their counts', async ({
    page,
  }) => {
    await openNetwork(page);
    const counted = (name: string) =>
      page
        .locator(`input[name="${name}"]`)
        .evaluateAll((els) => els.map((el) => [(el as HTMLInputElement).value, el.parentElement?.querySelector('.pill-count')?.textContent]));
    expect(await counted('filter-module')).toEqual([
      ['runtime', '1'],
      ['editor', '1'],
      ['both', '1'],
    ]);
    expect(await counted('filter-license')).toEqual([
      ['Apache-2.0', '1'],
      ['MIT', '3'],
    ]);
  });

  test('given the fixture graph, where FixtureContributor joins the RemAbilityUtility and OrbitCameraKit families, when it loads, then it lists five Louvain clusters covering every star', async ({
    page,
  }) => {
    await openNetwork(page);
    await expect(page.locator('#cluster-filter-count')).toHaveText('5');
    const sizes = await page
      .locator('#galaxy-cluster-list input[name="filter-cluster"]')
      .evaluateAll((els) => els.map((el) => Number(el.parentElement?.querySelector('.pill-count')?.textContent)));
    expect(sizes.sort()).toEqual([2, 2, 2, 2, 3]);
  });
});

test.describe('search and filters', () => {
  test('given the Network page, when a plugin name is searched, then only it, its owner and its contributor stay active', async ({
    page,
  }) => {
    await openNetwork(page);
    await page.fill('#galaxy-search', 'orbit');
    await expect(page.locator('#galaxy-stats')).toHaveText('3 active · 2 links');
  });

  test('given the Network page, when a contributor is searched, then they and the two plugins they contribute to stay active', async ({
    page,
  }) => {
    await openNetwork(page);
    await page.fill('#galaxy-search', 'FixtureContributor');
    await expect(page.locator('#galaxy-stats')).toHaveText('3 active · 2 links');
  });

  test('given a search with no match, when Clear is pressed, then every star is active again', async ({ page }) => {
    await openNetwork(page);
    await page.fill('#galaxy-search', 'no-such-thing');
    await expect(page.locator('#galaxy-stats')).toHaveText('0 active · 0 links');
    await page.click('#galaxy-clear-btn');
    await expect(page.locator('#galaxy-search')).toHaveValue('');
    await expect(page.locator('#galaxy-stats')).toHaveText(ALL_STATS);
  });

  test('given the Network page, when Include Archived is unticked, then the archived plugin and its owner drop out', async ({
    page,
  }) => {
    await openNetwork(page);
    await page.locator('#galaxy-filters > details.tree-group', { hasText: 'Misc' }).locator(':scope > summary').click();
    await page.uncheck('#galaxy-show-archived');
    await expect(page.locator('#galaxy-stats')).toHaveText('9 active · 6 links');
  });

  for (const { label, name, value, stats } of [
    { label: 'the Camera category', name: 'filter-cat', value: 'camera', stats: '3 active · 2 links' },
    { label: 'UE 5.4', name: 'filter-ue', value: '5.4', stats: '3 active · 2 links' },
    { label: 'the older UE 4.26', name: 'filter-ue', value: '4.26', stats: '2 active · 1 links' },
    { label: 'No UE Version', name: 'filter-ue', value: '__none__', stats: '2 active · 1 links' },
    { label: 'the Editor module scope', name: 'filter-module', value: 'editor', stats: '2 active · 1 links' },
    { label: 'the MIT licence', name: 'filter-license', value: 'MIT', stats: '7 active · 4 links' },
    { label: 'Plugin (.uplugin)', name: 'filter-role', value: 'plugin-uplugin', stats: '2 active · 0 links' },
    { label: 'Maintainer', name: 'filter-role', value: 'maintainer', stats: '5 active · 0 links' },
    { label: 'Contributor', name: 'filter-role', value: 'contributor', stats: '1 active · 0 links' },
    { label: 'Active recency', name: 'filter-recency', value: 'active', stats: '3 active · 2 links' },
    { label: 'Recent recency', name: 'filter-recency', value: 'recent', stats: '5 active · 3 links' },
    { label: 'Dormant recency', name: 'filter-recency', value: 'dormant', stats: '4 active · 2 links' },
  ]) {
    test(`given the Network page, when ${label} is ticked, then the stats count only what matches`, async ({ page }) => {
      await openNetwork(page);
      await checkFilter(page, name, value);
      await expect(page.locator('#galaxy-stats')).toHaveText(stats);
    });
  }

  test('given the Network page, when the largest Louvain cluster is ticked, then only its three stars stay active', async ({
    page,
  }) => {
    await openNetwork(page);
    await page.locator('#galaxy-filters > details.tree-group', { hasText: 'Louvain Clusters' }).locator(':scope > summary').click();
    await page
      .locator('#galaxy-cluster-list label')
      .filter({ has: page.locator('.pill-count', { hasText: /^3$/ }) })
      .locator('input')
      .check();
    await expect(page.locator('#galaxy-stats')).toHaveText('3 active · 2 links');
  });

  test('given the UE version presets, when All, No and Current versions are pressed, then the version boxes and stats follow', async ({
    page,
  }) => {
    await openNetwork(page);
    const boxes = page.locator('input[name="filter-ue"]');
    const ticked = () => boxes.evaluateAll((els) => els.filter((el) => (el as HTMLInputElement).checked).length);

    await page.click('#g-ue-all');
    expect(await ticked()).toBe(7);
    await expect(page.locator('#galaxy-stats')).toHaveText('11 active · 7 links');

    await page.click('#g-ue-none');
    expect(await ticked()).toBe(0);
    await expect(page.locator('#galaxy-stats')).toHaveText('0 active · 0 links');

    await page.click('#g-ue-current');
    expect(await ticked()).toBe(0);
    await expect(page.locator('#galaxy-stats')).toHaveText(ALL_STATS);
  });

  test('given filters and a search, when Clear is pressed, then every box is unticked, archived is included and all stars are active', async ({
    page,
  }) => {
    await openNetwork(page);
    await checkFilter(page, 'filter-module', 'editor');
    await page.locator('#galaxy-filters > details.tree-group', { hasText: 'Misc' }).locator(':scope > summary').click();
    await page.uncheck('#galaxy-show-archived');
    await page.fill('#galaxy-search', 'linter');
    await expect(page.locator('#galaxy-stats')).toHaveText('2 active · 1 links');

    await page.click('#galaxy-clear-btn');
    await expect(page.locator('#galaxy-filters input[type="checkbox"]:checked')).toHaveCount(1);
    await expect(page.locator('#galaxy-show-archived')).toBeChecked();
    await expect(page.locator('#galaxy-stats')).toHaveText(ALL_STATS);
  });
});

test.describe('legend and visuals', () => {
  test('given the default visuals, when the page opens, then the legend shows the six spectral families', async ({ page }) => {
    await openNetwork(page);
    await expect(page.locator('#hud-legend-title')).toHaveText('Color Key · Spectral Families (AutoQA)');
    await expect(page.locator('#hud-legend .legend-item')).toHaveText([
      'Member',
      'Maintainer',
      'Contributor',
      'Plugin (.uplugin)',
      'Resource (other)',
      'Archived',
    ]);
  });

  test('given the Visuals drawer, when it is toggled, then it opens and closes with aria-expanded following', async ({ page }) => {
    await openNetwork(page);
    const btn = page.locator('#toggle-visuals-btn');
    await expect(page.locator('#galaxy-visuals-hud')).toBeHidden();
    await btn.click();
    await expect(page.locator('#galaxy-visuals-hud')).toBeVisible();
    await expect(btn).toHaveAttribute('aria-expanded', 'true');
    await btn.click();
    await expect(page.locator('#galaxy-visuals-hud')).toBeHidden();
    await expect(btn).toHaveAttribute('aria-expanded', 'false');
  });

  test('given Color by Recency, when chosen, then the legend lists the five recency buckets', async ({ page }) => {
    await openNetwork(page);
    await page.click('#toggle-visuals-btn');
    await page.selectOption('#v-color-by', 'recency');
    await expect(page.locator('#hud-legend-title')).toHaveText('Color Key · Recency (Activity)');
    await expect(page.locator('#hud-legend .legend-item')).toHaveText([
      'Active (< 30 days)',
      'Recent (< 4 months)',
      'Warm (< 1 year)',
      'Cooling (< 2 years)',
      'Dormant (> 2y / Dev)',
    ]);
  });

  test('given Color by UE Version, when chosen, then the legend lists the fixture catalog’s six versions between the roles and No UE Version', async ({
    page,
  }) => {
    await openNetwork(page);
    await page.click('#toggle-visuals-btn');
    await page.selectOption('#v-color-by', 'ue');
    await expect(page.locator('#hud-legend-title')).toHaveText('Color Key · UE Version (Heatmap)');
    const labels = await page.locator('#hud-legend .legend-item').allTextContents();
    expect(labels.slice(0, 4)).toEqual(['Member', 'Maintainer', 'Contributor', 'Archived']);
    expect(labels.at(-1)).toBe('No UE Version');
    expect(labels.slice(4, -1).sort()).toEqual(['4.26', '4.27', '5.3', '5.4', '5.5', 'UE5'].sort());
  });

  test('given Color by Louvain Clusters, when chosen, then the legend names the same five clusters as the filter list', async ({
    page,
  }) => {
    await openNetwork(page);
    await page.click('#toggle-visuals-btn');
    await page.selectOption('#v-color-by', 'cluster');
    await expect(page.locator('#hud-legend-title')).toHaveText('Color Key · Louvain Clusters');
    const clusterNames = await page.locator('#galaxy-cluster-list label > span:not(.pill-count)').allTextContents();
    expect(clusterNames).toHaveLength(5);
    await expect(page.locator('#hud-legend .legend-item')).toHaveText(clusterNames);
  });

  test('given a chosen colouring, when the page is reloaded, then the choice and its legend are kept', async ({ page }) => {
    await openNetwork(page);
    await page.click('#toggle-visuals-btn');
    await page.selectOption('#v-color-by', 'recency');
    await page.reload();
    await expect(page.locator('#galaxy-stats')).toHaveText(ALL_STATS);
    await expect(page.locator('#v-color-by')).toHaveValue('recency');
    await expect(page.locator('#hud-legend-title')).toHaveText('Color Key · Recency (Activity)');
  });

  test('given the Nebula preset, when pressed, then the controls switch to cluster colouring with nebula clouds and labels', async ({
    page,
  }) => {
    await openNetwork(page);
    await page.click('#toggle-visuals-btn');
    await page.click('.v-preset-btn[data-preset="nebula"]');
    await expect(page.locator('#v-color-by')).toHaveValue('cluster');
    await expect(page.locator('#v-size-by')).toHaveValue('pagerank');
    await expect(page.locator('#v-show-nebula')).toBeChecked();
    await expect(page.locator('#v-cluster-labels')).toBeChecked();
    await expect(page.locator('#val-star-scale')).toHaveValue('1.05');
    await expect(page.locator('#hud-legend-title')).toHaveText('Color Key · Louvain Clusters');
  });

  test('given a slider’s number box, when a value is typed, then its slider follows', async ({ page }) => {
    await openNetwork(page);
    await page.click('#toggle-visuals-btn');
    await page.fill('#val-star-scale', '2');
    await expect(page.locator('#v-star-scale')).toHaveValue('2');
  });

  test('given Timeline Playback, when it is turned on and dragged to the start, then the bar shows and the date label leaves "All"', async ({
    page,
  }) => {
    await openNetwork(page);
    await page.click('#toggle-visuals-btn');
    await expect(page.locator('#timeline-bar')).toBeHidden();
    await page.check('#v-show-timeline');
    await expect(page.locator('#timeline-bar')).toBeVisible();
    await expect(page.locator('#tl-date-label')).toHaveText('All');
    await page.locator('#tl-slider').fill('0');
    // No fixture repo has a creation date, so the timeline falls back to starting in January 2016.
    await expect(page.locator('#tl-date-label')).toHaveText('2016-01');
    await page.uncheck('#v-show-timeline');
    await expect(page.locator('#timeline-bar')).toBeHidden();
    await expect(page.locator('#tl-date-label')).toHaveText('All');
  });
});

test.describe('camera and chrome', () => {
  test.beforeEach(async ({ context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  });

  test('given the Network page, when the 3D button is pressed, then the view switches to 2D and back', async ({ page }) => {
    await openNetwork(page);
    expect((await copiedSnapshot(page)).camera.mode).toBe('3d');
    await page.click('#toggle-3d-btn');
    await expect(page.locator('#toggle-3d-btn')).toHaveText('2D');
    expect((await copiedSnapshot(page)).camera.mode).toBe('2d');
    await page.click('#toggle-3d-btn');
    await expect(page.locator('#toggle-3d-btn')).toHaveText('3D');
    expect((await copiedSnapshot(page)).camera.mode).toBe('3d');
  });

  test('given the Network page, when zoom in, zoom out and Reset are pressed, then the camera zoom follows', async ({ page }) => {
    await openNetwork(page);
    const start = (await copiedSnapshot(page)).camera.zoom;
    await page.click('#zoom-in-btn');
    expect((await copiedSnapshot(page)).camera.zoom).toBeCloseTo(start * 1.25, 3);
    await page.click('#zoom-out-btn');
    await page.click('#zoom-out-btn');
    expect((await copiedSnapshot(page)).camera.zoom).toBeCloseTo(start * 1.25 * 0.8 * 0.8, 3);
    await page.click('#zoom-reset-btn');
    expect((await copiedSnapshot(page)).camera.zoom).toBe(0.52);
  });

  test('given the frozen graph, when zoom in is pressed, then the drawn stars spread further apart', async ({ page }) => {
    await openNetworkFrozen(page);
    const before = spanX(await colouredBlobs(page));
    await page.click('#zoom-in-btn');
    await page.clock.runFor(50);
    const after = spanX(await colouredBlobs(page));
    expect(after).toBeGreaterThan(before * 1.1);
  });

  test('given filters, a search and a colouring, when Copy JSON is pressed, then the copied snapshot records them', async ({
    page,
  }) => {
    await openNetwork(page);
    await page.fill('#galaxy-search', 'orbit');
    await checkFilter(page, 'filter-license', 'Apache-2.0');
    await page.click('#toggle-visuals-btn');
    await page.selectOption('#v-color-by', 'recency');
    const snapshot = await copiedSnapshot(page);
    expect(snapshot.visuals.colorBy).toBe('recency');
    expect(snapshot.filters).toMatchObject({ search: 'orbit', licenses: ['Apache-2.0'], includeArchived: true, ueShowNone: false });
    await expect(page.locator('#v-copy-btn')).toHaveText('Copied!');
  });

  test('given the filter panel, when the Filters & Search button is pressed, then the panel hides and shows', async ({ page }) => {
    await openNetwork(page);
    const btn = page.locator('#toggle-hud-filters');
    await expect(page.locator('#galaxy-filter-hud')).toBeVisible();
    await btn.click();
    await expect(page.locator('#galaxy-filter-hud')).toBeHidden();
    await expect(btn).toHaveAttribute('aria-expanded', 'false');
    await btn.click();
    await expect(page.locator('#galaxy-filter-hud')).toBeVisible();
    await expect(btn).toHaveAttribute('aria-expanded', 'true');
  });

  test('given the Network page, when the eye button is pressed, then all UI but the eye hides, and pressing it again restores it', async ({
    page,
  }) => {
    await openNetwork(page);
    const eye = page.locator('#toggle-zen-btn');
    await eye.click();
    await expect(eye).toHaveAttribute('aria-pressed', 'true');
    await expect(eye).toHaveAttribute('aria-label', 'Show UI');
    await expect(eye).toBeVisible();
    for (const id of ['#galaxy-filter-hud', '#galaxy-stats', '#toggle-3d-btn', '#zoom-in-btn', '#toggle-visuals-btn']) {
      await expect(page.locator(id)).toBeHidden();
    }
    await eye.click();
    await expect(eye).toHaveAttribute('aria-pressed', 'false');
    await expect(eye).toHaveAttribute('aria-label', 'Hide all UI');
    await expect(page.locator('#galaxy-filter-hud')).toBeVisible();
    await expect(page.locator('#galaxy-stats')).toBeVisible();
  });

  test('given a phone-width screen, when the page opens, then the filter panel starts hidden', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openNetwork(page);
    await expect(page.locator('#galaxy-filter-hud')).toBeHidden();
    await expect(page.locator('#toggle-hud-filters')).toHaveAttribute('aria-expanded', 'false');
  });
});

test.describe('hover and selection', () => {
  const labels = new Set([
    ...catalog.resources.map((r) => r.name),
    ...catalog.resources.map((r) => r.githubOwner),
    'FixtureContributor',
  ]);

  test('given the frozen graph, when a star is hovered, then the tooltip names a node from the fixture catalog', async ({ page }) => {
    await openNetworkFrozen(page);
    await hoverSomeStar(page);
    const title = await page.locator('#tt-title').textContent();
    expect(labels.has(title ?? '')).toBe(true);
    await expect(page.locator('#tt-sub')).not.toBeEmpty();
  });

  test('given a hovered star, when it is clicked, then focus mode starts and the side preview opens on that node, and Escape ends it', async ({
    page,
  }) => {
    await openNetworkFrozen(page);
    const star = await hoverSomeStar(page);
    const title = (await page.locator('#tt-title').textContent()) ?? '';
    await page.mouse.click(star.x, star.y);

    await expect(page.locator('#focus-exit-pill')).toBeVisible();
    await expect(page.locator('#focus-exit-label')).toHaveText(`Focus: ${title}`);
    await expect(page.locator('#universe-side-preview')).toBeVisible();
    await expect(page.locator('#sp-title')).toHaveText(title);
    const href = await page.locator('#sp-open-link').getAttribute('href');
    expect(href).toMatch(new RegExp(`^${base}(resources|members)/[^/]+/$`));

    await page.keyboard.press('Escape');
    await expect(page.locator('#focus-exit-pill')).toBeHidden();
    await expect(page.locator('#universe-side-preview')).toBeHidden();
  });

  test('given focus mode, when Exit is pressed, then the pill and side preview close', async ({ page }) => {
    await openNetworkFrozen(page);
    const star = await hoverSomeStar(page);
    await page.mouse.click(star.x, star.y);
    await expect(page.locator('#focus-exit-pill')).toBeVisible();
    await page.click('#focus-exit-btn');
    await expect(page.locator('#focus-exit-pill')).toBeHidden();
    await expect(page.locator('#universe-side-preview')).toBeHidden();
  });
});

test.describe('members link', () => {
  test('given a visitor who is not signed in, when the page opens, then the admin Members link stays hidden and /api/me is not asked', async ({
    page,
  }) => {
    const asked: string[] = [];
    await page.route('**/api/me', async (route) => {
      asked.push(route.request().url());
      await route.fulfill({ json: { authenticated: false, user: null } });
    });
    await openNetwork(page);
    await expect(page.locator('#network-members-link')).toBeHidden();
    expect(asked).toEqual([]);
  });

  for (const { who, roles, shown } of [
    { who: 'an editor', roles: ['editor'], shown: true },
    { who: 'a member without a staff role', roles: [], shown: false },
  ]) {
    test(`given ${who} signed in, when the page opens, then the admin Members link is ${shown ? 'shown' : 'hidden'}`, async ({
      page,
      context,
    }) => {
      await context.addCookies([{ name: 'au_signed_in', value: '1', url: site.origin }]);
      const me: { authenticated: true; user: Omit<MeResponse, 'authenticated'> } = {
        authenticated: true,
        user: {
          did: 'did:plc:fixtureeditor',
          handle: 'fixture-editor.test',
          pdsUrl: 'https://pds.example.test',
          githubLink: null,
          roles,
          opsScopes: [],
        },
      };
      let answered = false;
      await page.route('**/api/me', async (route) => {
        answered = true;
        await route.fulfill({ json: me });
      });
      await openNetwork(page);
      await expect.poll(() => answered).toBe(true);
      if (shown) {
        await expect(page.locator('#network-members-link')).toBeVisible();
        await expect(page.locator('#network-members-link')).toHaveAttribute('href', `${base}members/`);
      } else {
        await expect(page.locator('#network-members-link')).toBeHidden();
      }
    });
  }
});
