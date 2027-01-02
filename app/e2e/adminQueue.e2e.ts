import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page, type Route } from '@playwright/test';
import type { ActionResult, DeployOutcome, QueuePage, QueueSubmission } from '../src/lib/adminQueue.js';
import { SIGNED_OUT, signedInAs, type MeBody } from './signedInApi.js';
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
  scores: [
    { id: 'safety', label: 'Safety', score: 100 },
    { id: 'style', label: 'UE Style', score: 62 },
  ],
  createdAt: '2026-12-27T05:00:00.000Z',
  updatedAt: '2026-12-27T05:00:00.000Z',
  history: [],
};

const TYPED: QueueSubmission = {
  ...HELD,
  id: 'typed-1',
  name: 'Fab Tools',
  nameSource: 'submitter',
  url: 'https://www.fab.com/listings/tools',
  subjectUrl: 'https://www.fab.com/listings/tools',
  status: 'held',
  statusDetail: 'Not a GitHub repository.',
  reasons: ['held', 'typed_name'],
  autoqa: { ...HELD.autoqa!, rules: [], safety: { verdict: 'not_scanned', failedChecks: [] } },
  scores: [],
  createdAt: '2026-12-27T06:00:00.000Z',
};

const FAILED: QueueSubmission = {
  ...HELD,
  id: 'failed-1',
  name: 'Broken',
  status: 'autoqa_failed',
  statusDetail: 'autoQA run 9 stopped before it finished.',
  reasons: ['autoqa_failed'],
  autoqa: null,
  scores: [],
  createdAt: '2026-12-27T04:00:00.000Z',
};

const page1 = (overrides: Partial<QueuePage> = {}): QueuePage => ({
  editor: { did: 'did:plc:editor1', handle: 'editor.example.com' },
  view: 'needs_action',
  total: 3,
  offset: 0,
  limit: 50,
  submissions: [TYPED, HELD, FAILED],
  categories: ['AI', 'Editor Utilities'],
  deploys: false,
  ...overrides,
});

interface Sent {
  method: string;
  path: string;
  body: unknown;
}

const EDITOR = signedInAs({ handle: 'editor.example.com', roles: ['editor'] });

async function stubApi(
  page: Page,
  options: { me?: MeBody; queue?: (url: URL) => { status?: number; json: unknown }; act?: (sent: Sent) => { status?: number; json: unknown } } = {},
) {
  const sent: Sent[] = [];
  await page.route(
    (url) => url.origin === site.origin && url.pathname === '/api/me',
    (route: Route) => route.fulfill({ json: options.me ?? EDITOR }),
  );
  await page.route(
    (url) => url.origin === site.origin && url.pathname.startsWith('/api/admin/'),
    async (route: Route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname === '/api/admin/queue') {
        const answer = options.queue?.(url) ?? { json: page1() };
        await route.fulfill({ status: answer.status ?? 200, json: answer.json });
        return;
      }
      const entry = { method: request.method(), path: url.pathname, body: request.postData() ? JSON.parse(request.postData()!) : null };
      sent.push(entry);
      const answer = options.act?.(entry) ?? { status: 500, json: { error: 'unexpected' } };
      await route.fulfill({ status: answer.status ?? 200, json: answer.json });
    },
  );
  return sent;
}

const result = (submission: QueueSubmission, deploy: DeployOutcome, inQueue = true): ActionResult => ({ submission, inQueue, deploy });
const item = (page: Page, id: string) => page.locator(`.queue-item[data-id="${id}"]`);

