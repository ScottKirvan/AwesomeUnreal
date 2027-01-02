import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  fetchAdminUsers,
  mutateAdminModeration,
  mutateAdminOpsScope,
  mutateAdminRole,
} from '../src/lib/adminPermissions.js';
import { fetchCurrentUser } from '../src/lib/authLoginUi.js';

const read = (rel: string) => readFileSync(path.resolve(process.cwd(), rel), 'utf8');

describe('fetchCurrentUser decisions parsing', () => {
  it('keeps the known boolean decisions from /api/me and no ops scopes', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          authenticated: true,
          user: {
            did: 'did:plc:ops1',
            handle: 'ops.bsky.social',
            roles: ['ops'],
            opsScopes: ['edit'],
            can: { 'editor:curate': true, staff: 'yes', 'ops:backend': true, 'mod:suspend_did': false },
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    const me = await fetchCurrentUser('/base/', fetchMock as unknown as typeof fetch);
    expect(me.authenticated).toBe(true);
    expect(me.roles).toEqual(['ops']);
    expect(me.can).toEqual({ 'editor:curate': true, 'mod:suspend_did': false });
    expect(me).not.toHaveProperty('opsScopes');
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
    expect(layout).toMatch(/\{BADGES_ENABLED && \(\s*<a id="nav-badges-link"[^>]*>Badge Manager \(admin\)<\/a>\s*\)\}/);
    expect(layout).not.toContain('>Review Queue</a>');
    expect(layout).toContain("allows(user, 'staff')");
    expect(layout).toContain("allows(user, 'editor:curate')");

    const indexPage = read('src/pages/explore/index.astro');
    expect(indexPage).toContain('id="sidebar-members-link"');
    expect(indexPage).toContain('<span>Members (admin)</span>');
    const networkPage = read('src/pages/network.astro');
    expect(networkPage).toContain('id="network-members-link"');
    expect(networkPage).toContain('>Members (admin)</a>');
  });

  it('/admin/, /members/, /review/, and the hidden Badge Manager gate their workspaces behind the Worker’s decisions without (admin) suffixes', () => {
    const membersPage = read('src/pages/members.astro');
    expect(membersPage).toContain('id="members-workspace" class="members-page" data-base={base} hidden');
    expect(membersPage).toContain("allows(me, 'staff')");
    expect(membersPage).toContain('This page requires Moderator, Editor, or Admin permissions.');
    expect(membersPage).not.toContain('(admin)');
    const adminPage = read('src/pages/admin/index.astro');
    expect(adminPage).toContain('id="admin-dashboard" class="admin-dashboard" hidden');
    expect(adminPage).toContain('id="perm-site-owner"');
    expect(adminPage).not.toContain('(admin)');

    const reviewPage = read('src/pages/review.astro');
    expect(reviewPage).toContain('id="review-workspace" class="review-shell" hidden');
    expect(reviewPage).toContain("allows(me, 'editor:curate')");
    expect(reviewPage).toContain('This page requires Editor or Admin permissions.');
    expect(reviewPage).toContain('Sign in with Bluesky');

    const badgesPage = read('src/pages/admin/_badges.astro');
    expect(badgesPage).toContain('id="badges-workspace" hidden');
    expect(badgesPage).toContain("allows(me, 'editor:curate')");
    expect(badgesPage).toContain('This page requires Editor or Admin permissions.');
    expect(badgesPage).toContain('Sign in with Bluesky');
  });
});
