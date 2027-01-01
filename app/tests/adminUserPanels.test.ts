import { describe, expect, it } from 'vitest';
import type { AdminUserRecord } from '../src/lib/adminPermissions.js';
import { adminRoleLocked, siteOwnerLine, toggled, userStatusBadge, userTitle, usersStatus } from '../src/lib/adminUserPanels.js';

const user = (overrides: Partial<AdminUserRecord> = {}): AdminUserRecord => ({
  did: 'did:plc:u1',
  handle: 'u.example.com',
  status: 'active',
  roles: [],
  opsScopes: [],
  ...overrides,
});

describe('given a user record on the admin dashboard', () => {
  it('then it is titled by its handle with one leading @, else its DID', () => {
    expect(userTitle(user())).toBe('@u.example.com');
    expect(userTitle(user({ handle: '@u.example.com' }))).toBe('@u.example.com');
    expect(userTitle(user({ handle: null }))).toBe('did:plc:u1');
  });

  it('then its status badge is red and "suspended" when suspended, else green with its status or "active"', () => {
    expect(userStatusBadge(user({ status: 'suspended' }))).toEqual({ className: 'badge admin-status-badge badge-red', text: 'suspended' });
    expect(userStatusBadge(user({ status: 'active' }))).toEqual({ className: 'badge admin-status-badge badge-green', text: 'active' });
    expect(userStatusBadge(user({ status: '' }))).toEqual({ className: 'badge admin-status-badge badge-green', text: 'active' });
  });
});

describe('given a list of users loaded for Permissions & Roles', () => {
  it('when unfiltered and it holds owners, then the owner line names them', () => {
    const owners = [user({ roles: ['owner'] }), user({ did: 'did:plc:o2', handle: null, roles: ['owner', 'admin'] }), user({ did: 'did:plc:x' })];
    expect(siteOwnerLine(owners, '')).toEqual({ show: true, text: 'Site Owner: @u.example.com, did:plc:o2' });
  });

  it('when unfiltered without owners, then the owner line hides', () => {
    expect(siteOwnerLine([user()], '  ')).toEqual({ show: false });
  });

  it('when filtered by a search, then the owner line is left as it was', () => {
    expect(siteOwnerLine([user({ roles: ['owner'] })], 'x')).toBeNull();
    expect(siteOwnerLine([], 'x')).toBeNull();
  });

  it('then the status counts them, or says none matched', () => {
    expect(usersStatus(0)).toBe('No matching users found.');
    expect(usersStatus(2)).toBe('Showing 2 user(s).');
  });

  it('then only owners may change the admin role', () => {
    expect(adminRoleLocked('admin', false)).toBe(true);
    expect(adminRoleLocked('admin', true)).toBe(false);
    expect(adminRoleLocked('editor', false)).toBe(false);
  });

  it('when a role or scope is granted or revoked without the API naming the new list, then the list is updated once', () => {
    expect(toggled(['editor'], 'mod', true)).toEqual(['editor', 'mod']);
    expect(toggled(['editor'], 'editor', true)).toEqual(['editor']);
    expect(toggled(['editor', 'mod'], 'editor', false)).toEqual(['mod']);
  });
});
