import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  hasAdminAccess,
  hasEditorAccess,
  hasModAccess,
  hasStaffAccess,
} from '../src/lib/adminGate.js';
import {
  fetchAdminUsers,
  mutateAdminModeration,
  mutateAdminOpsScope,
  mutateAdminRole,
} from '../src/lib/adminPermissions.js';
import { fetchCurrentUser } from '../src/lib/authLoginUi.js';

const read = (rel: string) => readFileSync(path.resolve(process.cwd(), rel), 'utf8');

describe('adminGate role helpers', () => {
  it('denies all staff access when signed out or regular member', () => {
    for (const user of [
      undefined,
      null,
      { authenticated: false, roles: ['admin'] },
      { authenticated: true, roles: ['member'] },
      { authenticated: true, roles: ['maintainer'] },
    ]) {
      expect(hasAdminAccess(user)).toBe(false);
      expect(hasEditorAccess(user)).toBe(false);
      expect(hasModAccess(user)).toBe(false);
      expect(hasStaffAccess(user)).toBe(false);
    }
  });

  it('grants admin, editor, mod, and staff access to admin and owner roles', () => {
    for (const role of ['admin', 'owner']) {
      const user = { authenticated: true, roles: [role] };
      expect(hasAdminAccess(user)).toBe(true);
      expect(hasEditorAccess(user)).toBe(true);
      expect(hasModAccess(user)).toBe(true);
      expect(hasStaffAccess(user)).toBe(true);
    }
  });

  it('grants editor and staff access to editor and ops+edit', () => {
    for (const user of [
      { authenticated: true, roles: ['editor'] },
      { authenticated: true, roles: ['ops'], opsScopes: ['edit'] },
    ]) {
      expect(hasAdminAccess(user)).toBe(false);
      expect(hasEditorAccess(user)).toBe(true);
      expect(hasModAccess(user)).toBe(false);
      expect(hasStaffAccess(user)).toBe(true);
    }
  });

  it('grants mod and staff access to mod and ops+mod', () => {
    for (const user of [
      { authenticated: true, roles: ['mod'] },
      { authenticated: true, roles: ['ops'], opsScopes: ['mod'] },
    ]) {
      expect(hasAdminAccess(user)).toBe(false);
      expect(hasEditorAccess(user)).toBe(false);
      expect(hasModAccess(user)).toBe(true);
      expect(hasStaffAccess(user)).toBe(true);
    }
  });

  it('does not grant editor or mod access to ops without matching scope', () => {
    const petitionsUser = { authenticated: true, roles: ['ops'], opsScopes: ['petitions'] };
    expect(hasAdminAccess(petitionsUser)).toBe(false);
    expect(hasEditorAccess(petitionsUser)).toBe(false);
    expect(hasModAccess(petitionsUser)).toBe(false);
    expect(hasStaffAccess(petitionsUser)).toBe(true);

    const backendUser = { authenticated: true, roles: ['ops'], opsScopes: ['backend'] };
    expect(hasAdminAccess(backendUser)).toBe(false);
    expect(hasEditorAccess(backendUser)).toBe(false);
    expect(hasModAccess(backendUser)).toBe(false);
    expect(hasStaffAccess(backendUser)).toBe(false);
  });
});

describe('fetchCurrentUser opsScopes parsing', () => {
  it('parses opsScopes strings from /api/me', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          authenticated: true,
          did: 'did:plc:ops1',
          handle: 'ops.bsky.social',
          roles: ['ops'],
          opsScopes: ['edit', 'mod', 42],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    const me = await fetchCurrentUser('/base/', fetchMock as unknown as typeof fetch);
    expect(me.authenticated).toBe(true);
    expect(me.roles).toEqual(['ops']);
    expect(me.opsScopes).toEqual(['edit', 'mod']);
  });
});

