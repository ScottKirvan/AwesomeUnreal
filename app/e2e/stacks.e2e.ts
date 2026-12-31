import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { MeResponse } from '../src/lib/authLoginUi.js';
import type { CommunityStackItem } from '../src/lib/communityCollections.js';
import { expect, test, type Page, type Route } from './pageErrors.js';
import { startStaticServer, type StaticServer } from './staticServer.js';

const distDir = fileURLToPath(new URL('../dist', import.meta.url));
const { scope: base } = JSON.parse(readFileSync(path.join(distDir, 'manifest.webmanifest'), 'utf8')) as { scope: string };

let site: StaticServer;

test.use({ serviceWorkers: 'block', locale: 'en-US', timezoneId: 'UTC' });

test.beforeAll(async () => {
  site = await startStaticServer({ distDir, base });
});

test.afterAll(async () => {
  await site.close();
});

type MeBody =
  | { authenticated: true; user: Omit<MeResponse, 'authenticated'> }
  | { authenticated: false; user: null };

type ApiError = { error: string; message?: string };

const ALICE = 'did:plc:alice';

const signedIn = (did: string): MeBody => ({
  authenticated: true,
  user: { did, handle: 'alice.bsky.social', pdsUrl: 'https://pds.example.com', githubLink: null, roles: [], opsScopes: [] },
});

const CAMERA_RIG: CommunityStackItem = {
  atUri: `at://${ALICE}/org.awesomeunreal.stack/3camrig`,
  authorDid: ALICE,
  authorHandle: 'alice.bsky.social',
  authorDisplayName: 'Alice',
  authorAvatarUrl: null,
  authorGithubLogin: null,
  name: 'Camera Rig Kit',
  description: 'Third-person cameras plus one outside tool.',
  targetUeVersion: '5.4',
  items: [
    { subjectUrl: 'https://github.com/fixture-cams/OrbitCameraKit', note: 'Start with the spring arm' },
    { subjectUrl: 'https://example.com/outside-tool' },
  ],
  isPublic: true,
  createdAt: '2026-12-20T12:00:00.000Z',
};

const BOBS_LINT: CommunityStackItem = {
  atUri: 'at://did:plc:bob/org.awesomeunreal.stack/3lint',
  authorDid: 'did:plc:bob',
  authorHandle: null,
  authorDisplayName: 'Bob',
  authorAvatarUrl: null,
  authorGithubLogin: null,
  name: 'Lint Everything',
  description: null,
  targetUeVersion: null,
  items: [{ subjectUrl: 'https://github.com/fixture-tools/BlueprintLinter' }],
  isPublic: true,
  createdAt: '2026-12-21T12:00:00.000Z',
};

interface Sent {
  method: string;
  url: URL;
  body: unknown;
}

interface Answer {
  status?: number;
  json: unknown;
}

async function stubApi(
  page: Page,
  options: {
    me?: MeBody;
    stacks?: CommunityStackItem[] | (() => CommunityStackItem[]);
    write?: (sent: Sent) => Answer;
  } = {},
) {
  const reads: URL[] = [];
  const writes: Sent[] = [];
  await page.route(
    (url) => url.origin === site.origin && (url.pathname === '/api/me' || url.pathname === '/api/stacks'),
    async (route: Route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname === '/api/me') {
        await route.fulfill({ json: options.me ?? { authenticated: false, user: null } });
        return;
      }
      if (request.method() === 'GET') {
        reads.push(url);
        const stacks = typeof options.stacks === 'function' ? options.stacks() : (options.stacks ?? []);
        await route.fulfill({ json: { ok: true, stacks } });
        return;
      }
      const sent = { method: request.method(), url, body: request.postData() ? JSON.parse(request.postData()!) : null };
      writes.push(sent);
      const answer = options.write?.(sent) ?? { status: 500, json: { error: 'unexpected' } satisfies ApiError };
      await route.fulfill({ status: answer.status ?? 200, json: answer.json });
    },
  );
  return { reads, writes };
}

