import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from './pageErrors.js';
import { SIGNED_OUT, signedInAs, stubApi, type MeBody } from './signedInApi.js';
import { startStaticServer, type StaticServer } from './staticServer.js';

// Runs against the build from the committed fixture catalog (worker/test/fixtures/app-public),
// where PendingToolkit is a staging entry and BlueprintLinter carries one review signal.
const distDir = fileURLToPath(new URL('../dist', import.meta.url));
const { scope: base } = JSON.parse(readFileSync(path.join(distDir, 'manifest.webmanifest'), 'utf8')) as { scope: string };

const PENDING_KEY = 'example-org/pendingtoolkit';
const LINTER_KEY = 'fixture-tools/blueprintlinter';
const LINTER_ID = 'fixture-tools-blueprintlinter-d99918';

let site: StaticServer;

test.use({ serviceWorkers: 'block' });

test.beforeAll(async () => {
  site = await startStaticServer({ distDir, base });
});

test.afterAll(async () => {
  await site.close();
});

const reviewUrl = (hash = '') => `${site.origin}${base}review/${hash}`;
const row = (page: Page, key: string) => page.locator(`.pr-row[data-key="${key}"]`);
const tab = (page: Page, name: string) => page.locator(`.pr-tab[data-tab="${name}"]`);

async function tabCounts(page: Page): Promise<Record<string, string>> {
  return page.locator('.pr-tab').evaluateAll((tabs) =>
    Object.fromEntries(tabs.map((t) => [(t as HTMLElement).dataset.tab, t.querySelector('.pr-count')?.textContent ?? ''])),
  );
}

const stubMe = (page: Page, me: MeBody) => stubApi(page, site.origin, { 'GET /api/me': () => ({ json: me }) });

async function openAsEditor(page: Page, hash = '') {
  const api = await stubMe(page, signedInAs({ roles: ['editor'] }));
  await page.goto(reviewUrl(hash));
  await expect(page.locator('#review-workspace')).toBeVisible();
  return api;
}

test.describe('given a signed-out visitor on /review/', () => {
  test('when the page loads, then it asks them to sign in and keeps the queue hidden', async ({ page }) => {
    await stubMe(page, SIGNED_OUT);
    await page.goto(reviewUrl());

    await expect(page.locator('#review-gate-msg')).toHaveText('Sign in with Bluesky to access the Curation Queue.');
    await expect(page.locator('#review-sign-in-btn')).toBeVisible();
    await expect(page.locator('#review-workspace')).toBeHidden();
  });

  test('when they press Sign in, then the Bluesky sign-in dialog opens with the handle field focused', async ({ page }) => {
    await stubMe(page, SIGNED_OUT);
    await page.goto(reviewUrl());

    await page.locator('#review-sign-in-btn').click();
    await expect(page.locator('#login-dialog')).toBeVisible();
    await expect(page.locator('#login-handle-input')).toBeFocused();
  });
});

test.describe('given a signed-in member on /review/', () => {
  for (const [who, user] of [
    ['no staff role', signedInAs()],
    ['the mod role', signedInAs({ roles: ['mod'] })],
    ['the ops role with only the mod scope', signedInAs({ roles: ['ops'], opsScopes: ['mod'] })],
  ] as const) {
    test(`when they hold ${who}, then the page says it needs Editor or Admin and keeps the queue hidden`, async ({ page }) => {
      await stubMe(page, user);
      await page.goto(reviewUrl());

      await expect(page.locator('#review-gate-msg')).toHaveText('This page requires Editor or Admin permissions.');
      await expect(page.locator('#review-sign-in-btn')).toBeHidden();
      await expect(page.locator('#review-workspace')).toBeHidden();
    });
  }

  for (const [who, user] of [
    ['the editor role', signedInAs({ roles: ['editor'] })],
    ['the admin role', signedInAs({ roles: ['admin'] })],
    ['the owner role', signedInAs({ roles: ['owner'] })],
    ['the ops role with the edit scope', signedInAs({ roles: ['ops'], opsScopes: ['edit'] })],
  ] as const) {
    test(`when they hold ${who}, then the queue opens in place of the gate`, async ({ page }) => {
      await stubMe(page, user);
      await page.goto(reviewUrl());

      await expect(page.locator('#review-workspace')).toBeVisible();
      await expect(page.locator('#review-gate')).toBeHidden();
    });
  }
});

