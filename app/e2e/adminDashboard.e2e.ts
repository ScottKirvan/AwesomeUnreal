import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AdminUserRecord } from '../src/lib/adminPermissions.js';
import type { ActionResult, AdminActionEntry, DeployOutcome, QueuePage, QueueSubmission } from '../src/lib/adminQueue.js';
import type { AdminPetitionEntry } from '../src/lib/maintainerControls.js';
import { expect, test, type Page } from './pageErrors.js';
import { SIGNED_OUT, sentTo, signedInAs, stubApi, type ApiAnswer, type ApiHandlers, type MeBody, type StubbedApi } from './signedInApi.js';
import { startStaticServer, type StaticServer } from './staticServer.js';

const distDir = fileURLToPath(new URL('../dist', import.meta.url));
const { scope: base } = JSON.parse(readFileSync(path.join(distDir, 'manifest.webmanifest'), 'utf8')) as { scope: string };

let site: StaticServer;

test.use({ serviceWorkers: 'block' });

test.beforeAll(async () => {
  site = await startStaticServer({ distDir, base });
});

test.afterAll(async () => {
  await site.close();
});

const EDITOR = signedInAs({ handle: 'editor.example.com', roles: ['editor'] });
const ADMIN = signedInAs({ handle: 'admin.example.com', roles: ['admin'] });
const OWNER = signedInAs({ handle: 'owner.example.com', roles: ['owner'] });
const MOD = signedInAs({ handle: 'mod.example.com', roles: ['mod'] });

const HELD: QueueSubmission = {
  id: 'held-1',
  name: 'Rope-Physics',
  nameSource: 'github',
  url: 'https://github.com/someone/rope-physics',
  subjectUrl: 'https://github.com/someone/rope-physics',
  category: 'AI',
  description: 'Verlet rope simulation for UE5.',
  status: 'held',
  statusDetail: 'It has no license, so it needs a petition.',
  resourceId: null,
  inReadme: false,
  reasons: ['held'],
  autoqa: {
    version: 1,
    runId: 77,
    evaluatedAt: '2026-12-27T10:00:00.000Z',
    rules: [{ rule: 'questionable-license', outcome: 'hold', needs: 'petition', detail: 'It has no license.' }],
    safety: { verdict: 'safe', failedChecks: [], overallScore: 81 },
    blacklist: { checked: true, against: 'submissions', rejectionsChecked: 3, matches: [] },
  },
  scores: [],
  createdAt: '2026-12-27T05:00:00.000Z',
  updatedAt: '2026-12-27T05:00:00.000Z',
  history: [],
};

const entry = (action: AdminActionEntry['action'], detail: unknown): AdminActionEntry => ({
  action,
  actorDid: 'did:plc:editor1',
  actorHandle: 'editor.example.com',
  createdAt: '2026-12-28T09:00:00.000Z',
  detail,
});

const REJECTED: QueueSubmission = {
  ...HELD,
  id: 'rejected-1',
  name: 'Miner Plugin',
  status: 'unpublished',
  statusDetail: 'Bundles a crypto miner.',
  reasons: ['rejected'],
  history: [entry('submission_reject', { from: { status: 'held' }, to: { status: 'unpublished' }, reason: 'Bundles a crypto miner.' })],
};

const queuePage = (overrides: Partial<QueuePage> = {}): QueuePage => ({
  editor: { did: 'did:plc:editor1', handle: 'editor.example.com' },
  view: 'needs_action',
  total: 1,
  offset: 0,
  limit: 50,
  submissions: [HELD],
  categories: ['AI', 'Editor Utilities'],
  deploys: true,
  ...overrides,
});

const result = (submission: QueueSubmission, deploy: DeployOutcome, inQueue = true): ActionResult => ({ submission, inQueue, deploy });

const USERS: AdminUserRecord[] = [
  { did: 'did:plc:owner1', handle: 'owner.example.com', displayName: 'Site Owner', status: 'active', roles: ['owner'], opsScopes: [] },
  { did: 'did:plc:dev1', handle: '@dev.example.com', displayName: null, status: 'active', roles: ['editor'], opsScopes: ['edit'] },
];

const SUSPENDED: AdminUserRecord = {
  did: 'did:plc:bad1',
  handle: null,
  status: 'suspended',
  suspendedReason: 'Spam.',
  roles: [],
  opsScopes: [],
};

const PETITIONS: AdminPetitionEntry[] = [
  {
    id: 'pet-1',
    itemId: 'someone-rope-abc123',
    type: 'org_claim',
    githubOrgId: null,
    replacementRepoUrl: null,
    requesterDid: 'did:plc:req1',
    requesterHandle: '@req.example.com',
    requesterDisplayName: null,
    requesterGitHubLogin: 'reqgh',
    status: 'pending',
    resolvedByDid: null,
  },
  {
    id: 'pet-2',
    itemId: 'someone-old-def456',
    type: 'replacement_repo',
    githubOrgId: '4242',
    replacementRepoUrl: 'https://github.com/someone/new',
    requesterDid: 'did:plc:req2',
    requesterHandle: null,
    requesterDisplayName: null,
    requesterGitHubLogin: null,
    status: 'pending',
    resolvedByDid: null,
  },
];

async function open(page: Page, me: MeBody, handlers: ApiHandlers = {}): Promise<StubbedApi> {
  const stubbed = await stubApi(page, site.origin, {
    'GET /api/me': () => ({ json: me }),
    'GET /api/admin/queue': () => ({ json: queuePage() }),
    ...handlers,
  });
  await page.goto(`${site.origin}${base}admin/`);
  return stubbed;
}

const adminRequests = (stubbed: StubbedApi) => stubbed.requests.filter((r) => r.path.startsWith('/api/admin/')).map((r) => `${r.method} ${r.path}`);
const tab = (page: Page, name: string) => page.locator(`[data-admin-tab="${name}"]`);
const panel = (page: Page, name: string) => page.locator(`[data-admin-panel="${name}"]`);
const card = (page: Page, id: string) => page.locator(`.queue-item[data-id="${id}"]`);
const userCard = (page: Page, list: string, did: string) => page.locator(`#${list} .admin-user-card[data-did="${did}"]`);