test.describe('given an editor on /admin/', () => {
  test('when the queue loads, then every waiting submission is shown newest first with why it waits', async ({ page }) => {
    await stubApi(page);
    await page.goto(`${site.origin}${base}admin/`);

    await expect(page.locator('.queue-item')).toHaveCount(3);
    await expect(page.locator('.item-link')).toHaveText(['Fab Tools', 'Rope-Physics', 'Broken']);
    await expect(page.locator('#queue-summary')).toHaveText('3 waiting · signed in as editor.example.com');
    await expect(item(page, 'typed-1').locator('.badge')).toHaveText(['Held by autoQA', 'Name typed by the submitter']);
    await expect(item(page, 'failed-1').locator('.badge')).toHaveText(['autoQA could not finish']);
  });

  test("when it shows a submission, then its URL, category, description, name source, autoQA's outcome and timestamps are there", async ({ page }) => {
    await stubApi(page);
    await page.goto(`${site.origin}${base}admin/`);

    const held = item(page, 'held-1');
    await expect(held.locator('.item-link')).toHaveAttribute('href', HELD.url);
    await expect(held.locator('.fact-category')).toHaveText('AI');
    await expect(held.locator('.item-description')).toHaveText(HELD.description);
    await expect(held.locator('.fact-name-source')).toHaveText('GitHub');
    await expect(item(page, 'typed-1').locator('.fact-name-source')).toHaveText('Typed by the submitter');
    await expect(held.locator('.autoqa-detail')).toHaveText(HELD.statusDetail!);
    await expect(held.locator('.autoqa-rules li')).toHaveText(['Holds (questionable-license, needs petition): It has no license.']);
    await expect(held.locator('.autoqa-safety')).toHaveText('Safety: safe, overall score 81.');
    await expect(held.locator('.autoqa-blacklist')).toHaveText('Blacklist: no match among 3 rejections.');
    await expect(held.locator('.autoqa-scores')).toHaveText('Scores: Safety 100, UE Style 62.');
    await expect(held.locator('.fact-created')).not.toBeEmpty();
    await expect(item(page, 'failed-1').locator('.autoqa-safety')).toHaveText('Safety: not recorded (autoQA left no outcome).');
  });

  test('when the Worker cannot start deploys, then the page says changes show at the next deploy', async ({ page }) => {
    await stubApi(page);
    await page.goto(`${site.origin}${base}admin/`);
    await expect(page.locator('#queue-status')).toContainText('show on the site at the next deploy');
  });

  test('when the editor accepts one and no deploy can start, then it is sent and the card says it shows at the next deploy', async ({ page }) => {
    const sent = await stubApi(page, {
      act: () => ({ json: result({ ...HELD, status: 'published', resourceId: 'someone-rope-physics-abc123', reasons: ['pending'] }, { status: 'not_configured' }) }),
    });
    await page.goto(`${site.origin}${base}admin/`);

    await item(page, 'held-1').locator('.accept-btn').click();
    await expect(item(page, 'held-1').locator('.item-status')).toHaveText('Saved. It shows on the site at the next deploy.');
    expect(sent).toEqual([{ method: 'POST', path: '/api/admin/submissions/held-1/accept', body: {} }]);
    await expect(item(page, 'held-1').locator('.fact-status')).toHaveText('published');
    await expect(item(page, 'held-1').locator('.badge')).toHaveText(['Published, not yet in the README']);
  });

  test('when the editor accepts one and a deploy starts, then the card says so', async ({ page }) => {
    await stubApi(page, { act: () => ({ json: result({ ...HELD, status: 'published', reasons: ['pending'] }, { status: 'started' }) }) });
    await page.goto(`${site.origin}${base}admin/`);
    await item(page, 'held-1').locator('.accept-btn').click();
    await expect(item(page, 'held-1').locator('.item-status')).toContainText('A deploy has started');
  });

  test('when the editor rejects without a reason, then nothing is sent; with one, it is sent and the card leaves the queue', async ({ page }) => {
    const sent = await stubApi(page, {
      act: () => ({ json: result({ ...HELD, status: 'unpublished', statusDetail: 'Bundles a miner.', reasons: [] }, { status: 'not_needed' }, false) }),
    });
    await page.goto(`${site.origin}${base}admin/`);
    const held = item(page, 'held-1');

    await held.locator('.reject-btn').click();
    await expect(held.locator('.item-status')).toHaveText('Give a reason for rejecting it.');
    expect(sent).toEqual([]);

    await held.locator('input[name="reason"]').fill('Bundles a miner.');
    await held.locator('.reject-btn').click();
    await expect(held.locator('.item-status')).toHaveText('Saved. It has left the queue.');
    expect(sent).toEqual([{ method: 'POST', path: '/api/admin/submissions/held-1/reject', body: { reason: 'Bundles a miner.' } }]);
    await expect(held.locator('.accept-btn')).toBeHidden();
    await expect(held.locator('.reject-form')).toBeHidden();
  });

  test('when the editor corrects the name, description and category, then the edit is sent', async ({ page }) => {
    const sent = await stubApi(page, {
      act: (entry) => ({ json: result({ ...HELD, ...(entry.body as object) }, { status: 'not_needed' }) }),
    });
    await page.goto(`${site.origin}${base}admin/`);
    const held = item(page, 'held-1');

    await held.locator('.item-edit summary').click();
    await held.locator('input[name="name"]').fill('Rope Physics');
    await held.locator('textarea[name="description"]').fill('Verlet rope\nsimulation.');
    await held.locator('select[name="category"]').selectOption('Editor Utilities');
    await held.getByRole('button', { name: 'Save' }).click();

    await expect(held.locator('.item-status')).toHaveText('Saved.');
    expect(sent).toEqual([
      { method: 'PATCH', path: '/api/admin/submissions/held-1', body: { name: 'Rope Physics', description: 'Verlet rope simulation.', category: 'Editor Utilities' } },
    ]);
    await expect(held.locator('.item-link')).toHaveText('Rope Physics');
  });

  test("when the description is over the form's 300 characters, then the count turns red and nothing is sent", async ({ page }) => {
    const sent = await stubApi(page);
    await page.goto(`${site.origin}${base}admin/`);
    const held = item(page, 'held-1');

    await held.locator('.item-edit summary').click();
    await held.locator('textarea[name="description"]').fill('x'.repeat(301));
    await expect(held.locator('.char-count[data-for="description"]')).toHaveText('301 / 300');
    await expect(held.locator('.char-count[data-for="description"]')).toHaveAttribute('data-over', 'true');
    await held.getByRole('button', { name: 'Save' }).click();
    expect(sent).toEqual([]);
  });

  test('when a change is refused, then the card shows why', async ({ page }) => {
    await stubApi(page, { act: () => ({ status: 409, json: { error: 'duplicate', message: 'Another submission for this resource is already pending.' } }) });
    await page.goto(`${site.origin}${base}admin/`);
    await item(page, 'failed-1').locator('.accept-btn').click();
    await expect(item(page, 'failed-1').locator('.item-status')).toHaveText('Another submission for this resource is already pending.');
  });

  test('when more are waiting than one page holds, then Load more fetches the next page', async ({ page }) => {
    const offsets: string[] = [];
    await stubApi(page, {
      queue: (url) => {
        offsets.push(url.searchParams.get('offset') ?? '');
        return url.searchParams.get('offset') === '0'
          ? { json: page1({ total: 4, submissions: [TYPED, HELD, FAILED] }) }
          : { json: page1({ total: 4, offset: 3, submissions: [{ ...HELD, id: 'older', name: 'Older' }] }) };
      },
    });
    await page.goto(`${site.origin}${base}admin/`);
    await expect(page.locator('.queue-item')).toHaveCount(3);
    await page.locator('#queue-more').click();
    await expect(page.locator('.queue-item')).toHaveCount(4);
    await expect(page.locator('#queue-more')).toBeHidden();
    expect(offsets).toEqual(['0', '3']);
  });
});

