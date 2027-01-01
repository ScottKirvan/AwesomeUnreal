import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CodeReviewRunEntry, HelpRequestEntry } from '../src/lib/maintainerControls.js';
import type { CatalogOutput, CatalogResource } from '../src/lib/types.js';
import { expect, test, type Page } from './pageErrors.js';
import {
  MEMBER_DID,
  SIGNED_OUT,
  sentTo,
  setSignedInHint,
  signedInAs,
  stubApi,
  type ApiHandlers,
} from './signedInApi.js';
import { startStaticServer, type StaticServer } from './staticServer.js';

const distDir = fileURLToPath(new URL('../dist', import.meta.url));
const { scope: base } = JSON.parse(readFileSync(path.join(distDir, 'manifest.webmanifest'), 'utf8')) as { scope: string };
const catalog = JSON.parse(readFileSync(path.join(distDir, 'catalog.json'), 'utf8')) as CatalogOutput;

let site: StaticServer;

test.use({ serviceWorkers: 'block', timezoneId: 'UTC' });

test.beforeAll(async () => {
  site = await startStaticServer({ distDir, base });
});

test.afterAll(async () => {
  await site.close();
});

const ORBIT_ID = 'fixture-cams-orbitcamerakit-d3a17a';
const orbit = (): CatalogResource => {
  const found = catalog.resources.find((r) => r.id === ORBIT_ID);
  if (!found) throw new Error(`${ORBIT_ID} is missing from the fixture catalog`);
  return found;
};

const RESOURCE: CatalogResource = {
  ...orbit(),
  githubStars: 1234,
  githubForks: 56,
  latestRelease: {
    tagName: 'v2.1.0',
    name: 'v2.1.0',
    publishedAt: '2026-12-05T12:00:00Z',
    url: 'https://github.com/fixture-cams/OrbitCameraKit/releases/tag/v2.1.0',
  },
  contributors: [
    { login: 'fixture-cams', contributions: 120 },
    { login: 'helper', contributions: 7 },
  ],
};

const run = (overrides: Partial<CodeReviewRunEntry> = {}): CodeReviewRunEntry => ({
  id: 'run-1',
  resourceId: ORBIT_ID,
  triggerKind: 'release',
  ref: 'v2.1.0',
  commitSha: '0123456789abcdef',
  checks: ['safety', 'quality'],
  status: 'completed',
  progressText: null,
  overallScore: 87,
  summary: null,
  requestedByDid: MEMBER_DID,
  createdAt: '2026-12-06T12:00:00.000Z',
  updatedAt: '2026-12-06T12:30:00.000Z',
  ...overrides,
});

const helpRequest = (overrides: Partial<HelpRequestEntry> = {}): HelpRequestEntry => ({
  id: 'help-1',
  resourceId: ORBIT_ID,
  authorDid: MEMBER_DID,
  message: 'Please re-run the scan.',
  status: 'resolved',
  resolution: 'Re-ran it.',
  responderDid: 'did:plc:staff1',
  createdAt: '2026-12-07T12:00:00.000Z',
  updatedAt: '2026-12-08T12:00:00.000Z',
  ...overrides,
});

interface Workspace {
  resource: CatalogResource | null;
  runs: CodeReviewRunEntry[];
  helpRequests: HelpRequestEntry[];
}

function workspaceApi(state: Workspace, extra: ApiHandlers = {}): ApiHandlers {
  return {
    'GET /api/me': () => ({ json: signedInAs({ roles: ['maintainer'] }) }),
    [`GET /api/resources/${ORBIT_ID}`]: () =>
      state.resource ? { json: { resource: state.resource, images: [] } } : undefined,
    'GET /api/code-review/runs': () => ({ json: { ok: true, runs: state.runs } }),
    'GET /api/help-requests': () => ({ json: { ok: true, helpRequests: state.helpRequests } }),
    ...extra,
  };
}

const workspace = (overrides: Partial<Workspace> = {}): Workspace => ({
  resource: RESOURCE,
  runs: [run()],
  helpRequests: [helpRequest()],
  ...overrides,
});

async function openWorkspace(page: Page, handlers: ApiHandlers, query = `?id=${ORBIT_ID}`) {
  await setSignedInHint(page, site.origin);
  const stubbed = await stubApi(page, site.origin, handlers);
  await page.goto(`${site.origin}${base}profile/plugin/${query}`);
  return stubbed;
}

async function openLoadedWorkspace(page: Page, state: Workspace, extra: ApiHandlers = {}) {
  const stubbed = await openWorkspace(page, workspaceApi(state, extra));
  await expect(page.locator('#plugin-name')).toHaveText(RESOURCE.name);
  await expect(page.locator('#review-runs-empty, #review-runs-list details').first()).toBeAttached();
  return stubbed;
}