/** Holds the answers to one API path until `release()` is called. */
async function holdAnswers(page: Page, pathname: string, answer: () => ApiAnswer) {
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    (url) => url.origin === site.origin && url.pathname === pathname,
    async (route) => {
      await released;
      const { status, json } = answer();
      await route.fulfill({ status: status ?? 200, json });
    },
  );
  return release;
}

test.describe('given each kind of visitor on /admin/', () => {
  test('when signed out, then the dashboard shows only the queue, with no tabs, quick links or account line', async ({ page }) => {
    const stubbed = await open(page, SIGNED_OUT, { 'GET /api/admin/queue': () => ({ status: 401, json: { error: 'unauthenticated' } }) });

    await expect(page.locator('#queue-status')).toHaveText('Sign in to use the editor queue.');
    await expect(page.locator('#admin-gate')).toBeHidden();
    await expect(page.locator('#admin-dashboard')).toBeVisible();
    await expect(page.locator('[data-admin-tab]:visible')).toHaveCount(0);
    await expect(page.locator('#admin-quick-links')).toBeHidden();
    await expect(page.locator('#admin-user-meta')).toBeEmpty();
    await expect(panel(page, 'queue')).toBeVisible();
    await expect(page.locator('#queue-sign-in')).toBeVisible();
    expect(adminRequests(stubbed)).toEqual(['GET /api/admin/queue']);
  });

  test('when signed in without a staff permission, then the gate says so and nothing admin is fetched', async ({ page }) => {
    const stubbed = await open(page, signedInAs({ roles: ['maintainer'] }));

    await expect(page.locator('#admin-gate-msg')).toHaveText('This page requires Staff, Editor, Mod, or Admin permissions.');
    await expect(page.locator('#admin-gate')).toBeVisible();
    await expect(page.locator('#admin-dashboard')).toBeHidden();
    await expect(page.locator('#admin-sign-in')).toBeHidden();
    expect(adminRequests(stubbed)).toEqual([]);
  });

  test('when signed in as an editor, then only the Editor Queue tab shows, selected, with the quick links and account line', async ({ page }) => {
    const stubbed = await open(page, EDITOR);

    await expect(card(page, 'held-1')).toBeVisible();
    await expect(page.locator('#admin-gate')).toBeHidden();
    await expect(page.locator('#admin-user-meta')).toHaveText('Signed in as @editor.example.com (editor)');
    await expect(page.locator('#admin-quick-links')).toBeVisible();
    await expect(page.locator('[data-admin-tab]:visible')).toHaveText(['Editor Queue']);
    await expect(tab(page, 'queue')).toHaveAttribute('aria-selected', 'true');
    await expect(tab(page, 'queue')).toHaveClass(/is-active/);
    await expect(page.locator('[data-admin-panel]:visible')).toHaveCount(1);
    expect(adminRequests(stubbed)).toEqual(['GET /api/admin/queue']);
  });

  test('when signed in with ops and the edit scope, then the editor queue is offered', async ({ page }) => {
    await open(page, signedInAs({ handle: 'ops.example.com', roles: ['ops'], opsScopes: ['edit'] }));
    await expect(card(page, 'held-1')).toBeVisible();
    await expect(page.locator('#admin-user-meta')).toHaveText('Signed in as @ops.example.com (ops)');
    await expect(page.locator('[data-admin-tab]:visible')).toHaveText(['Editor Queue']);
  });

  test('when signed in as an admin, then all four tabs show and the queue is selected first', async ({ page }) => {
    const stubbed = await open(page, ADMIN);

    await expect(card(page, 'held-1')).toBeVisible();
    await expect(page.locator('[data-admin-tab]:visible')).toHaveText(['Editor Queue', 'Permissions & Roles', 'Moderation', 'Petitions']);
    await expect(tab(page, 'queue')).toHaveAttribute('aria-selected', 'true');
    await expect(tab(page, 'permissions')).toHaveAttribute('aria-selected', 'false');
    await expect(page.locator('#admin-quick-links')).toBeVisible();
    expect(adminRequests(stubbed)).toEqual(['GET /api/admin/queue']);
  });

  test('when signed in as a moderator, then only Moderation shows and opens, without the quick links', async ({ page }) => {
    const stubbed = await open(page, MOD, { 'GET /api/admin/users': () => ({ json: { users: USERS } }) });

    await expect(page.locator('#mod-status')).toHaveText('Showing 2 user(s).');
    await expect(page.locator('[data-admin-tab]:visible')).toHaveText(['Moderation']);
    await expect(tab(page, 'moderation')).toHaveAttribute('aria-selected', 'true');
    await expect(panel(page, 'moderation')).toBeVisible();
    await expect(page.locator('#admin-quick-links')).toBeHidden();
    expect(adminRequests(stubbed)).toEqual(['GET /api/admin/users']);
  });

  test('when signed in with ops and the petitions scope, then only Petitions shows and opens', async ({ page }) => {
    const stubbed = await open(page, signedInAs({ roles: ['ops'], opsScopes: ['petitions'] }), {
      'GET /api/admin/petitions': () => ({ json: { petitions: [] } }),
    });

    await expect(page.locator('#petitions-status')).toHaveText('No pending petitions.');
    await expect(page.locator('[data-admin-tab]:visible')).toHaveText(['Petitions']);
    await expect(tab(page, 'petitions')).toHaveAttribute('aria-selected', 'true');
    expect(adminRequests(stubbed)).toEqual(['GET /api/admin/petitions']);
    expect(sentTo(stubbed, 'GET', '/api/admin/petitions')[0].query.get('status')).toBe('pending');
  });
});