const stacksUrl = (query = '') => `${site.origin}${base}stacks/${query}`;
const stackQuery = (atUri: string) => `?stack=${encodeURIComponent(atUri)}`;
const posterTitles = (page: Page) => page.locator('#stacks-list .stack-poster-title');
const poster = (page: Page, name: string) => page.locator('.stack-poster-card').filter({ hasText: name });
const detailCards = (page: Page) => page.locator('#stack-detail-cards .stack-item-full-card');
const status = (page: Page) => page.locator('#stack-action-status');

const SEEDED = ['UE5 Gameplay & AI Starter', 'Multiplayer & Backend Kit', 'AI Agents & Editor Automation'];

test.describe('given no stacks from the Worker', () => {
  test('when a visitor opens /stacks/, then the three starter stacks built from the catalog are shown', async ({ page }) => {
    await stubApi(page);
    await page.goto(stacksUrl());

    await expect(page.getByRole('heading', { name: 'Project Stacks', level: 1 })).toBeVisible();
    await expect(posterTitles(page)).toHaveText(SEEDED);
    await expect(poster(page, SEEDED[0]).locator('.stack-poster-meta')).toContainText('@scottkirvan.com');
    await expect(poster(page, SEEDED[0]).locator('.stack-poster-meta')).toContainText('2 items');
    await expect(poster(page, SEEDED[1]).locator('.stack-poster-meta')).toContainText('4 items');
    await expect(poster(page, SEEDED[0]).locator('.stack-poster-desc')).toHaveText(
      'Core gameplay, ability system, dialogue, and AI behavior plugins.',
    );
    await expect(poster(page, SEEDED[0]).locator('a.stack-strip-link')).toHaveAttribute('href', `${base}stacks/?stack=stack-gameplay`);
    await expect(page.locator('#stack-detail-view')).toBeHidden();
  });

  test('when no Worker answers at all, then the starter stacks still show', async ({ page }) => {
    await page.goto(stacksUrl());

    await expect(posterTitles(page)).toHaveText(SEEDED);
  });

  test('then the manage link goes to the stacks view of the profile', async ({ page }) => {
    await stubApi(page);
    await page.goto(stacksUrl());

    await expect(page.getByRole('link', { name: '+ New / Manage My Stacks' })).toHaveAttribute('href', `${base}profile/?view=stacks`);
  });

  test('when they open a starter stack, then its detail lists each catalog item with its listing link', async ({ page }) => {
    await stubApi(page);
    await page.goto(stacksUrl());
    await poster(page, SEEDED[0]).locator('.stack-poster-title').click();

    await expect(page).toHaveURL(stacksUrl('?stack=stack-gameplay'));
    await expect(page.locator('#stacks-index-view')).toBeHidden();
    await expect(page.locator('#stack-detail-title')).toHaveText(SEEDED[0]);
    await expect(page.locator('#stack-detail-owner')).toHaveText('@scottkirvan.com');
    await expect(page.locator('#stack-detail-count')).toHaveText('2');
    await expect(detailCards(page).locator('.stack-item-title')).toHaveText(['RemAbilityUtility', 'PendingToolkit']);
    await expect(detailCards(page).first().locator('.stack-item-open')).toHaveText('View Listing →');
    await expect(detailCards(page).first().locator('.stack-item-open')).toHaveAttribute(
      'href',
      `${base}resources/remremremre-remabilityutility-1fd781/`,
    );
  });

  test('when a starter stack is linked by #hash, then its detail opens', async ({ page }) => {
    await stubApi(page);
    await page.goto(stacksUrl('#stack-multiplayer'));

    await expect(page.locator('#stack-detail-title')).toHaveText(SEEDED[1]);
  });

  test('when the linked stack does not exist, then the index shows instead', async ({ page }) => {
    await stubApi(page);
    await page.goto(stacksUrl('?stack=no-such-stack'));

    await expect(posterTitles(page)).toHaveText(SEEDED);
    await expect(page.locator('#stack-detail-view')).toBeHidden();
  });

  test('when they follow the back link from a detail, then the index returns', async ({ page }) => {
    await stubApi(page);
    await page.goto(stacksUrl('?stack=stack-gameplay'));
    await page.getByRole('link', { name: '← All Project Stacks' }).click();

    await expect(page).toHaveURL(stacksUrl());
    await expect(posterTitles(page)).toHaveText(SEEDED);
  });

  test('when a signed-out visitor presses Clone, then they are asked to sign in and nothing is sent', async ({ page }) => {
    const { writes } = await stubApi(page);
    await page.goto(stacksUrl('?stack=stack-gameplay'));
    await page.getByRole('button', { name: 'Clone this stack' }).click();

    await expect(status(page)).toHaveText('Sign in to clone this stack.');
    expect(writes).toEqual([]);
  });

  test('then a starter stack offers no owner controls, even to a signed-in visitor', async ({ page }) => {
    await stubApi(page, { me: signedIn(ALICE) });
    await page.goto(stacksUrl('?stack=stack-gameplay'));
    await expect(page.locator('#stack-detail-title')).toHaveText(SEEDED[0]);

    await expect(page.locator('#stack-vis-btn')).toBeHidden();
    await expect(page.locator('#stack-delete-btn')).toBeHidden();
  });
});