const REJECTED: QueueSubmission = {
  ...HELD,
  id: 'rejected-1',
  name: 'Miner Plugin',
  status: 'unpublished',
  statusDetail: 'Bundles a crypto miner.',
  reasons: ['rejected'],
  history: [
    {
      action: 'submission_reject',
      actorDid: 'did:plc:editor1',
      actorHandle: 'editor.example.com',
      createdAt: '2026-12-28T09:00:00.000Z',
      detail: { from: { status: 'held', statusDetail: HELD.statusDetail, resourceId: null }, to: { status: 'unpublished' }, reason: 'Bundles a crypto miner.' },
    },
  ],
};

const rejectedPage = (overrides: Partial<QueuePage> = {}) => page1({ view: 'rejected', total: 1, submissions: [REJECTED], ...overrides });
const byView = (url: URL) => ({ json: url.searchParams.get('view') === 'rejected' ? rejectedPage() : page1() });

test.describe('given an editor looking at rejected submissions', () => {
  test('when the queue loads, then it holds only what needs action, and no card offers an undo', async ({ page }) => {
    const views: (string | null)[] = [];
    await stubApi(page, { queue: (url) => (views.push(url.searchParams.get('view')), byView(url)) });
    await page.goto(`${site.origin}${base}admin/`);

    await expect(page.locator('.queue-item')).toHaveCount(3);
    await expect(page.locator('[data-queue-view="needs_action"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.undo-btn:visible')).toHaveCount(0);
    expect(views).toEqual(['needs_action']);
  });

  test('when the editor opens Rejected, then the rejected ones are listed with their reason and an undo', async ({ page }) => {
    const views: (string | null)[] = [];
    await stubApi(page, { queue: (url) => (views.push(url.searchParams.get('view')), byView(url)) });
    await page.goto(`${site.origin}${base}admin/`);
    await expect(page.locator('.queue-item')).toHaveCount(3);

    await page.locator('[data-queue-view="rejected"]').click();
    await expect(page.locator('.queue-item')).toHaveCount(1);
    await expect(page.locator('[data-queue-view="rejected"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#queue-summary')).toHaveText('1 rejected · signed in as editor.example.com');
    const card = item(page, 'rejected-1');
    await expect(card.locator('.badge')).toHaveText(['Rejected by an editor']);
    await expect(card.locator('.autoqa-detail')).toHaveText('Rejected: Bundles a crypto miner.');
    await expect(card.locator('.undo-btn')).toBeVisible();
    await expect(card.locator('.accept-btn')).toBeHidden();
    await expect(card.locator('.reject-form')).toBeHidden();

    await page.locator('[data-queue-view="needs_action"]').click();
    await expect(page.locator('.queue-item')).toHaveCount(3);
    expect(views).toEqual(['needs_action', 'rejected', 'needs_action']);
  });

  test('when the editor undoes one, then it asks first, Cancel sends nothing, and confirming restores it to the queue', async ({ page }) => {
    const sent = await stubApi(page, { queue: byView, act: () => ({ json: result({ ...HELD, id: 'rejected-1', name: 'Miner Plugin' }, { status: 'not_needed' }) }) });
    await page.goto(`${site.origin}${base}admin/`);
    await page.locator('[data-queue-view="rejected"]').click();
    const card = item(page, 'rejected-1');

    await card.locator('.undo-btn').click();
    await expect(card.locator('.undo-question')).toHaveText('Undo this rejection? It goes back to held.');
    await card.locator('.undo-cancel-btn').click();
    await expect(card.locator('.undo-confirm')).toBeHidden();
    expect(sent).toEqual([]);

    await card.locator('.undo-btn').click();
    await card.locator('.undo-confirm-btn').click();
    await expect(card.locator('.item-status')).toHaveText('Saved. It is back in the editor queue.');
    expect(sent).toEqual([{ method: 'POST', path: '/api/admin/submissions/rejected-1/undo-reject', body: {} }]);
    await expect(card.locator('.fact-status')).toHaveText('held');
    await expect(card.locator('.undo-btn')).toBeHidden();
    await expect(card.locator('.reject-form')).toBeVisible();
  });

  test('when an undo restores a listing and no deploy can start, then the card says it shows at the next deploy', async ({ page }) => {
    const restored: QueueSubmission = { ...HELD, id: 'rejected-1', status: 'published', statusDetail: null, resourceId: 'someone-miner-abc123', reasons: ['pending'] };
    await stubApi(page, { queue: byView, act: () => ({ json: result(restored, { status: 'not_configured' }) }) });
    await page.goto(`${site.origin}${base}admin/`);
    await page.locator('[data-queue-view="rejected"]').click();
    const card = item(page, 'rejected-1');

    await card.locator('.undo-btn').click();
    await card.locator('.undo-confirm-btn').click();
    await expect(card.locator('.item-status')).toHaveText('Saved. It shows on the site at the next deploy. It is back in the editor queue.');
  });

  test('when the undo is refused, then the card shows why and stays rejected', async ({ page }) => {
    const message = "No record of this rejection says what the submission was before it, so it can't be undone.";
    await stubApi(page, { queue: byView, act: () => ({ status: 409, json: { error: 'rejection_not_found', message } }) });
    await page.goto(`${site.origin}${base}admin/`);
    await page.locator('[data-queue-view="rejected"]').click();
    const card = item(page, 'rejected-1');

    await card.locator('.undo-btn').click();
    await card.locator('.undo-confirm-btn').click();
    await expect(card.locator('.item-status')).toHaveText(message);
    await expect(card.locator('.fact-status')).toHaveText('unpublished');
    await expect(card.locator('.undo-btn')).toBeVisible();
  });
});