test.describe('given an admin switching tabs', () => {
  test('when a tab is opened, then it is selected, its panel alone shows, and each panel loads only the first time', async ({ page }) => {
    const stubbed = await open(page, ADMIN, {
      'GET /api/admin/users': () => ({ json: { users: USERS } }),
      'GET /api/admin/petitions': () => ({ json: { petitions: [] } }),
    });
    await expect(card(page, 'held-1')).toBeVisible();

    await tab(page, 'permissions').click();
    await expect(page.locator('#perm-status')).toHaveText('Showing 2 user(s).');
    await expect(tab(page, 'permissions')).toHaveAttribute('aria-selected', 'true');
    await expect(tab(page, 'permissions')).toHaveClass(/is-active/);
    await expect(tab(page, 'queue')).toHaveAttribute('aria-selected', 'false');
    await expect(tab(page, 'queue')).not.toHaveClass(/is-active/);
    await expect(panel(page, 'queue')).toBeHidden();
    await expect(panel(page, 'permissions')).toBeVisible();

    await tab(page, 'moderation').click();
    await expect(page.locator('#mod-status')).toHaveText('Showing 2 user(s).');
    await tab(page, 'petitions').click();
    await expect(page.locator('#petitions-status')).toHaveText('No pending petitions.');
    await tab(page, 'queue').click();
    await tab(page, 'permissions').click();
    await expect(panel(page, 'permissions')).toBeVisible();
    await expect(page.locator('[data-admin-panel]:visible')).toHaveCount(1);

    expect(adminRequests(stubbed)).toEqual(['GET /api/admin/queue', 'GET /api/admin/users', 'GET /api/admin/users', 'GET /api/admin/petitions']);
  });
});