test.describe('given stacks from the Worker', () => {
  test('when a visitor opens /stacks/, then the live stacks replace the starter stacks', async ({ page }) => {
    const { reads } = await stubApi(page, { stacks: [CAMERA_RIG, BOBS_LINT] });
    await page.goto(stacksUrl());

    await expect(posterTitles(page)).toHaveText(['Camera Rig Kit', 'Lint Everything']);
    await expect(poster(page, 'Camera Rig Kit').locator('.stack-poster-meta')).toHaveText('@alice.bsky.social·2 itemsUE 5.4+');
    await expect(poster(page, 'Camera Rig Kit').locator('.stack-poster-desc')).toHaveText(CAMERA_RIG.description!);
    await expect(poster(page, 'Lint Everything').locator('.stack-poster-meta')).toHaveText('Bob·1 item');
    await expect(poster(page, 'Lint Everything').locator('.stack-poster-desc')).toHaveCount(0);
    await expect(poster(page, 'Camera Rig Kit').locator('a.stack-strip-link')).toHaveAttribute(
      'href',
      `${base}stacks/${stackQuery(CAMERA_RIG.atUri)}`,
    );
    expect(reads.map((url) => url.searchParams.get('includePrivate'))).toEqual([null]);
  });

  test('when a stack is linked, then the page asks for private stacks too and shows its detail', async ({ page }) => {
    const { reads } = await stubApi(page, { stacks: [CAMERA_RIG] });
    await page.goto(stacksUrl(stackQuery(CAMERA_RIG.atUri)));

    await expect(page.locator('#stack-detail-title')).toHaveText('Camera Rig Kit');
    await expect(page.locator('#stack-detail-owner')).toHaveText('@alice.bsky.social');
    await expect(page.locator('#stack-detail-date')).toHaveText('Updated Dec 20, 2026');
    await expect(page.locator('#stack-detail-ue')).toHaveText('UE 5.4+');
    await expect(page.locator('#stack-detail-desc')).toHaveText(CAMERA_RIG.description!);
    await expect(page.locator('#stack-detail-vis')).toBeHidden();
    await expect(page.locator('#stack-detail-count')).toHaveText('2');
    expect(reads.map((url) => url.searchParams.get('includePrivate'))).toEqual(['1']);
  });

  test('then a catalog item shows its listing details and the curator note', async ({ page }) => {
    await stubApi(page, { stacks: [CAMERA_RIG] });
    await page.goto(stacksUrl(stackQuery(CAMERA_RIG.atUri)));

    const orbit = detailCards(page).first();
    await expect(orbit.locator('.stack-item-title')).toHaveText('OrbitCameraKit');
    await expect(orbit.locator('.stack-item-badges .badge')).toHaveText(['Camera', 'UE 5.5', 'UE 5.4']);
    await expect(orbit.locator('.stack-item-stars')).toHaveText('★ 40');
    await expect(orbit.locator('.stack-item-desc')).toHaveText('Spring-arm orbit cameras for third-person games');
    await expect(orbit.locator('.stack-item-curator-note')).toHaveText('Note: Start with the spring arm');
    await expect(orbit.locator('.stack-item-footer .muted')).toHaveText('@fixture-cams');
    await expect(orbit.locator('.stack-item-open')).toHaveText('View Listing →');
    await expect(orbit.locator('.stack-item-open')).toHaveAttribute('href', `${base}resources/fixture-cams-orbitcamerakit-d3a17a/`);
    await expect(orbit.locator('.stack-item-open')).not.toHaveAttribute('target', /.*/);
  });

  test('then an item outside the catalog is shown by its URL and opens in a new tab', async ({ page }) => {
    await stubApi(page, { stacks: [CAMERA_RIG] });
    await page.goto(stacksUrl(stackQuery(CAMERA_RIG.atUri)));

    const outside = detailCards(page).nth(1);
    await expect(outside.locator('.stack-item-title')).toHaveText('https://example.com/outside-tool');
    await expect(outside.locator('.stack-item-social-fallback')).toHaveText('https://example.com/outside-tool');
    await expect(outside.locator('.stack-item-footer .muted')).toHaveText('External link');
    const open = outside.locator('.stack-item-open');
    await expect(open).toHaveText('Open Link ↗');
    await expect(open).toHaveAttribute('href', 'https://example.com/outside-tool');
    await expect(open).toHaveAttribute('target', '_blank');
    await expect(open).toHaveAttribute('rel', 'noopener');
  });

  test('when a starter stack is linked while live stacks exist, then the starter stack still opens', async ({ page }) => {
    await stubApi(page, { stacks: [CAMERA_RIG] });
    await page.goto(stacksUrl('?stack=stack-gameplay'));

    await expect(page.locator('#stack-detail-title')).toHaveText(SEEDED[0]);
  });

  test('when a visitor presses Export JSON, then the stack downloads as a JSON file named after it', async ({ page }) => {
    await stubApi(page, { stacks: [CAMERA_RIG] });
    await page.goto(stacksUrl(stackQuery(CAMERA_RIG.atUri)));

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export JSON' }).click(),
    ]);
    expect(download.suggestedFilename()).toBe('camera-rig-kit.json');
    expect(JSON.parse(readFileSync(await download.path(), 'utf8'))).toEqual(CAMERA_RIG);
  });

  test('when a visitor presses Share link, then the stack link is copied', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: site.origin });
    await stubApi(page, { stacks: [CAMERA_RIG] });
    await page.goto(stacksUrl(stackQuery(CAMERA_RIG.atUri)));
    await page.getByRole('button', { name: 'Share link' }).click();

    await expect(status(page)).toHaveText('Link copied to clipboard.');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(stacksUrl(stackQuery(CAMERA_RIG.atUri)));
  });

  test('when the clipboard refuses, then the stack link is shown instead', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: () => Promise.reject(new Error('denied')) },
      });
    });
    await stubApi(page, { stacks: [CAMERA_RIG] });
    await page.goto(stacksUrl(stackQuery(CAMERA_RIG.atUri)));
    await page.getByRole('button', { name: 'Share link' }).click();

    await expect(status(page)).toHaveText(stacksUrl(stackQuery(CAMERA_RIG.atUri)));
  });

  test('then a visitor who is not the author sees no visibility or delete controls', async ({ page }) => {
    await stubApi(page, { me: signedIn('did:plc:someone-else'), stacks: [CAMERA_RIG] });
    await page.goto(stacksUrl(stackQuery(CAMERA_RIG.atUri)));
    await expect(page.locator('#stack-detail-title')).toHaveText('Camera Rig Kit');

    await expect(page.locator('#stack-vis-btn')).toBeHidden();
    await expect(page.locator('#stack-delete-btn')).toBeHidden();
  });
});

