import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { expect, test } from './pageErrors.js';
import { type MeAccount, setSignedInHint, signedInAs, stubApi } from './signedInApi.js';
import { startStaticServer, type StaticServer } from './staticServer.js';

const distDir = fileURLToPath(new URL('../dist', import.meta.url));
const { scope: base } = JSON.parse(
  readFileSync(path.join(distDir, 'manifest.webmanifest'), 'utf8'),
) as { scope: string };

let site: StaticServer;

test.beforeAll(async () => {
  site = await startStaticServer({ distDir, base, dynamicPaths: [] });
});

test.afterAll(async () => {
  await site.close();
});

const STAFF_LINKS = ['#nav-staff-links', '#nav-members-link', '#nav-admin-link'];

for (const { as, staff, curates } of [
  { as: 'member', staff: false, curates: false },
  { as: 'ops-backend', staff: false, curates: false },
  { as: 'editor', staff: true, curates: true },
  { as: 'ops-edit', staff: true, curates: true },
  { as: 'mod', staff: true, curates: false },
  { as: 'ops-petitions', staff: true, curates: false },
  { as: 'admin', staff: true, curates: true },
] satisfies { as: MeAccount; staff: boolean; curates: boolean }[]) {
  test(`given ${as} signed in, when a page opens, then the staff links follow the Worker's staff decision (${staff}) and the Curation Queue link its editor:curate decision (${curates})`, async ({ page }) => {
    await setSignedInHint(page, site.origin);
    await stubApi(page, site.origin, { 'GET /api/me': () => ({ json: signedInAs({ as }) }) });
    await page.goto(`${site.origin}${base}news/`);
    await expect(page.locator('#auth-logout-btn')).not.toHaveAttribute('hidden');

    for (const link of STAFF_LINKS) {
      if (staff) await expect(page.locator(link), link).not.toHaveAttribute('hidden');
      else await expect(page.locator(link), link).toHaveAttribute('hidden');
    }
    if (curates) await expect(page.locator('#nav-review-link')).not.toHaveAttribute('hidden');
    else await expect(page.locator('#nav-review-link')).toHaveAttribute('hidden');
  });
}

for (const { as, staff } of [
  { as: 'member', staff: false },
  { as: 'ops-backend', staff: false },
  { as: 'ops-petitions', staff: true },
  { as: 'mod', staff: true },
] satisfies { as: MeAccount; staff: boolean }[]) {
  test(`given ${as} signed in, when the Catalog Explorer opens, then its Members link follows the Worker's staff decision (${staff})`, async ({ page }) => {
    await setSignedInHint(page, site.origin);
    let answered = false;
    await stubApi(page, site.origin, {
      'GET /api/me': () => {
        answered = true;
        return { json: signedInAs({ as }) };
      },
    });
    await page.goto(`${site.origin}${base}explore/`);
    await expect.poll(() => answered).toBe(true);

    if (staff) await expect(page.locator('#sidebar-members-link')).not.toHaveAttribute('hidden');
    else await expect(page.locator('#sidebar-members-link')).toHaveAttribute('hidden');
  });
}