test.describe('given an editor and the queue', () => {
  test('when nothing waits and deploys can start, then the status says only that nothing is waiting', async ({ page }) => {
    await open(page, EDITOR, { 'GET /api/admin/queue': () => ({ json: queuePage({ total: 0, submissions: [] }) }) });
    await expect(page.locator('#queue-summary')).toHaveText('0 waiting · signed in as editor.example.com');
    await expect(page.locator('#queue-status')).toHaveText('Nothing is waiting for an editor.');
    await expect(page.locator('#queue-status')).toHaveAttribute('data-kind', 'info');
    await expect(page.locator('#queue-more')).toBeHidden();
    await expect(page.locator('.queue-item')).toHaveCount(0);
  });

  test('when nothing has been rejected and deploys cannot start, then both notes show', async ({ page }) => {
    await open(page, EDITOR, {
      'GET /api/admin/queue': (request) => ({
        json: request.query.get('view') === 'rejected' ? queuePage({ view: 'rejected', total: 0, submissions: [], deploys: false }) : queuePage(),
      }),
    });
    await expect(card(page, 'held-1')).toBeVisible();
    await page.locator('[data-queue-view="rejected"]').click();
    await expect(page.locator('#queue-summary')).toHaveText('0 rejected · signed in as editor.example.com');
    await expect(page.locator('#queue-status')).toHaveText(
      'Nothing has been rejected. This site cannot start a deploy itself: changes are saved at once and show on the site at the next deploy.',
    );
  });

  test('when there are items and deploys can start, then the status is empty and the summary names the editor by DID without a handle', async ({ page }) => {
    await open(page, EDITOR, { 'GET /api/admin/queue': () => ({ json: queuePage({ editor: { did: 'did:plc:editor1', handle: null } }) }) });
    await expect(page.locator('#queue-summary')).toHaveText('1 waiting · signed in as did:plc:editor1');
    await expect(page.locator('#queue-status')).toBeEmpty();
  });

  test('when the queue asks for a page, then it sends the view, offset and page size', async ({ page }) => {
    const stubbed = await open(page, EDITOR);
    await expect(card(page, 'held-1')).toBeVisible();
    const query = sentTo(stubbed, 'GET', '/api/admin/queue')[0].query;
    expect(Object.fromEntries(query)).toEqual({ view: 'needs_action', offset: '0', limit: '50' });
  });

  test('when the admin API cannot be reached, then the queue says so as an error and offers no sign-in or more', async ({ page }) => {
    await open(page, EDITOR);
    await page.route(
      (url) => url.origin === site.origin && url.pathname === '/api/admin/queue',
      (route) => route.abort(),
    );
    await page.reload();
    await expect(page.locator('#queue-status')).toHaveText('The admin API could not be reached. Check your connection and reload the page.');
    await expect(page.locator('#queue-status')).toHaveAttribute('data-kind', 'error');
    await expect(page.locator('#queue-sign-in')).toBeHidden();
    await expect(page.locator('#queue-more')).toBeHidden();
  });

  test('when the admin API fails with or without a message, then the queue shows it or the status', async ({ page }) => {
    let withMessage = true;
    await open(page, EDITOR, {
      'GET /api/admin/queue': () => ({ status: 500, json: withMessage ? { error: 'internal', message: 'D1 is down.' } : { error: 'internal' } }),
    });
    await expect(page.locator('#queue-status')).toHaveText('D1 is down.');
    withMessage = false;
    await page.reload();
    await expect(page.locator('#queue-status')).toHaveText('The admin API answered 500.');
  });

  test('when Load more is refused because the session ended, then it says to sign in again, keeps the cards and hides Load more', async ({ page }) => {
    await open(page, EDITOR, {
      'GET /api/admin/queue': (request) =>
        request.query.get('offset') === '0'
          ? { json: queuePage({ total: 2 }) }
          : { status: 401, json: { error: 'unauthenticated' } },
    });
    await page.locator('#queue-more').click();
    await expect(page.locator('#queue-status')).toHaveText('Your session has ended. Sign in again to use the editor queue.');
    await expect(page.locator('#queue-status')).toHaveAttribute('data-kind', 'info');
    await expect(page.locator('#queue-sign-in')).toBeHidden();
    await expect(page.locator('#queue-more')).toBeHidden();
    await expect(page.locator('.queue-item')).toHaveCount(1);
  });

  test('when the view changes before the first answer arrives, then the stale answer is ignored', async ({ page }) => {
    await stubApi(page, site.origin, {
      'GET /api/me': () => ({ json: EDITOR }),
      'GET /api/admin/queue': () => ({ json: queuePage({ view: 'rejected', submissions: [REJECTED] }) }),
    });
    let held = true;
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    await page.route(
      (url) => url.origin === site.origin && url.pathname === '/api/admin/queue' && url.searchParams.get('view') === 'needs_action',
      async (route) => {
        if (held) await released;
        await route.fulfill({ json: queuePage() });
      },
    );
    await page.goto(`${site.origin}${base}admin/`);
    await expect(page.locator('#queue-more')).toBeDisabled();

    await page.locator('[data-queue-view="rejected"]').click();
    await expect(card(page, 'rejected-1')).toBeVisible();
    held = false;
    const staleAnswer = page.waitForResponse((response) => new URL(response.url()).searchParams.get('view') === 'needs_action');
    release();
    await staleAnswer;
    await page.waitForTimeout(200);
    await expect(page.locator('.queue-item')).toHaveCount(1);
    await expect(page.locator('#queue-summary')).toHaveText('1 rejected · signed in as editor.example.com');
  });

  test('when a card has history, then each entry says what was done, by whom and when; with none, History is hidden', async ({ page }) => {
    const withHistory: QueueSubmission = {
      ...HELD,
      history: [
        entry('submission_reject', { reason: 'Spam.' }),
        entry('submission_undo_reject', { to: { status: 'held' } }),
        entry('submission_edit', { changes: { name: 'x', category: 'y' } }),
        entry('submission_accept', { confirmed: 'published' }),
        { ...entry('submission_accept', null), actorHandle: null },
      ],
    };
    await open(page, EDITOR, { 'GET /api/admin/queue': () => ({ json: queuePage({ total: 2, submissions: [withHistory, { ...HELD, id: 'plain' }] }) }) });

    const lines = card(page, 'held-1').locator('.history-list li');
    await expect(lines).toHaveText([
      /^Rejected: Spam\., by editor\.example\.com on \S.+$/,
      /^Rejection undone \(back to held\), by editor\.example\.com on /,
      /^Edited name, category, by editor\.example\.com on /,
      /^Accepted \(kept as it was\), by editor\.example\.com on /,
      /^Accepted, by did:plc:editor1 on /,
    ]);
    await expect(card(page, 'held-1').locator('.item-history')).toBeVisible();
    await expect(card(page, 'plain').locator('.item-history')).toBeHidden();
  });

  test("when autoQA's outcome varies, then each line reads it", async ({ page }) => {
    const failedScan: QueueSubmission = {
      ...HELD,
      id: 'scan',
      status: 'held',
      statusDetail: null,
      autoqa: {
        ...HELD.autoqa!,
        rules: [{ rule: 'fork-of-listed', outcome: 'allow', detail: 'Fine.' }],
        safety: { verdict: 'unsafe', failedChecks: ['secrets', 'miner'] },
        blacklist: {
          checked: true,
          against: 'submissions',
          rejectionsChecked: 2,
          matches: [
            { submissionId: 's1', subjectUrl: 'https://github.com/x/y', relation: 'same', reason: 'Spam.' },
            { submissionId: 's2', subjectUrl: 'https://github.com/x/z', relation: 'fork-of-rejected', reason: null },
          ],
        },
      },
    };
    const unchecked: QueueSubmission = {
      ...HELD,
      id: 'unchecked',
      autoqa: { ...HELD.autoqa!, blacklist: { checked: false, reason: 'D1 was unavailable.' } },
    };
    await open(page, EDITOR, { 'GET /api/admin/queue': () => ({ json: queuePage({ total: 2, submissions: [failedScan, unchecked] }) }) });

    const scan = card(page, 'scan');
    await expect(scan.locator('.autoqa-rules li')).toHaveText(['Allows (fork-of-listed): Fine.']);
    await expect(scan.locator('.autoqa-safety')).toHaveText('Safety: unsafe (failed: secrets, miner).');
    await expect(scan.locator('.autoqa-blacklist')).toHaveText(
      'Blacklist: matches https://github.com/x/y (same: Spam.); https://github.com/x/z (fork-of-rejected).',
    );
    await expect(scan.locator('.autoqa-detail')).toBeEmpty();
    await expect(scan.locator('.autoqa-scores')).toBeEmpty();
    await expect(card(page, 'unchecked').locator('.autoqa-blacklist')).toHaveText('Blacklist: not checked. D1 was unavailable.');
    await expect(card(page, 'unchecked').locator('.fact-resource')).toHaveText('—');
  });

  test("when a card's category is not among the site's, then the edit form still offers it first, selected", async ({ page }) => {
    await open(page, EDITOR, { 'GET /api/admin/queue': () => ({ json: queuePage({ submissions: [{ ...HELD, category: 'Legacy' }] }) }) });
    const select = card(page, 'held-1').locator('select[name="category"]');
    await expect(select.locator('option')).toHaveText(['Legacy', 'AI', 'Editor Utilities']);
    await expect(select).toHaveValue('Legacy');
  });

  test('when the edit form is shown or typed in, then counts show and line breaks in the description are joined at once', async ({ page }) => {
    await open(page, EDITOR);
    const held = card(page, 'held-1');
    await held.locator('.item-edit summary').click();
    await expect(held.locator('.char-count[data-for="name"]')).toHaveText('12 / 100');
    await expect(held.locator('.char-count[data-for="name"]')).toHaveAttribute('data-over', 'false');
    await held.locator('textarea[name="description"]').fill('One\ntwo');
    await expect(held.locator('textarea[name="description"]')).toHaveValue('One two');
    await held.locator('input[name="name"]').fill('n'.repeat(101));
    await expect(held.locator('.char-count[data-for="name"]')).toHaveText('101 / 100');
    await expect(held.locator('.char-count[data-for="name"]')).toHaveAttribute('data-over', 'true');
  });

  test('when the undo question has no earlier status, or the earlier one was autoQA, then it says where it goes back to', async ({ page }) => {
    const noRecord: QueueSubmission = { ...REJECTED, id: 'no-record', history: [] };
    const duringAutoqa: QueueSubmission = {
      ...REJECTED,
      id: 'during-autoqa',
      history: [entry('submission_reject', { from: { status: 'autoqa' }, reason: 'Spam.' })],
    };
    await open(page, EDITOR, { 'GET /api/admin/queue': () => ({ json: queuePage({ view: 'rejected', total: 2, submissions: [noRecord, duringAutoqa] }) }) });
    await card(page, 'no-record').locator('.undo-btn').click();
    await expect(card(page, 'no-record').locator('.undo-question')).toHaveText('Undo this rejection? It goes back to the status it had before.');
    await expect(card(page, 'during-autoqa').locator('.undo-question')).toHaveText('Undo this rejection? It goes back to received.');
  });
});