test.describe('given a signed-in visitor cloning a stack', () => {
  const CLONE_URI = `at://did:plc:carol/org.awesomeunreal.stack/3clone`;

  test('when the Worker creates it, then a private copy is posted and its page opens', async ({ page }) => {
    let created: CommunityStackItem | null = null;
    const { writes } = await stubApi(page, {
      me: signedIn('did:plc:carol'),
      stacks: () => (created ? [created, CAMERA_RIG] : [CAMERA_RIG]),
      write: ({ method, body }) => {
        if (method !== 'POST') return { status: 500, json: { error: 'unexpected' } };
        const payload = body as Pick<CommunityStackItem, 'name' | 'description' | 'targetUeVersion' | 'items' | 'isPublic'>;
        created = {
          ...CAMERA_RIG,
          ...payload,
          atUri: CLONE_URI,
          authorDid: 'did:plc:carol',
          authorHandle: 'carol.bsky.social',
          createdAt: '2026-12-22T12:00:00.000Z',
        };
        return { status: 201, json: { ok: true, atUri: CLONE_URI, stack: created } };
      },
    });
    await page.goto(stacksUrl(stackQuery(CAMERA_RIG.atUri)));
    await page.getByRole('button', { name: 'Clone this stack' }).click();

    await expect(page).toHaveURL(stacksUrl(stackQuery(CLONE_URI)));
    await expect(page.locator('#stack-detail-title')).toHaveText('Camera Rig Kit (Copy)');
    await expect(page.locator('#stack-detail-vis')).toHaveText('Private');
    await expect(page.locator('#stack-detail-vis')).toBeVisible();
    expect(writes.map(({ method, body }) => ({ method, body }))).toEqual([
      {
        method: 'POST',
        body: {
          name: 'Camera Rig Kit (Copy)',
          description: CAMERA_RIG.description,
          targetUeVersion: '5.4',
          isPublic: false,
          items: CAMERA_RIG.items,
        },
      },
    ]);
  });

  test('when the Worker refuses, then its message is shown and the button works again', async ({ page }) => {
    await stubApi(page, {
      me: signedIn('did:plc:carol'),
      stacks: [CAMERA_RIG],
      write: () => ({
        status: 403,
        json: { error: 'forbidden', message: 'Account is not permitted to write ATProto records' } satisfies ApiError,
      }),
    });
    await page.goto(stacksUrl(stackQuery(CAMERA_RIG.atUri)));
    await page.getByRole('button', { name: 'Clone this stack' }).click();

    await expect(status(page)).toHaveText('Account is not permitted to write ATProto records');
    await expect(page.getByRole('button', { name: 'Clone this stack' })).toBeEnabled();
    await expect(page).toHaveURL(stacksUrl(stackQuery(CAMERA_RIG.atUri)));
  });
});