test.describe('given a signed-out visitor on /profile/plugin/', () => {
  test('when the page loads, then it asks them to sign in and loads nothing else', async ({ page }) => {
    const stubbed = await stubApi(page, site.origin, { 'GET /api/me': () => ({ json: SIGNED_OUT }) });
    await page.goto(`${site.origin}${base}profile/plugin/?id=${ORBIT_ID}`);

    await expect(page.getByRole('heading', { name: 'Sign in with ATProto to manage your plugin' })).toBeVisible();
    await expect(page.locator('#plugin-loading')).toBeHidden();
    await expect(page.locator('#plugin-authenticated')).toBeHidden();
    expect(stubbed.requests.map((r) => r.path)).toEqual(['/api/me']);
  });

  test('when they press Sign in with ATProto, then the login dialog opens', async ({ page }) => {
    await stubApi(page, site.origin, { 'GET /api/me': () => ({ json: SIGNED_OUT }) });
    await page.goto(`${site.origin}${base}profile/plugin/?id=${ORBIT_ID}`);

    await page.locator('#plugin-signin-btn').click();
    await expect(page.locator('#login-dialog')).toBeVisible();
  });
});

test.describe('given a signed-in maintainer on /profile/plugin/', () => {
  test('when no ?id is given, then it says the plugin was not found and points back to their entries', async ({ page }) => {
    await openWorkspace(page, workspaceApi(workspace()), '');

    await expect(page.getByRole('heading', { name: 'Plugin not found' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Your entries' })).toHaveAttribute('href', '/profile/?view=resources');
    await expect(page.locator('#plugin-workspace-content')).toBeHidden();
    await expect(page.locator('#profile-account-nav')).toBeVisible();
  });

  test('when the Worker has no such listing, then it says the plugin was not found', async ({ page }) => {
    const stubbed = await openWorkspace(page, workspaceApi(workspace({ resource: null })));

    await expect(page.getByRole('heading', { name: 'Plugin not found' })).toBeVisible();
    await expect(page.locator('#plugin-workspace-content')).toBeHidden();
    expect(sentTo(stubbed, 'GET', '/api/code-review/runs')).toHaveLength(0);
  });

  test('when the listing loads, then its header, release, repository and attribution panels describe it', async ({ page }) => {
    await openLoadedWorkspace(page, workspace());

    await expect(page.getByRole('heading', { level: 1, name: RESOURCE.name })).toBeVisible();
    await expect(page.getByRole('link', { name: 'View listing' })).toHaveAttribute('href', `/resources/${ORBIT_ID}/`);
    await expect(page.getByRole('link', { name: 'Edit listing' })).toHaveAttribute('href', `/profile/plugin/edit/?id=${ORBIT_ID}`);
    await expect(page.locator('.plugin-header-actions').getByRole('link', { name: 'GitHub' })).toHaveAttribute('href', RESOURCE.subjectUrl);
    await expect(page.getByRole('link', { name: 'Manage on listing' })).toHaveAttribute('href', `/resources/${ORBIT_ID}/`);

    await expect(page.locator('#release-version')).toHaveText('v2.1.0');
    await expect(page.locator('#release-published')).toHaveText('Dec 5, 2026');
    await expect(page.locator('#release-ue-versions')).toHaveText('5.4, 5.5');

    await expect(page.locator('#repo-slug-link')).toHaveText('fixture-cams/OrbitCameraKit');
    await expect(page.locator('#repo-slug-link')).toHaveAttribute('href', RESOURCE.subjectUrl);
    await expect(page.locator('#repo-last-pushed')).toHaveText('Dec 10, 2026');
    await expect(page.locator('#repo-stars')).toHaveText('1,234');
    await expect(page.locator('#repo-forks')).toHaveText('56');

    await expect(page.locator('#attribution-contributors-list .contributor-row')).toHaveText([
      'fixture-cams120 commits',
      'helper7 commits',
    ]);
  });

  test('when the listing has no release or contributors, then the panels fall back to dashes and the owner', async ({ page }) => {
    await openLoadedWorkspace(page, workspace({ resource: { ...orbit(), latestRelease: null, contributors: [] } }));

    await expect(page.locator('#release-version')).toHaveText('—');
    await expect(page.locator('#release-published')).toHaveText('—');
    await expect(page.locator('#attribution-contributors-list li')).toHaveText(['fixture-cams']);
  });

  test('when runs and help requests exist, then each is listed with its details', async ({ page }) => {
    await openLoadedWorkspace(
      page,
      workspace({
        runs: [run(), run({ id: 'run-2', triggerKind: 'branch', ref: 'feat/ue5.7', commitSha: null, status: 'failed', overallScore: null, progressText: 'Build failed' })],
        helpRequests: [helpRequest(), helpRequest({ id: 'help-2', status: 'open', resolution: null, message: 'Category is wrong.' })],
      }),
    );

    const runs = page.locator('#review-runs-list .review-run-item');
    await expect(runs).toHaveCount(2);
    await expect(runs.nth(0).locator('.run-kind-badge')).toHaveText('Release');
    await expect(runs.nth(0).locator('.run-meta')).toHaveText(['Date: Dec 6, 2026', 'Ref: v2.1.0', 'Commit: 0123456']);
    await expect(runs.nth(0).locator('.run-status')).toHaveText('Completed');
    await runs.nth(0).locator('summary').click();
    await expect(runs.nth(0).locator('.review-run-details')).toHaveText('Checks: safety, quality · Score: 87/100');
    // A branch run is labelled "Preview".
    await expect(runs.nth(1).locator('.run-kind-badge')).toHaveText('Preview');
    await expect(runs.nth(1).locator('.run-commit')).toHaveText('Commit: pending');
    await expect(runs.nth(1).locator('.run-status')).toHaveText('Failed');
    await expect(page.locator('#review-runs-empty')).toBeHidden();
    await expect(page.locator('#review-progress-banner')).toBeHidden();

    const help = page.locator('#help-requests-list .help-request-card');
    await expect(help.locator('.help-status-badge')).toHaveText(['resolved', 'open']);
    await expect(help.locator('.help-request-message')).toHaveText(['Please re-run the scan.', 'Category is wrong.']);
    await expect(help.nth(0).locator('.help-resolution-box')).toHaveText('Resolution: Re-ran it.');
    await expect(help.nth(1).locator('.help-resolution-box')).toHaveCount(0);
  });

  test('when nothing has been recorded yet, then both panels say so', async ({ page }) => {
    await openLoadedWorkspace(page, workspace({ runs: [], helpRequests: [] }));

    await expect(page.locator('#review-runs-empty')).toBeVisible();
    await expect(page.locator('#help-requests-empty')).toBeVisible();
  });

  test('when they review a branch with some checks off, then only those checks are queued and the run appears in progress', async ({ page }) => {
    const state = workspace({ runs: [] });
    const stubbed = await openLoadedWorkspace(page, state, {
      'POST /api/code-review/runs': ({ body }) => {
        const sent = body as { ref: string; checks: string[] };
        const queued = run({
          id: 'run-9',
          triggerKind: 'branch',
          ref: sent.ref,
          commitSha: null,
          checks: sent.checks,
          status: 'queued',
          overallScore: null,
          progressText: `Queued ${sent.checks.join(', ')} checks for ${sent.ref}`,
        });
        state.runs = [queued];
        return { status: 201, json: { ok: true, run: queued, workflow: { status: 'not_configured' } } };
      },
    });

    await page.getByLabel('Branch or git ref').fill('feat/ue5.7');
    await page.getByRole('checkbox', { name: 'style' }).uncheck();
    await page.getByRole('checkbox', { name: 'health' }).uncheck();
    await page.getByRole('button', { name: 'Review branch' }).click();

    await expect(page.locator('#review-progress-banner')).toBeVisible();
    await expect(page.locator('#review-progress-text')).toHaveText('Queued safety, quality checks for feat/ue5.7');
    await expect(page.locator('#review-runs-list .run-status')).toHaveText(['Queued']);
    expect(sentTo(stubbed, 'POST', '/api/code-review/runs').map((r) => r.body)).toEqual([
      { resourceId: ORBIT_ID, triggerKind: 'branch', ref: 'feat/ue5.7', checks: ['safety', 'quality'] },
    ]);
  });

  test('when they untick every check and leave the branch blank, then all checks are queued against main', async ({ page }) => {
    const stubbed = await openLoadedWorkspace(page, workspace(), {
      'POST /api/code-review/runs': () => ({ status: 201, json: { ok: true, run: run({ status: 'queued' }), workflow: { status: 'not_configured' } } }),
    });

    await page.getByLabel('Branch or git ref').fill('');
    for (const check of ['safety', 'quality', 'style', 'health']) {
      await page.getByRole('checkbox', { name: check }).uncheck();
    }
    await page.getByRole('button', { name: 'Review branch' }).click();

    await expect.poll(() => sentTo(stubbed, 'POST', '/api/code-review/runs').map((r) => r.body)).toEqual([
      { resourceId: ORBIT_ID, triggerKind: 'branch', ref: 'main', checks: ['safety', 'quality', 'style', 'health'] },
    ]);
  });

  test('when a run is in progress, then the list is fetched again every 4 seconds until it finishes', async ({ page }) => {
    // Paused before the page loads, so the poll is set at a known time and only runFor moves it.
    const start = new Date('2026-12-31T12:00:00Z');
    await page.clock.install({ time: start });
    await page.clock.pauseAt(start);
    const state = workspace({ runs: [run({ status: 'running', progressText: 'Scanning…', overallScore: null })] });
    const stubbed = await openLoadedWorkspace(page, state);
    await expect(page.locator('#review-progress-text')).toHaveText('Scanning…');
    const runFetches = () => sentTo(stubbed, 'GET', '/api/code-review/runs').length;
    expect(runFetches()).toBe(1);

    await page.clock.runFor(3999);
    await expect(page.locator('#review-runs-list .run-status')).toHaveText(['Running']);
    expect(runFetches()).toBe(1);

    await page.clock.runFor(1);
    await expect.poll(runFetches).toBe(2);
    await expect(page.locator('#review-runs-list .run-status')).toHaveText(['Running']);

    state.runs = [run()];
    await page.clock.runFor(4000);
    await expect(page.locator('#review-runs-list .run-status')).toHaveText(['Completed']);
    await expect(page.locator('#review-progress-banner')).toBeHidden();
    expect(runFetches()).toBe(3);

    await page.clock.runFor(12000);
    expect(runFetches()).toBe(3);
  });

  test('when checking for releases is refused, then the Worker message is shown', async ({ page }) => {
    const stubbed = await openLoadedWorkspace(page, workspace(), {
      'POST /api/code-review/runs': () => ({
        status: 403,
        json: { error: 'forbidden', message: 'Maintainer or staff permissions required to queue code review runs' },
      }),
    });

    await page.getByRole('button', { name: 'Check for new releases' }).click();

    await expect(page.locator('#review-action-error')).toHaveText('Maintainer or staff permissions required to queue code review runs');
    await expect(page.locator('#review-action-error')).toBeVisible();
    expect(sentTo(stubbed, 'POST', '/api/code-review/runs').map((r) => r.body)).toEqual([
      { resourceId: ORBIT_ID, triggerKind: 'release', checks: ['safety', 'quality', 'style', 'health'] },
    ]);
  });

  test('when the refusal has no message, then a permission message is shown', async ({ page }) => {
    await openLoadedWorkspace(page, workspace(), {
      'POST /api/code-review/runs': () => ({ status: 403, json: { error: 'forbidden' } }),
    });

    await page.getByRole('button', { name: 'Check for new releases' }).click();

    await expect(page.locator('#review-action-error')).toHaveText('You do not have permission to perform this action.');
  });

  test('when they send a help request, then it is posted, the box clears and the list refreshes', async ({ page }) => {
    const state = workspace({ helpRequests: [] });
    const stubbed = await openLoadedWorkspace(page, state, {
      'POST /api/help-requests': ({ body }) => {
        const created = helpRequest({ id: 'help-9', status: 'open', resolution: null, message: (body as { message: string }).message });
        state.helpRequests = [created];
        return { status: 201, json: { ok: true, helpRequest: created } };
      },
    });

    await page.getByLabel('Help request message').fill('  Please check the license.  ');
    await page.getByRole('button', { name: 'Send help request' }).click();

    await expect(page.locator('#help-request-feedback')).toHaveText('Help request sent.');
    await expect(page.getByLabel('Help request message')).toHaveValue('');
    await expect(page.locator('#help-requests-list .help-request-message')).toHaveText(['Please check the license.']);
    expect(sentTo(stubbed, 'POST', '/api/help-requests').map((r) => r.body)).toEqual([
      { resourceId: ORBIT_ID, message: 'Please check the license.' },
    ]);
  });

  test('when they send an empty help request, then they are asked for a message and nothing is sent', async ({ page }) => {
    const stubbed = await openLoadedWorkspace(page, workspace());

    await page.getByRole('button', { name: 'Send help request' }).click();

    await expect(page.locator('#help-request-feedback')).toHaveText('Please enter a message first.');
    expect(sentTo(stubbed, 'POST', '/api/help-requests')).toHaveLength(0);
  });

  test('when the help request is refused, then the Worker message is shown and the text is kept', async ({ page }) => {
    await openLoadedWorkspace(page, workspace(), {
      'POST /api/help-requests': () => ({ status: 403, json: { error: 'account_suspended', message: 'This account is suspended.' } }),
    });

    await page.getByLabel('Help request message').fill('Help');
    await page.getByRole('button', { name: 'Send help request' }).click();

    await expect(page.locator('#help-request-feedback')).toHaveText('This account is suspended.');
    await expect(page.getByLabel('Help request message')).toHaveValue('Help');
  });

  test('when they sign out, then the session is ended and they land on /profile/', async ({ page }) => {
    const logouts: string[] = [];
    await page.route(`${site.origin}/oauth/logout`, async (route) => {
      logouts.push(route.request().method());
      await route.fulfill({ json: { ok: true } });
    });
    await openLoadedWorkspace(page, workspace());

    await page.getByRole('button', { name: 'Sign Out', exact: true }).click();
    await page.waitForURL(`${site.origin}${base}profile/`);

    expect(logouts).toEqual(['POST']);
  });
});