test.describe('given an editor acting on a card', () => {
  test('when a change is being saved, then the card says so and its controls are disabled until the answer', async ({ page }) => {
    await open(page, EDITOR);
    const release = await holdAnswers(page, '/api/admin/submissions/held-1/accept', () => ({ json: result({ ...HELD, status: 'published' }, { status: 'not_needed' }) }));
    const held = card(page, 'held-1');

    await held.locator('.accept-btn').click();
    await expect(held.locator('.item-status')).toHaveText('Saving…');
    await expect(held.locator('.item-status')).toHaveAttribute('data-kind', 'info');
    await expect(held.locator('.accept-btn')).toBeDisabled();
    await expect(held.locator('input[name="reason"]')).toBeDisabled();
    await expect(held.locator('select[name="category"]')).toBeDisabled();
    release();
    await expect(held.locator('.item-status')).toHaveText('Saved.');
    await expect(held.locator('.item-status')).toHaveAttribute('data-kind', 'success');
    await expect(held.locator('.accept-btn')).toBeEnabled();
    await expect(held.locator('input[name="reason"]')).toBeEnabled();
  });

  test('when an accept saves but starting the deploy fails, then the card says why', async ({ page }) => {
    await open(page, EDITOR, {
      'POST /api/admin/submissions/held-1/accept': () => ({ json: result({ ...HELD, status: 'published' }, { status: 'failed', message: 'GitHub said no' }) }),
    });
    await card(page, 'held-1').locator('.accept-btn').click();
    await expect(card(page, 'held-1').locator('.item-status')).toHaveText('Saved. It shows on the site at the next deploy (starting one failed: GitHub said no).');
  });

  test('when an accept leaves the queue, then the card hides Accept', async ({ page }) => {
    await open(page, EDITOR, {
      'POST /api/admin/submissions/held-1/accept': () => ({ json: result({ ...HELD, status: 'published' }, { status: 'not_needed' }, false) }),
    });
    const held = card(page, 'held-1');
    await held.locator('.accept-btn').click();
    await expect(held.locator('.item-status')).toHaveText('Saved. It has left the queue.');
    await expect(held.locator('.accept-btn')).toBeHidden();
    await expect(held).toHaveAttribute('data-in-queue', 'false');
  });

  test('when a rejection is refused, then the card shows why as an error and stays rejectable', async ({ page }) => {
    const stubbed = await open(page, EDITOR, {
      'POST /api/admin/submissions/held-1/reject': () => ({ status: 409, json: { error: 'conflict', message: 'It changed meanwhile.' } }),
    });
    const held = card(page, 'held-1');
    await held.locator('input[name="reason"]').fill('  Spam.  ');
    await held.locator('.reject-btn').click();
    await expect(held.locator('.item-status')).toHaveText('It changed meanwhile.');
    await expect(held.locator('.item-status')).toHaveAttribute('data-kind', 'error');
    await expect(held.locator('.reject-form')).toBeVisible();
    expect(sentTo(stubbed, 'POST', '/api/admin/submissions/held-1/reject')[0].body).toEqual({ reason: '  Spam.  ' });
  });

  test('when the reason is only spaces, then nothing is sent and the reason field gets focus', async ({ page }) => {
    const stubbed = await open(page, EDITOR);
    const held = card(page, 'held-1');
    await held.locator('input[name="reason"]').fill('   ');
    await held.locator('.reject-btn').click();
    await expect(held.locator('.item-status')).toHaveText('Give a reason for rejecting it.');
    await expect(held.locator('.item-status')).toHaveAttribute('data-kind', 'error');
    await expect(held.locator('input[name="reason"]')).toBeFocused();
    expect(sentTo(stubbed, 'POST', '/api/admin/submissions/held-1/reject')).toEqual([]);
  });

  test('when a rejection cannot reach the admin API, then the card says so', async ({ page }) => {
    await open(page, EDITOR);
    await page.route(
      (url) => url.origin === site.origin && url.pathname === '/api/admin/submissions/held-1/reject',
      (route) => route.abort(),
    );
    const held = card(page, 'held-1');
    await held.locator('input[name="reason"]').fill('Spam.');
    await held.locator('.reject-btn').click();
    await expect(held.locator('.item-status')).toHaveText('The admin API could not be reached. Check your connection and reload the page.');
  });

  test('when an edit is forbidden, then the card says the account is not allowed', async ({ page }) => {
    await open(page, EDITOR, { 'PATCH /api/admin/submissions/held-1': () => ({ status: 403, json: { error: 'forbidden' } }) });
    const held = card(page, 'held-1');
    await held.locator('.item-edit summary').click();
    await held.getByRole('button', { name: 'Save' }).click();
    await expect(held.locator('.item-status')).toHaveText("This account isn't allowed to use the editor queue.");
  });

  test('when an undo takes a rejected card out of both views, then the card says it is no longer rejected', async ({ page }) => {
    await open(page, EDITOR, {
      'GET /api/admin/queue': (request) => ({
        json: request.query.get('view') === 'rejected' ? queuePage({ view: 'rejected', submissions: [REJECTED] }) : queuePage(),
      }),
      'POST /api/admin/submissions/rejected-1/undo-reject': () => ({
        json: result({ ...REJECTED, status: 'published', reasons: [], history: [] }, { status: 'not_needed' }, false),
      }),
    });
    await expect(card(page, 'held-1')).toBeVisible();
    await page.locator('[data-queue-view="rejected"]').click();
    const rejected = card(page, 'rejected-1');
    await rejected.locator('.undo-btn').click();
    await expect(rejected.locator('.undo-confirm')).toBeVisible();
    await expect(rejected.locator('.undo-btn')).toBeHidden();
    await rejected.locator('.undo-confirm-btn').click();
    await expect(rejected.locator('.item-status')).toHaveText('Saved. It is no longer rejected.');
  });
});