test.describe('given the author viewing their own stack', () => {
  test('then they can change its visibility and delete it', async ({ page }) => {
    await stubApi(page, { me: signedIn(ALICE), stacks: [CAMERA_RIG] });
    await page.goto(stacksUrl(stackQuery(CAMERA_RIG.atUri)));

    await expect(page.getByRole('button', { name: 'Make this stack private' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Delete this stack' })).toBeVisible();
  });

  test('when they make it private, then the Worker is told and the page shows it as private', async ({ page }) => {
    const { writes } = await stubApi(page, {
      me: signedIn(ALICE),
      stacks: [CAMERA_RIG],
      write: ({ body }) => ({ json: { ok: true, atUri: CAMERA_RIG.atUri, isPublic: (body as { isPublic: boolean }).isPublic } }),
    });
    await page.goto(stacksUrl(stackQuery(CAMERA_RIG.atUri)));
    await page.getByRole('button', { name: 'Make this stack private' }).click();

    await expect(status(page)).toHaveText('Stack is now private.');
    await expect(page.locator('#stack-detail-vis')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Make this stack public' })).toBeEnabled();
    expect(writes.map(({ method, body }) => ({ method, body }))).toEqual([
      { method: 'PATCH', body: { atUri: CAMERA_RIG.atUri, isPublic: false } },
    ]);
  });

  test('when their private stack is made public again, then the private badge goes away', async ({ page }) => {
    const { writes } = await stubApi(page, {
      me: signedIn(ALICE),
      stacks: [{ ...CAMERA_RIG, isPublic: false }],
      write: ({ body }) => ({ json: { ok: true, atUri: CAMERA_RIG.atUri, isPublic: (body as { isPublic: boolean }).isPublic } }),
    });
    await page.goto(stacksUrl(stackQuery(CAMERA_RIG.atUri)));
    await expect(page.locator('#stack-detail-vis')).toHaveText('Private');
    await page.getByRole('button', { name: 'Make this stack public' }).click();

    await expect(status(page)).toHaveText('Stack is now public.');
    await expect(page.locator('#stack-detail-vis')).toBeHidden();
    await expect(page.getByRole('button', { name: 'Make this stack private' })).toBeVisible();
    expect(writes.map(({ body }) => body)).toEqual([{ atUri: CAMERA_RIG.atUri, isPublic: true }]);
  });

  test('when changing visibility fails, then the Worker message shows and nothing changes', async ({ page }) => {
    await stubApi(page, {
      me: signedIn(ALICE),
      stacks: [CAMERA_RIG],
      write: () => ({ status: 403, json: { error: 'forbidden', message: 'Not permitted to update this stack' } satisfies ApiError }),
    });
    await page.goto(stacksUrl(stackQuery(CAMERA_RIG.atUri)));
    await page.getByRole('button', { name: 'Make this stack private' }).click();

    await expect(status(page)).toHaveText('Not permitted to update this stack');
    await expect(page.locator('#stack-detail-vis')).toBeHidden();
    await expect(page.getByRole('button', { name: 'Make this stack private' })).toBeEnabled();
  });

  test('when they delete it, then the Worker is told and they land on the stacks index', async ({ page }) => {
    let deleted = false;
    const { writes } = await stubApi(page, {
      me: signedIn(ALICE),
      stacks: () => (deleted ? [BOBS_LINT] : [CAMERA_RIG, BOBS_LINT]),
      write: () => {
        deleted = true;
        return { json: { ok: true } };
      },
    });
    await page.goto(stacksUrl(stackQuery(CAMERA_RIG.atUri)));
    await page.getByRole('button', { name: 'Delete this stack' }).click();

    await expect(page).toHaveURL(stacksUrl());
    await expect(posterTitles(page)).toHaveText(['Lint Everything']);
    expect(writes.map(({ method, url }) => ({ method, atUri: url.searchParams.get('atUri') }))).toEqual([
      { method: 'DELETE', atUri: CAMERA_RIG.atUri },
    ]);
  });

  test('when deleting fails, then the Worker message shows and they stay on the stack', async ({ page }) => {
    await stubApi(page, {
      me: signedIn(ALICE),
      stacks: [CAMERA_RIG],
      write: () => ({ status: 404, json: { error: 'not_found', message: 'Stack not found' } satisfies ApiError }),
    });
    await page.goto(stacksUrl(stackQuery(CAMERA_RIG.atUri)));
    await page.getByRole('button', { name: 'Delete this stack' }).click();

    await expect(status(page)).toHaveText('Stack not found');
    await expect(page.getByRole('button', { name: 'Delete this stack' })).toBeEnabled();
    await expect(page.locator('#stack-detail-title')).toHaveText('Camera Rig Kit');
  });
});
