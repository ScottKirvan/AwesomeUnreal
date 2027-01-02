import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { allows, PERMISSION_DECISIONS, type PermissionDecision } from '../src/lib/permissionDecisions.js';
import { ME_RESPONSES, meAs } from './meFixtures.js';

const read = (rel: string) => readFileSync(path.resolve(process.cwd(), rel), 'utf8');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? sourceFiles(full) : /\.(ts|astro)$/.test(name) ? [full] : [];
  });
}

describe('given the Worker’s /api/me answers, then the app reads its decisions and nothing else', () => {
  it('then every signed-in fixture carries exactly the decisions the app knows', () => {
    for (const [account, body] of Object.entries(ME_RESPONSES)) {
      const user = (body as { user: { can?: object } | null }).user;
      if (account === 'signed-out') expect(user).toBeNull();
      else expect(Object.keys(user?.can ?? {})).toEqual([...PERMISSION_DECISIONS]);
    }
  });

  it('when signed out or with no answer, then nothing is allowed', async () => {
    const signedOut = await meAs('signed-out');
    for (const decision of PERMISSION_DECISIONS) {
      expect(allows(signedOut, decision)).toBe(false);
      expect(allows(null, decision)).toBe(false);
      expect(allows(undefined, decision)).toBe(false);
      expect(allows({ authenticated: false, can: { [decision]: true } }, decision)).toBe(false);
      expect(allows({ authenticated: true }, decision)).toBe(false);
    }
  });

  it.each([
    ['member', []],
    ['maintainer', []],
    ['ops-backend', []],
    ['ops-reports', []],
    ['ops-user_edit', []],
    ['ops-data_mgmt', []],
    ['editor', ['editor:curate', 'feed:create', 'webhook:manage', 'staff']],
    ['ops-edit', ['editor:curate', 'feed:create', 'webhook:manage', 'staff']],
    ['mod', ['mod:suspend_did', 'feed:create', 'webhook:manage', 'staff']],
    ['ops-mod', ['mod:suspend_did', 'feed:create', 'webhook:manage', 'staff']],
    ['ops-petitions', ['ops:petitions', 'staff']],
    ['admin', PERMISSION_DECISIONS.filter((d) => d !== 'owner:manage_admins')],
    ['owner', [...PERMISSION_DECISIONS]],
  ] as [string, PermissionDecision[]][])('when signed in as %s, then the app allows exactly %j', async (account, allowed) => {
    const me = await meAs(account);
    expect(PERMISSION_DECISIONS.filter((decision) => allows(me, decision))).toEqual(allowed);
  });

  it('then no app source decides access from ops scopes, and roles are read only for display', () => {
    const displayOnly = new Map([
      // The signed-in maintainer's Resources & Plugins tab and badge: ownership, not a permission.
      ['src/lib/profileAccountPage.ts', 1],
      ['src/lib/memberProfileClient.ts', 1],
      // Other users' records from the admin API, shown and edited on the Permissions tab.
      ['src/lib/adminUserPanels.ts', 3],
    ]);
    for (const file of sourceFiles(path.resolve(process.cwd(), 'src'))) {
      const rel = path.relative(process.cwd(), file).replace(/\\/g, '/');
      const text = read(rel);
      const roleChecks = text.match(/roles\??\.(includes|some|indexOf)\(/g)?.length ?? 0;
      expect(roleChecks, rel).toBe(displayOnly.get(rel) ?? 0);
      if (!['src/lib/adminPermissions.ts', 'src/lib/adminUserPanels.ts'].includes(rel)) {
        expect(text, rel).not.toMatch(/opsScopes/);
      }
    }
  });

  it('then the hidden Badge Manager (src/pages/admin/_badges.astro) gates its workspace on editor:curate', () => {
    const content = read('src/pages/admin/_badges.astro');
    expect(content).toContain("allows(me, 'editor:curate')");
  });
});