test.describe('given an admin on Permissions & Roles', () => {
  async function openPermissions(page: Page, me: MeBody, handlers: ApiHandlers = {}) {
    const stubbed = await open(page, me, { 'GET /api/admin/users': () => ({ json: { users: USERS } }), ...handlers });
    await tab(page, 'permissions').click();
    return stubbed;
  }

  test('when it loads, then the site owner and every user show with their roles, scopes and status', async ({ page }) => {
    await openPermissions(page, ADMIN);
    await expect(page.locator('#perm-status')).toHaveText('Showing 2 user(s).');
    await expect(page.locator('#perm-site-owner')).toHaveText('Site Owner: @owner.example.com');
    await expect(page.locator('#perm-site-owner')).toBeVisible();

    const owner = userCard(page, 'perm-user-list', 'did:plc:owner1');
    await expect(owner.locator('.admin-user-identity')).toHaveText('@owner.example.com · Site Owner');
    await expect(owner.locator('.admin-user-did')).toHaveText('did:plc:owner1');
    await expect(owner.locator('.admin-user-badges .badge')).toHaveText(['Owner', 'active']);
    const dev = userCard(page, 'perm-user-list', 'did:plc:dev1');
    await expect(dev.locator('.admin-user-identity')).toHaveText('@dev.example.com');
    await expect(dev.locator('.admin-status-badge')).toHaveClass(/badge-green/);
    await expect(dev.locator('.admin-toggle-section h3')).toHaveText(['Roles', 'Ops Scopes']);
    await expect(dev.locator('[data-role]')).toHaveCount(5);
    await expect(dev.locator('[data-scope]')).toHaveCount(7);
    await expect(dev.locator('[data-role="editor"]')).toBeChecked();
    await expect(dev.locator('[data-role="mod"]')).not.toBeChecked();
    await expect(dev.locator('[data-scope="edit"]')).toBeChecked();
    await expect(dev.locator('[data-role="admin"]')).toBeDisabled();
    await expect(dev.locator('label:has([data-role="admin"])')).toHaveAttribute('title', 'Only owners can grant or revoke admin.');
    await expect(dev.locator('label:has([data-role="admin"])')).toHaveClass(/is-disabled/);
  });

  test('when the viewer is an owner, then admin can be toggled', async ({ page }) => {
    await openPermissions(page, OWNER);
    await expect(userCard(page, 'perm-user-list', 'did:plc:dev1').locator('[data-role="admin"]')).toBeEnabled();
  });

  test('when a role is granted, then it is sent and the row says so', async ({ page }) => {
    const stubbed = await openPermissions(page, ADMIN, { 'POST /api/admin/roles': () => ({ json: { ok: true, roles: ['editor', 'mod'] } }) });
    const dev = userCard(page, 'perm-user-list', 'did:plc:dev1');
    await dev.locator('[data-role="mod"]').check();
    await expect(dev.locator('.row-status')).toHaveText('Granted role mod.');
    await expect(dev.locator('.row-status')).toHaveAttribute('data-kind', 'success');
    await expect(dev.locator('[data-role="mod"]')).toBeEnabled();
    expect(sentTo(stubbed, 'POST', '/api/admin/roles').map((r) => r.body)).toEqual([{ did: 'did:plc:dev1', role: 'mod', grant: true }]);
  });

  test('when revoking a role fails, then the box goes back and the row shows why', async ({ page }) => {
    const stubbed = await openPermissions(page, ADMIN, { 'POST /api/admin/roles': () => ({ status: 403, json: { error: 'forbidden', message: 'Not yours.' } }) });
    const dev = userCard(page, 'perm-user-list', 'did:plc:dev1');
    // click(), not uncheck(): the refusal re-checks the box before uncheck() could see it change.
    await dev.locator('[data-role="editor"]').click();
    await expect(dev.locator('.row-status')).toHaveText('Not yours.');
    await expect(dev.locator('.row-status')).toHaveAttribute('data-kind', 'error');
    await expect(dev.locator('[data-role="editor"]')).toBeChecked();
    expect(sentTo(stubbed, 'POST', '/api/admin/roles').map((r) => r.body)).toEqual([{ did: 'did:plc:dev1', role: 'editor', grant: false }]);
  });

  test('when a scope is revoked, then it is sent and the row says so; when granting one fails, the box goes back', async ({ page }) => {
    let fail = false;
    const stubbed = await openPermissions(page, ADMIN, {
      'POST /api/admin/ops-scopes': () => (fail ? { status: 500, json: { error: 'internal' } } : { json: { ok: true } }),
    });
    const dev = userCard(page, 'perm-user-list', 'did:plc:dev1');
    await dev.locator('[data-scope="edit"]').uncheck();
    await expect(dev.locator('.row-status')).toHaveText('Revoked ops scope edit.');
    fail = true;
    await dev.locator('[data-scope="mod"]').click();
    await expect(dev.locator('.row-status')).toHaveText('Admin API returned status 500.');
    await expect(dev.locator('[data-scope="mod"]')).not.toBeChecked();
    await expect(dev.locator('[data-scope="mod"]')).toBeEnabled();
    expect(sentTo(stubbed, 'POST', '/api/admin/ops-scopes').map((r) => r.body)).toEqual([
      { did: 'did:plc:dev1', scope: 'edit', grant: false },
      { did: 'did:plc:dev1', scope: 'mod', grant: true },
    ]);
  });

  test('when a search is made, then it is sent, the owner line stays, and no match says so', async ({ page }) => {
    const stubbed = await openPermissions(page, ADMIN, {
      'GET /api/admin/users': (request) => ({ json: { users: request.query.get('q') ? [] : USERS } }),
    });
    await expect(page.locator('#perm-status')).toHaveText('Showing 2 user(s).');
    await page.locator('#perm-search-input').fill('  nobody ');
    await page.locator('#perm-search-form button[type="submit"]').click();
    await expect(page.locator('#perm-status')).toHaveText('No matching users found.');
    await expect(page.locator('#perm-user-list .admin-user-card')).toHaveCount(0);
    await expect(page.locator('#perm-site-owner')).toHaveText('Site Owner: @owner.example.com');
    expect(sentTo(stubbed, 'GET', '/api/admin/users').map((r) => r.query.get('q'))).toEqual([null, 'nobody']);
  });

  test('when no owner is listed, then the owner line stays hidden; when loading fails, the list empties and the error shows', async ({ page }) => {
    let fail = false;
    await openPermissions(page, ADMIN, {
      'GET /api/admin/users': () => (fail ? { status: 403, json: { error: 'forbidden' } } : { json: { users: [USERS[1]] } }),
    });
    await expect(page.locator('#perm-status')).toHaveText('Showing 1 user(s).');
    await expect(page.locator('#perm-site-owner')).toBeHidden();
    fail = true;
    await page.locator('#perm-search-form button[type="submit"]').click();
    await expect(page.locator('#perm-status')).toHaveText('You do not have permission to perform this action.');
    await expect(page.locator('#perm-status')).toHaveAttribute('data-kind', 'error');
    await expect(page.locator('#perm-user-list .admin-user-card')).toHaveCount(0);
  });
});

