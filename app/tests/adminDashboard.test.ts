import { describe, expect, it } from 'vitest';
import { dashboardAccess, firstAllowedTab } from '../src/lib/adminDashboard.js';
import type { MeUser } from '../src/lib/authLoginUi.js';
import { meAs } from './meFixtures.js';

const signedInAs = async (account: string, user: Partial<MeUser> = {}): Promise<MeUser> => ({ ...(await meAs(account)), ...user });

describe('given the visitor the admin dashboard checks', () => {
  it('when signed out, then the gate stays closed and offers the sign-in', async () => {
    expect(dashboardAccess(await meAs('signed-out'))).toEqual({ kind: 'signed_out' });
  });

  it('when signed in without a staff permission, then the gate stays closed', async () => {
    for (const account of ['member', 'maintainer', 'ops-backend', 'ops-reports', 'ops-user_edit', 'ops-data_mgmt']) {
      expect(dashboardAccess(await meAs(account)), account).toEqual({ kind: 'not_staff' });
    }
  });

  it('when signed in as an editor, then only the queue and the quick links are offered', async () => {
    expect(dashboardAccess(await meAs('editor'))).toEqual({
      kind: 'staff',
      userMeta: 'Signed in as @editor.example.com (editor)',
      quickLinks: true,
      tabs: { queue: true, permissions: false, moderation: false, petitions: false },
    });
  });

  it('when signed in as an admin or owner, then every tab is offered', async () => {
    for (const account of ['admin', 'owner']) {
      expect(dashboardAccess(await meAs(account))).toMatchObject({
        kind: 'staff',
        quickLinks: true,
        tabs: { queue: true, permissions: true, moderation: true, petitions: true },
      });
    }
  });

  it('when signed in as a moderator or with ops scopes, then only what they grant is offered', async () => {
    for (const account of ['mod', 'ops-mod']) {
      expect(dashboardAccess(await meAs(account)), account).toMatchObject({
        quickLinks: false,
        tabs: { queue: false, permissions: false, moderation: true, petitions: false },
      });
    }
    expect(dashboardAccess(await meAs('ops-petitions'))).toMatchObject({
      quickLinks: false,
      tabs: { queue: false, permissions: false, moderation: false, petitions: true },
    });
    expect(dashboardAccess(await meAs('ops-edit'))).toMatchObject({
      quickLinks: true,
      tabs: { queue: true, permissions: false, moderation: false, petitions: false },
    });
  });

  it('when the Worker allows a decision the roles would not suggest, then the decision wins', async () => {
    const member = await meAs('member');
    expect(dashboardAccess({ ...member, can: { ...member.can, staff: true, 'ops:petitions': true } })).toMatchObject({
      kind: 'staff',
      tabs: { queue: false, permissions: false, moderation: false, petitions: true },
    });
    const admin = await meAs('admin');
    expect(dashboardAccess({ ...admin, can: { ...admin.can, staff: false } })).toEqual({ kind: 'not_staff' });
  });

  it('then the account line names the handle with one @, else the DID, else "staff", with roles when it has any', async () => {
    expect(dashboardAccess(await signedInAs('editor', { handle: '@u.example.com', roles: ['editor', 'mod'] }))).toMatchObject({
      userMeta: 'Signed in as @u.example.com (editor, mod)',
    });
    expect(dashboardAccess(await signedInAs('admin', { handle: undefined }))).toMatchObject({ userMeta: 'Signed in as did:plc:me-admin (admin)' });
    expect(dashboardAccess(await signedInAs('admin', { handle: undefined, did: undefined }))).toMatchObject({ userMeta: 'Signed in as staff (admin)' });
  });
});

describe('given the tabs a visitor may open', () => {
  it('then the first one allowed, in tab order, opens', () => {
    const order = ['queue', 'permissions', 'moderation', 'petitions'];
    expect(firstAllowedTab(order, { queue: false, permissions: true, moderation: true, petitions: false })).toBe('permissions');
    expect(firstAllowedTab(order, { queue: false, permissions: false, moderation: false, petitions: false })).toBeUndefined();
    expect(firstAllowedTab(['', 'queue'], { queue: true, permissions: false, moderation: false, petitions: false })).toBe('queue');
  });
});