test.describe('given the admin API refuses', () => {
  test('when the visitor is signed out, then the gate offers the site sign-in, which returns to /admin/', async ({ page }) => {
    await stubApi(page, { me: SIGNED_OUT, queue: () => ({ status: 401, json: { error: 'unauthenticated' } }) });
    const logins: string[] = [];
    await page.route(
      (url) => url.origin === site.origin && url.pathname === '/oauth/login',
      async (route) => {
        logins.push(route.request().url());
        await route.fulfill({ status: 200, contentType: 'text/html', body: 'signing in' });
      },
    );
    await page.goto(`${site.origin}${base}admin/`);

    await expect(page.locator('#admin-gate-msg')).toHaveText('This page requires Staff, Editor, Mod, or Admin permissions.');
    await expect(page.locator('.queue-item')).toHaveCount(0);
    await page.locator('#admin-gate').getByRole('button', { name: 'Sign in with ATProto', exact: true }).click();
    await expect(page.locator('#login-dialog')).toBeVisible();
    await page.locator('#login-handle-input').fill('editor.example.com');
    await page.locator('#login-submit-btn').click();
    await expect.poll(() => logins.length).toBe(1);
    const login = new URL(logins[0]);
    expect(login.searchParams.get('handle')).toBe('editor.example.com');
    expect(login.searchParams.get('returnTo')).toBe(`${base}admin/`);
  });

  test("when the signed-in account lacks the permission, then the page says it isn't allowed and offers no sign-in", async ({ page }) => {
    await stubApi(page, { queue: () => ({ status: 403, json: { error: 'forbidden' } }) });
    await page.goto(`${site.origin}${base}admin/`);
    await expect(page.locator('#queue-status')).toHaveText("This account isn't allowed to use the editor queue.");
    await expect(page.locator('#queue-sign-in')).toBeHidden();
    await expect(page.locator('.queue-item')).toHaveCount(0);
  });

  test('when the signed-in account is suspended, then the page says so', async ({ page }) => {
    await stubApi(page, { queue: () => ({ status: 403, json: { error: 'account_suspended' } }) });
    await page.goto(`${site.origin}${base}admin/`);
    await expect(page.locator('#queue-status')).toHaveText('This account is suspended.');
    await expect(page.locator('#queue-sign-in')).toBeHidden();
  });

  test('when the session ends while editing, then the change says to sign in again', async ({ page }) => {
    await stubApi(page, { act: () => ({ status: 401, json: { error: 'unauthenticated' } }) });
    await page.goto(`${site.origin}${base}admin/`);
    await item(page, 'held-1').locator('.accept-btn').click();
    await expect(item(page, 'held-1').locator('.item-status')).toHaveText('Your session has ended. Sign in again to use the editor queue.');
  });
});