test.describe('given a moderator on Moderation', () => {
  async function openModeration(page: Page, handlers: ApiHandlers = {}) {
    return open(page, MOD, { 'GET /api/admin/users': () => ({ json: { users: [USERS[1], SUSPENDED] } }), ...handlers });
  }

  test('when it loads, then active accounts offer a reason and Suspend, and suspended ones their reason and Unsuspend', async ({ page }) => {
    await openModeration(page);
    const dev = userCard(page, 'mod-user-list', 'did:plc:dev1');
    await expect(dev.locator('.admin-mod-reason')).toHaveAttribute('aria-label', 'Suspension reason for @dev.example.com');
    await expect(dev.locator('.admin-mod-actions button')).toHaveText(['Suspend']);
    const bad = userCard(page, 'mod-user-list', 'did:plc:bad1');
    await expect(bad.locator('.admin-user-identity')).toHaveText('did:plc:bad1');
    await expect(bad.locator('.admin-status-badge')).toHaveText('suspended');
    await expect(bad.locator('.admin-status-badge')).toHaveClass(/badge-red/);
    await expect(bad.locator('.admin-mod-actions p')).toHaveText('Reason: Spam.');
    await expect(bad.locator('.admin-mod-actions button')).toHaveText(['Unsuspend']);
  });

  test('when suspending without a reason, then nothing is sent; with one, it is sent and the card turns suspended', async ({ page }) => {
    const stubbed = await openModeration(page, { 'POST /api/admin/moderation': () => ({ json: { ok: true, status: 'suspended' } }) });
    const dev = userCard(page, 'mod-user-list', 'did:plc:dev1');
    await dev.getByRole('button', { name: 'Suspend' }).click();
    await expect(dev.locator('.row-status')).toHaveText('Enter a reason before suspending.');
    await expect(dev.locator('.admin-mod-reason')).toBeFocused();
    expect(sentTo(stubbed, 'POST', '/api/admin/moderation')).toEqual([]);

    await dev.locator('.admin-mod-reason').fill('  Abuse.  ');
    await dev.getByRole('button', { name: 'Suspend' }).click();
    await expect(dev.locator('.row-status')).toHaveText('Account suspended.');
    await expect(dev.locator('.admin-status-badge')).toHaveText('suspended');
    await expect(dev.locator('.admin-status-badge')).toHaveClass(/badge-red/);
    await expect(dev.locator('.admin-mod-actions p')).toHaveText('Reason: Abuse.');
    await expect(dev.locator('.admin-mod-actions button')).toHaveText(['Unsuspend']);
    expect(sentTo(stubbed, 'POST', '/api/admin/moderation').map((r) => r.body)).toEqual([{ did: 'did:plc:dev1', action: 'suspend', reason: 'Abuse.' }]);
  });

  test('when unsuspending, then it is sent and the card turns active again', async ({ page }) => {
    const stubbed = await openModeration(page, { 'POST /api/admin/moderation': () => ({ json: { ok: true } }) });
    const bad = userCard(page, 'mod-user-list', 'did:plc:bad1');
    await bad.getByRole('button', { name: 'Unsuspend' }).click();
    await expect(bad.locator('.row-status')).toHaveText('Account unsuspended.');
    await expect(bad.locator('.admin-status-badge')).toHaveText('active');
    await expect(bad.locator('.admin-status-badge')).toHaveClass(/badge-green/);
    await expect(bad.locator('.admin-mod-actions button')).toHaveText(['Suspend']);
    await expect(bad.locator('.admin-mod-reason')).toHaveAttribute('aria-label', 'Suspension reason for did:plc:bad1');
    expect(sentTo(stubbed, 'POST', '/api/admin/moderation').map((r) => r.body)).toEqual([{ did: 'did:plc:bad1', action: 'unsuspend' }]);
  });

  test('when suspending or unsuspending fails, then the row shows why and the card is unchanged', async ({ page }) => {
    await openModeration(page, { 'POST /api/admin/moderation': () => ({ status: 409, json: { error: 'conflict', message: 'Cannot suspend staff.' } }) });
    const dev = userCard(page, 'mod-user-list', 'did:plc:dev1');
    await dev.locator('.admin-mod-reason').fill('Abuse.');
    await dev.getByRole('button', { name: 'Suspend' }).click();
    await expect(dev.locator('.row-status')).toHaveText('Cannot suspend staff.');
    await expect(dev.locator('.row-status')).toHaveAttribute('data-kind', 'error');
    await expect(dev.locator('.admin-status-badge')).toHaveText('active');
    await expect(dev.getByRole('button', { name: 'Suspend' })).toBeEnabled();
    await expect(dev.locator('.admin-mod-reason')).toBeEnabled();

    const bad = userCard(page, 'mod-user-list', 'did:plc:bad1');
    await bad.getByRole('button', { name: 'Unsuspend' }).click();
    await expect(bad.locator('.row-status')).toHaveText('Cannot suspend staff.');
    await expect(bad.getByRole('button', { name: 'Unsuspend' })).toBeEnabled();
  });

  test('when a search finds nobody or fails, then the status says so', async ({ page }) => {
    let fail = false;
    const stubbed = await openModeration(page, {
      'GET /api/admin/users': (request) => (fail ? { status: 500, json: { error: 'internal', message: 'Boom.' } } : { json: { users: request.query.get('q') ? [] : [USERS[1]] } }),
    });
    await expect(page.locator('#mod-status')).toHaveText('Showing 1 user(s).');
    await page.locator('#mod-search-input').fill('ghost');
    await page.locator('#mod-search-form button[type="submit"]').click();
    await expect(page.locator('#mod-status')).toHaveText('No matching users found.');
    fail = true;
    await page.locator('#mod-search-form button[type="submit"]').click();
    await expect(page.locator('#mod-status')).toHaveText('Boom.');
    await expect(page.locator('#mod-status')).toHaveAttribute('data-kind', 'error');
    expect(sentTo(stubbed, 'GET', '/api/admin/users').map((r) => r.query.get('q'))).toEqual([null, 'ghost', 'ghost']);
  });
});