test.describe('given an editor on /review/', () => {
  test('when the queue loads, then staging entries come first, each tab counts its entries, and no other API is asked', async ({ page }) => {
    const api = await openAsEditor(page);

    await expect(page.locator('.pr-row-title')).toHaveText(['PendingToolkit', 'BlueprintLinter']);
    expect(await tabCounts(page)).toEqual({ all: '2', 'needs-review': '2', flagged: '0', staging: '1', approved: '0', rejected: '0' });
    await expect(row(page, PENDING_KEY).locator('.gh-label')).toHaveText(['Staging']);
    await expect(row(page, LINTER_KEY).locator('.pr-row-meta')).toContainText('fixture-tools/BlueprintLinter');
    await expect(row(page, LINTER_KEY).locator('.pr-row-meta')).toContainText('· Build Tools and CI');
    await expect(row(page, LINTER_KEY).locator('.pr-row-meta')).toContainText('· MIT');
    await expect(row(page, LINTER_KEY).locator('.pr-row-meta')).toContainText('1 signal');
    await expect(page.locator('#detail-view')).toBeHidden();
    expect(api.unanswered).toEqual([]);
  });

  test('when they pick a tab or type a filter, then only matching entries stay listed', async ({ page }) => {
    await openAsEditor(page);

    await tab(page, 'staging').click();
    await expect(tab(page, 'staging')).toHaveClass(/is-active/);
    await expect(page.locator('.pr-row:visible .pr-row-title')).toHaveText(['PendingToolkit']);

    await tab(page, 'flagged').click();
    await expect(page.locator('.pr-row:visible')).toHaveCount(0);

    await tab(page, 'all').click();
    await page.locator('#pr-filter-input').fill('BUILD TOOLS');
    await expect(page.locator('.pr-row:visible .pr-row-title')).toHaveText(['BlueprintLinter']);

    await page.locator('#pr-filter-input').fill('ability system');
    await expect(page.locator('.pr-row:visible .pr-row-title')).toHaveText(['PendingToolkit']);
  });

  test('when they open an entry, then its details, signals, links and history are shown and the address names it', async ({ page }) => {
    await openAsEditor(page);

    await row(page, LINTER_KEY).click();
    await expect(page.locator('#detail-view')).toBeVisible();
    await expect(page.locator('#list-view')).toBeHidden();
    await expect(page).toHaveURL(reviewUrl(`#${encodeURIComponent(LINTER_KEY)}`));
    await expect(page.locator('#d-title')).toHaveText('BlueprintLinter');
    await expect(page.locator('#d-meta')).toHaveText('fixture-tools/BlueprintLinter · ★ 25 · Build Tools and CI');
    await expect(page.locator('#d-status-badge')).toHaveText('FLAGGED');
    await expect(page.locator('#d-signals-list .signal-chip')).toHaveText([
      'Third-party plugin dependencyBlueprintLinter.uplugin: depends on BlueprintAssist',
    ]);
    await expect(page.locator('#d-repo-link')).toHaveAttribute('href', 'https://github.com/fixture-tools/BlueprintLinter');
    await expect(page.locator('#d-resource-link')).toHaveAttribute('href', `${base}resources/${LINTER_ID}/`);
    await expect(page.locator('#e-name')).toHaveValue('BlueprintLinter');
    await expect(page.locator('#e-category')).toHaveValue('build-tools-and-ci');
    await expect(page.locator('#e-license')).toHaveValue('MIT');
    await expect(page.locator('#e-ue')).toHaveValue('5.3, 4.27');
    await expect(page.locator('#e-module')).toHaveValue('editor');
    await expect(page.locator('#e-topics')).toHaveValue('static-analysis');
    await expect(page.locator('#e-desc')).toHaveValue('Checks Blueprints for common mistakes in CI');
    await expect(page.locator('#e-archived')).not.toBeChecked();
    await expect(page.locator('#d-timeline-list .timeline-item')).toHaveCount(1);
    await expect(page.locator('#d-timeline-list .timeline-head')).toContainText('enrichment-bot detected 1 signal(s)');
    await expect(page.locator('#d-timeline-list .timeline-body')).toHaveText('Third-party plugin dependency');
    await expect(page.locator('#d-diff-panel')).toBeHidden();

    await page.locator('#back-to-list-btn').click();
    await expect(page.locator('#list-view')).toBeVisible();
    await expect(page.locator('#detail-view')).toBeHidden();
    await expect(page).toHaveURL(reviewUrl());
  });

  test('when the address names an entry, then it opens on that entry', async ({ page }) => {
    await openAsEditor(page, `#${encodeURIComponent(PENDING_KEY)}`);

    await expect(page.locator('#detail-view')).toBeVisible();
    await expect(page.locator('#d-title')).toHaveText('PendingToolkit');
    await expect(page.locator('#d-signals-panel')).toBeHidden();
    await expect(page.locator('#d-timeline-list .timeline-head')).toContainText(['enrichment-bot queued staging entry for review']);
  });

  test('when they change fields, then a diff of each change is shown, and saving keeps it in the session list', async ({ page }) => {
    await openAsEditor(page);
    await row(page, LINTER_KEY).click();

    await page.locator('#e-name').fill('Blueprint Linter');
    await page.locator('#e-ue').fill('5.3');
    await expect(page.locator('#d-diff-panel')).toBeVisible();
    await expect(page.locator('#d-diff-count')).toHaveText('2 changed');
    await expect(page.locator('#d-diff-list .diff-row')).toHaveText([
      'name- BlueprintLinter+ Blueprint Linter',
      'ueVersions- 5.3, 4.27+ 5.3',
    ]);

    await page.locator('#f-note').fill('Needs the BlueprintAssist plugin from Fab.');
    await page.getByRole('button', { name: 'Save to Session' }).click();
    await expect(page.locator('#d-save-status')).toHaveText('Saved to volatile session.');
    await expect(page.locator('#d-timeline-list .timeline-item').last()).toContainText('you (session) saved flagged to volatile session');
    await expect(page.locator('#d-timeline-list .timeline-body').last()).toHaveText('Needs the BlueprintAssist plugin from Fab.');

    await page.locator('#back-to-list-btn').click();
    await expect(row(page, LINTER_KEY).locator('.pr-row-title')).toHaveText('Blueprint Linter');
    expect(await tabCounts(page)).toMatchObject({ 'needs-review': '1', flagged: '1' });
  });

  test('when they approve or reject entries, then the tabs regroup them and a reload keeps the decisions', async ({ page }) => {
    await openAsEditor(page);

    await row(page, LINTER_KEY).click();
    await page.locator('.decision-btn[data-status="approved"]').click();
    await expect(page.locator('#d-status-badge')).toHaveText('APPROVED');
    await expect(page.locator('#d-timeline-list .timeline-item').last()).toContainText('you (session) set status to approved');
    await page.locator('#back-to-list-btn').click();

    await row(page, PENDING_KEY).click();
    await page.locator('.decision-btn[data-status="rejected"]').click();
    await expect(page.locator('#d-status-badge')).toHaveText('REJECTED');
    await page.locator('#back-to-list-btn').click();

    const decided = { all: '2', 'needs-review': '0', flagged: '0', staging: '1', approved: '1', rejected: '1' };
    expect(await tabCounts(page)).toEqual(decided);
    await tab(page, 'approved').click();
    await expect(page.locator('.pr-row:visible .pr-row-title')).toHaveText(['BlueprintLinter']);

    await page.reload();
    await expect(page.locator('#review-workspace')).toBeVisible();
    expect(await tabCounts(page)).toEqual(decided);
    await row(page, LINTER_KEY).click();
    await expect(page.locator('#d-status-badge')).toHaveText('APPROVED');
  });

  test('when they comment, then the comment joins the history; an empty comment adds nothing', async ({ page }) => {
    await openAsEditor(page);
    await row(page, LINTER_KEY).click();

    await page.locator('#d-comment-input').fill('   ');
    await page.locator('#d-comment-btn').click();
    await expect(page.locator('#d-timeline-list .timeline-item')).toHaveCount(1);

    await page.locator('#d-comment-input').fill('Checked the uplugin: BlueprintAssist is optional.');
    await page.locator('#d-comment-btn').click();
    await expect(page.locator('#d-timeline-list .timeline-item')).toHaveCount(2);
    await expect(page.locator('#d-timeline-list .timeline-item.is-comment')).toContainText('you (session) commented');
    await expect(page.locator('#d-timeline-list .timeline-item.is-comment .timeline-body')).toHaveText('Checked the uplugin: BlueprintAssist is optional.');
    await expect(page.locator('#d-comment-input')).toHaveValue('');
  });

  test('when they reset an entry, then its saved changes are dropped and the form shows the catalog values', async ({ page }) => {
    await openAsEditor(page);
    await row(page, LINTER_KEY).click();
    await page.locator('#e-name').fill('Renamed');
    await page.locator('.decision-btn[data-status="approved"]').click();

    await page.locator('#reset-item-btn').click();
    await expect(page.locator('#d-save-status')).toHaveText('Item reset.');
    await expect(page.locator('#e-name')).toHaveValue('BlueprintLinter');
    await expect(page.locator('#d-status-badge')).toHaveText('FLAGGED');
    await expect(page.locator('#d-diff-panel')).toBeHidden();
    await expect(page.locator('#d-timeline-list .timeline-item')).toHaveCount(1);

    await page.locator('#back-to-list-btn').click();
    await expect(row(page, LINTER_KEY).locator('.pr-row-title')).toHaveText('BlueprintLinter');
    expect(await tabCounts(page)).toMatchObject({ 'needs-review': '2', approved: '0' });
  });

  test('when they clear the session, then every decision is dropped', async ({ page }) => {
    await openAsEditor(page);
    await row(page, LINTER_KEY).click();
    await page.locator('.decision-btn[data-status="approved"]').click();
    await page.locator('#back-to-list-btn').click();
    await row(page, PENDING_KEY).click();
    await page.locator('.decision-btn[data-status="rejected"]').click();

    await page.locator('#clear-session-btn').click();
    await expect(page.locator('#d-status-badge')).toHaveText('FLAGGED');
    await page.locator('#back-to-list-btn').click();
    expect(await tabCounts(page)).toEqual({ all: '2', 'needs-review': '2', flagged: '0', staging: '1', approved: '0', rejected: '0' });

    await page.reload();
    await expect(page.locator('#review-workspace')).toBeVisible();
    expect(await tabCounts(page)).toMatchObject({ approved: '0', rejected: '0' });
  });
});
