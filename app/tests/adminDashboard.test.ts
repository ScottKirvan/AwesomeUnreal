import { describe, expect, it } from 'vitest';
import { dashboardAccess, firstAllowedTab } from '../src/lib/adminDashboard.js';
import type { MeUser } from '../src/lib/authLoginUi.js';

const signedIn = (user: Partial<MeUser>): MeUser => ({ authenticated: true, did: 'did:plc:u1', handle: 'u.example.com', ...user });

describe('given the visitor the admin dashboard checks', () => {
  it('when signed out, then the dashboard opens on the queue alone, leaving the API to refuse', () => {
    expect(dashboardAccess({ authenticated: false })).toEqual({ kind: 'signed_out' });
  });

  it('when signed in without a staff permission, then the gate stays closed', () => {
    expect(dashboardAccess(signedIn({ roles: [] }))).toEqual({ kind: 'not_staff' });
    expect(dashboardAccess(signedIn({ roles: ['maintainer', 'ops'], opsScopes: ['backend'] }))).toEqual({ kind: 'not_staff' });
  });

  it('when signed in as an editor, then only the queue and the quick links are offered', () => {
    expect(dashboardAccess(signedIn({ roles: ['editor'] }))).toEqual({
      kind: 'staff',
      userMeta: 'Signed in as @u.example.com (editor)',
      quickLinks: true,
      tabs: { queue: true, permissions: false, moderation: false, petitions: false },
    });
  });

  it('when signed in as an admin or owner, then every tab is offered', () => {
    for (const role of ['admin', 'owner']) {
      expect(dashboardAccess(signedIn({ roles: [role] }))).toMatchObject({
        kind: 'staff',
        quickLinks: true,
        tabs: { queue: true, permissions: true, moderation: true, petitions: true },
      });
    }
  });

  it('when signed in as a moderator or with ops scopes, then only what they grant is offered', () => {
    expect(dashboardAccess(signedIn({ roles: ['mod'] }))).toMatchObject({
      quickLinks: false,
      tabs: { queue: false, permissions: false, moderation: true, petitions: false },
    });
    expect(dashboardAccess(signedIn({ roles: ['ops'], opsScopes: ['petitions'] }))).toMatchObject({
      quickLinks: false,
      tabs: { queue: false, permissions: false, moderation: false, petitions: true },
    });
    expect(dashboardAccess(signedIn({ roles: ['ops'], opsScopes: ['edit', 'mod'] }))).toMatchObject({
      quickLinks: true,
      tabs: { queue: true, permissions: false, moderation: true, petitions: false },
    });
  });

  it('then the account line names the handle with one @, else the DID, else "staff", with roles when it has any', () => {
    expect(dashboardAccess(signedIn({ handle: '@u.example.com', roles: ['editor', 'mod'] }))).toMatchObject({
      userMeta: 'Signed in as @u.example.com (editor, mod)',
    });
    expect(dashboardAccess(signedIn({ handle: undefined, roles: ['admin'] }))).toMatchObject({ userMeta: 'Signed in as did:plc:u1 (admin)' });
    expect(dashboardAccess({ authenticated: true, roles: ['admin'] })).toMatchObject({ userMeta: 'Signed in as staff (admin)' });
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