test.describe('given petitions staff on Petitions', () => {
  const PETITIONER = signedInAs({ roles: ['ops'], opsScopes: ['petitions'] });

  test('when it loads, then each petition shows its type, listing and requester details that are known', async ({ page }) => {
    await open(page, PETITIONER, { 'GET /api/admin/petitions': () => ({ json: { petitions: PETITIONS } }) });
    await expect(page.locator('#petitions-status')).toHaveText('Showing 2 pending petition(s).');
    const cards = page.locator('.admin-petition-card');
    await expect(cards.locator('strong')).toHaveText(['org_claim · someone-rope-abc123', 'replacement_repo · someone-old-def456']);
    await expect(cards.locator('.admin-petition-head .badge')).toHaveText(['org_claim', 'replacement_repo']);
    await expect(cards.nth(0).locator('dt')).toHaveText(['Listing ID', 'Requester Handle', 'Requester DID', 'GitHub Login']);
    await expect(cards.nth(0).locator('dd')).toHaveText(['someone-rope-abc123', '@req.example.com', 'did:plc:req1', '@reqgh']);
    await expect(cards.nth(1).locator('dt')).toHaveText(['Listing ID', 'Requester DID', 'GitHub Org ID', 'Replacement Repo']);
    await expect(cards.nth(1).locator('dd')).toHaveText(['someone-old-def456', 'did:plc:req2', '4242', 'https://github.com/someone/new']);
    await expect(cards.nth(0).getByRole('button')).toHaveText(['Approve', 'Deny']);
  });

  test('when petitions are approved and denied, then each is sent, leaves the list, and the count follows', async ({ page }) => {
    const stubbed = await open(page, PETITIONER, {
      'GET /api/admin/petitions': () => ({ json: { petitions: PETITIONS } }),
      'POST /api/admin/petitions/pet-1/resolve': () => ({ json: { id: 'pet-1', status: 'approved' } }),
      'POST /api/admin/petitions/pet-2/resolve': () => ({ json: { id: 'pet-2', status: 'denied' } }),
    });
    await page.locator('.admin-petition-card').nth(0).getByRole('button', { name: 'Approve' }).click();
    await expect(page.locator('#petitions-status')).toHaveText('Showing 1 pending petition(s).');
    await expect(page.locator('#petitions-status')).toHaveAttribute('data-kind', 'success');
    await expect(page.locator('.admin-petition-card')).toHaveCount(1);
    await page.locator('.admin-petition-card').getByRole('button', { name: 'Deny' }).click();
    await expect(page.locator('#petitions-status')).toHaveText('No pending petitions.');
    await expect(page.locator('.admin-petition-card')).toHaveCount(0);
    expect(sentTo(stubbed, 'POST', '/api/admin/petitions/pet-1/resolve')[0].body).toEqual({ decision: 'approved' });
    expect(sentTo(stubbed, 'POST', '/api/admin/petitions/pet-2/resolve')[0].body).toEqual({ decision: 'denied' });
  });

  test('when a decision is being saved, then both buttons are disabled; when it fails, the row shows why and they return', async ({ page }) => {
    await open(page, PETITIONER, {
      'GET /api/admin/petitions': () => ({ json: { petitions: [PETITIONS[0]] } }),
    });
    const release = await holdAnswers(page, '/api/admin/petitions/pet-1/resolve', () => ({ status: 409, json: { error: 'conflict', message: 'Already resolved.' } }));
    const petition = page.locator('.admin-petition-card');
    await petition.getByRole('button', { name: 'Deny' }).click();
    await expect(petition.locator('.row-status')).toHaveText('Denying…');
    await expect(petition.getByRole('button', { name: 'Approve' })).toBeDisabled();
    await expect(petition.getByRole('button', { name: 'Deny' })).toBeDisabled();
    release();
    await expect(petition.locator('.row-status')).toHaveText('Already resolved.');
    await expect(petition.locator('.row-status')).toHaveAttribute('data-kind', 'error');
    await expect(petition.getByRole('button', { name: 'Approve' })).toBeEnabled();
    await expect(petition.getByRole('button', { name: 'Deny' })).toBeEnabled();
  });

  test('when loading petitions fails, then the status shows why', async ({ page }) => {
    await open(page, PETITIONER, { 'GET /api/admin/petitions': () => ({ status: 500, json: { error: 'internal' } }) });
    await expect(page.locator('#petitions-status')).toHaveText('Failed to load petitions.');
    await expect(page.locator('#petitions-status')).toHaveAttribute('data-kind', 'error');
    await expect(page.locator('.admin-petition-card')).toHaveCount(0);
  });
});