describe('adminPermissions client helpers', () => {
  it('fetchAdminUsers queries /api/admin/users with optional ?q= and credentials', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ users: [{ did: 'did:plc:1', handle: 'alice.bsky.social', status: 'active', roles: [], opsScopes: [] }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const res1 = await fetchAdminUsers('/sub/', '', fetchMock as unknown as typeof fetch);
    expect(res1.ok).toBe(true);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      '/sub/api/admin/users',
      expect.objectContaining({ method: 'GET', credentials: 'same-origin' }),
    );

    await fetchAdminUsers('/sub/', 'alice bsky', fetchMock as unknown as typeof fetch);
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      '/sub/api/admin/users?q=alice%20bsky',
      expect.objectContaining({ method: 'GET', credentials: 'same-origin' }),
    );
  });

  it('mutateAdminRole posts to /api/admin/roles with credentials', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true, roles: ['editor'] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const res = await mutateAdminRole(
      '/sub',
      { did: 'did:plc:1', role: 'editor', grant: true },
      fetchMock as unknown as typeof fetch,
    );
    expect(res.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      '/sub/api/admin/roles',
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
        body: JSON.stringify({ did: 'did:plc:1', role: 'editor', grant: true }),
      }),
    );
  });

  it('mutateAdminOpsScope posts to /api/admin/ops-scopes with credentials', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true, opsScopes: ['edit'] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const res = await mutateAdminOpsScope(
      '',
      { did: 'did:plc:1', scope: 'edit', grant: true },
      fetchMock as unknown as typeof fetch,
    );
    expect(res.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/admin/ops-scopes',
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
        body: JSON.stringify({ did: 'did:plc:1', scope: 'edit', grant: true }),
      }),
    );
  });

  it('mutateAdminModeration posts to /api/admin/moderation and surfaces API errors', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, status: 'suspended' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'forbidden', message: 'Not allowed.' }), {
          status: 403,
          headers: { 'content-type': 'application/json' },
        }),
      );

    const okRes = await mutateAdminModeration(
      '',
      { did: 'did:plc:1', action: 'suspend', reason: 'Spam' },
      fetchMock as unknown as typeof fetch,
    );
    expect(okRes).toEqual({ ok: true, status: 200, data: { ok: true, status: 'suspended' } });

    const errRes = await mutateAdminModeration(
      '',
      { did: 'did:plc:1', action: 'unsuspend' },
      fetchMock as unknown as typeof fetch,
    );
    expect(errRes).toEqual({ ok: false, status: 403, error: 'forbidden', message: 'Not allowed.' });
  });
});

describe('UI RBAC gates and navigation markup', () => {
  it('Layout.astro hides staff/admin/review/badges links inside #nav-staff-links', () => {
    const layout = read('src/layouts/Layout.astro');
    expect(layout).toContain('id="nav-staff-links" hidden');
    expect(layout).toContain('id="nav-members-link"');
    expect(layout).toContain('>Members (admin)</a>');
    expect(layout).toContain('id="nav-admin-link"');
    expect(layout).toContain('>Admin Dashboard (admin)</a>');
    expect(layout).toContain('id="nav-review-link"');
    expect(layout).toContain('>Curation Queue (admin)</a>');
    expect(layout).toContain('id="nav-badges-link"');
    expect(layout).toContain('>Badge Manager (admin)</a>');
    expect(layout).not.toContain('>Review Queue</a>');
    expect(layout).toContain('hasStaffAccess');
    expect(layout).toContain('hasEditorAccess');

    const indexPage = read('src/pages/explore/index.astro');
    expect(indexPage).toContain('id="sidebar-members-link"');
    expect(indexPage).toContain('<span>Members (admin)</span>');
    const networkPage = read('src/pages/network.astro');
    expect(networkPage).toContain('id="network-members-link"');
    expect(networkPage).toContain('>Members (admin)</a>');

    const profilePage = read('src/pages/profile.astro');
    expect(profilePage).toContain('id="profile-staff-alerts" hidden');
    expect(profilePage).toContain('Saved Feeds (admin)');
    expect(profilePage).toContain('Discord Webhooks (admin)');
    expect(profilePage).toContain('hasStaffAccess');
  });

  it('/admin/, /members/, /review/, and /admin/badges/ gate their workspaces behind role checks without (admin) suffixes', () => {
    const membersPage = read('src/pages/members.astro');
    expect(membersPage).toContain('id="members-workspace" class="members-page" data-base={base} hidden');
    expect(membersPage).toContain('hasStaffAccess(me)');
    expect(membersPage).toContain('This page requires Moderator, Editor, or Admin permissions.');
    expect(membersPage).not.toContain('(admin)');
    const adminPage = read('src/pages/admin/index.astro');
    expect(adminPage).toContain('id="admin-dashboard" class="admin-dashboard" hidden');
    expect(adminPage).toContain('hasStaffAccess(me)');
    expect(adminPage).toContain('hasEditorAccess(me)');
    expect(adminPage).toContain('hasAdminAccess(me)');
    expect(adminPage).toContain('hasModAccess(me)');
    expect(adminPage).toContain('id="perm-site-owner"');
    expect(adminPage).toContain("ownerBadge.textContent = 'Owner'");
    expect(adminPage).toContain('Sign in with Bluesky');
    expect(adminPage).not.toContain('(admin)');

    const reviewPage = read('src/pages/review.astro');
    expect(reviewPage).toContain('id="review-workspace" class="review-shell" hidden');
    expect(reviewPage).toContain('hasEditorAccess(me)');
    expect(reviewPage).toContain('This page requires Editor or Admin permissions.');
    expect(reviewPage).toContain('Sign in with Bluesky');

    const badgesPage = read('src/pages/admin/badges.astro');
    expect(badgesPage).toContain('id="badges-workspace" hidden');
    expect(badgesPage).toContain('hasEditorAccess(me)');
    expect(badgesPage).toContain('This page requires Editor or Admin permissions.');
    expect(badgesPage).toContain('Sign in with Bluesky');
  });
});
