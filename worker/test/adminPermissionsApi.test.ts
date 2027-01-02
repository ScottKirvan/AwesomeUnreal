import { rmSync } from 'node:fs';
import type { D1Database } from '@cloudflare/workers-types';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestHarness, type TestHarness } from 'wrangler';
import type { AdminEnv } from '../src/admin/routes.js';
import { generateDpopKeyPair } from '../src/auth/atprotoOAuth.js';
import {
  buildSessionCookie,
  createOAuthSession,
  signSessionToken,
  upsertAccount,
} from '../src/auth/session.js';
import { handle } from '../src/index.js';
import type { OpsScope, Role } from '../src/permissions.js';
import type { Outbound } from '../src/submissions.js';
import { copyWorkerProject } from './workerProject.js';

const ORIGIN = 'https://awesomeunreal.scottkirvan.com';
const SESSION_SECRET = 'test-session-secret-for-admin-permissions-api';

const OWNER_DID = 'did:plc:owner1';
const ADMIN_DID = 'did:plc:admin1';
const MOD_DID = 'did:plc:mod1';
const EDITOR_DID = 'did:plc:editor1';
const MEMBER_DID = 'did:plc:member1';
const TARGET_DID = 'did:plc:target1';

function context(): ExecutionContext {
  return { waitUntil: () => {}, passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext;
}

interface SeedAccount {
  did: string;
  handle?: string;
  roles?: Role[];
  opsScopes?: OpsScope[];
  displayName?: string;
  githubLogin?: string;
  suspended?: boolean;
}

describe('Admin Permissions, Roles & Moderation API', () => {
  let root: string;
  let server: TestHarness;
  let env: AdminEnv;
  let db: D1Database;

  async function signIn(account: SeedAccount): Promise<string> {
    const now = new Date().toISOString();
    const handleName = account.handle ?? null;
    await upsertAccount(env.DB, account.did, now, handleName);
    if (account.suspended) {
      await db.prepare("UPDATE accounts SET status = 'suspended' WHERE did = ?").bind(account.did).run();
    }
    for (const role of account.roles ?? []) {
      await db
        .prepare('INSERT INTO role_grants (did, role, granted_by_did, granted_at) VALUES (?, ?, ?, ?)')
        .bind(account.did, role, OWNER_DID, now)
        .run();
    }
    for (const scope of account.opsScopes ?? []) {
      await db
        .prepare('INSERT INTO ops_scopes (did, scope, granted_by_did, granted_at) VALUES (?, ?, ?, ?)')
        .bind(account.did, scope, OWNER_DID, now)
        .run();
    }
    if (account.displayName) {
      await db
        .prepare('INSERT INTO profiles (author_did, profile_json, updated_at) VALUES (?, ?, ?)')
        .bind(account.did, JSON.stringify({ displayName: account.displayName }), now)
        .run();
    }
    if (account.githubLogin) {
      await db
        .prepare('INSERT INTO github_links (author_did, github_user_id, github_login, verified_at) VALUES (?, ?, ?, ?)')
        .bind(account.did, `gh-${account.did}`, account.githubLogin, now)
        .run();
    }
    const sessionId = crypto.randomUUID();
    await createOAuthSession(env.DB, {
      sessionId,
      did: account.did,
      handle: handleName,
      pdsUrl: 'https://pds.example.com',
      issuer: 'https://auth.example.com',
      accessToken: 'access-token',
      refreshToken: 'refresh-token',
      dpopJwkJson: (await generateDpopKeyPair()).privateJwkJson,
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    });
    return buildSessionCookie(await signSessionToken(sessionId, SESSION_SECRET), ORIGIN).split(';')[0];
  }

  async function call(
    method: string,
    path: string,
    options: { body?: unknown; cookie?: string | null; origin?: string | null; outbound?: Outbound } = {},
  ) {
    const headers = new Headers();
    if (options.cookie) headers.set('cookie', options.cookie);
    if (options.body !== undefined) headers.set('content-type', 'application/json');
    const origin = options.origin === undefined ? ORIGIN : options.origin;
    if (origin !== null && method !== 'GET') headers.set('origin', origin);
    const request = new Request(`${ORIGIN}${path}`, {
      method,
      headers,
      ...(options.body !== undefined && {
        body: typeof options.body === 'string' ? options.body : JSON.stringify(options.body),
      }),
    });
    const testEnv = { ...env, SESSION_SECRET } as AdminEnv;
    const response = await handle(request, testEnv as unknown as Env, context(), {} as Cache, options.outbound);
    const text = await response.text();
    return { response, body: (text ? JSON.parse(text) : null) as Record<string, unknown> };
  }

  async function auditRows(targetId?: string) {
    const query = targetId
      ? db.prepare('SELECT * FROM admin_actions WHERE target_id = ? ORDER BY created_at, id').bind(targetId)
      : db.prepare('SELECT * FROM admin_actions ORDER BY created_at, id');
    return (await query.all<Record<string, unknown>>()).results;
  }

  beforeAll(async () => {
    const copy = copyWorkerProject('worker-admin-perms-');
    root = copy.root;
    server = createTestHarness({ root: copy.workerRoot, workers: [{ configPath: './wrangler.jsonc' }] });
    await server.listen();
  });

  beforeEach(async () => {
    await server.reset();
    const worker = server.getWorker<AdminEnv>();
    await worker.applyD1Migrations('DB');
    env = await worker.getEnv();
    db = env.DB as unknown as D1Database;
  });

  afterAll(async () => {
    await server?.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('GET /api/me reports the decisions an ops account’s scopes grant together, not the scopes', async () => {
    const opsCookie = await signIn({
      did: 'did:plc:ops1',
      handle: 'ops.example.com',
      roles: ['ops'],
      opsScopes: ['petitions', 'mod'],
    });
    const { response, body } = await call('GET', '/api/me', { cookie: opsCookie });
    expect(response.status).toBe(200);
    expect(body).toEqual({
      authenticated: true,
      user: {
        did: 'did:plc:ops1',
        handle: 'ops.example.com',
        pdsUrl: 'https://pds.example.com',
        githubLink: null,
        roles: ['ops'],
        can: {
          'editor:curate': false,
          'mod:suspend_did': true,
          'ops:petitions': true,
          'admin:manage_roles': false,
          'owner:manage_admins': false,
          'feed:create': true,
          'webhook:manage': true,
          staff: true,
        },
      },
    });
  });

  it('GET /api/admin/users enforces 401/403/200 and supports ?q= and ?limit= filtering', async () => {
    const memberCookie = await signIn({ did: MEMBER_DID, handle: 'member.example.com' });
    const editorCookie = await signIn({ did: EDITOR_DID, handle: 'editor.example.com', roles: ['editor'] });
    const modCookie = await signIn({ did: MOD_DID, handle: 'mod.example.com', roles: ['mod'] });
    const adminCookie = await signIn({ did: ADMIN_DID, handle: 'admin.example.com', roles: ['admin'] });
    const ownerCookie = await signIn({ did: OWNER_DID, handle: 'owner.example.com', roles: ['owner'] });
    await signIn({
      did: TARGET_DID,
      handle: 'unrealdev.bsky.social',
      displayName: 'Unreal Wizard',
      githubLogin: 'unreal-wizard-gh',
      roles: ['ops'],
      opsScopes: ['reports'],
    });

    expect((await call('GET', '/api/admin/users')).response.status).toBe(401);
    expect((await call('GET', '/api/admin/users', { cookie: memberCookie })).response.status).toBe(403);
    expect((await call('GET', '/api/admin/users', { cookie: editorCookie })).response.status).toBe(403);

    for (const cookie of [modCookie, adminCookie, ownerCookie]) {
      const { response, body } = await call('GET', '/api/admin/users', { cookie });
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(body.ok).toBe(true);
      expect(Array.isArray(body.users)).toBe(true);
      expect((body.users as unknown[]).length).toBe(6);
    }

    // Search by displayName, githubLogin, handle, and did
    for (const q of ['Wizard', 'unreal-wizard-gh', 'unrealdev.bsky', TARGET_DID]) {
      const { response, body } = await call('GET', `/api/admin/users?q=${encodeURIComponent(q)}`, {
        cookie: adminCookie,
      });
      expect(response.status).toBe(200);
      const users = body.users as Array<Record<string, unknown>>;
      expect(users).toHaveLength(1);
      expect(users[0]).toMatchObject({
        did: TARGET_DID,
        handle: 'unrealdev.bsky.social',
        displayName: 'Unreal Wizard',
        githubLogin: 'unreal-wizard-gh',
        roles: ['ops'],
        opsScopes: ['reports'],
        moderationReason: null,
      });
    }

    // Limit parameter
    const limited = await call('GET', '/api/admin/users?limit=2', { cookie: adminCookie });
    expect(limited.response.status).toBe(200);
    expect((limited.body.users as unknown[]).length).toBe(2);
    expect((await call('GET', '/api/admin/users?limit=999', { cookie: adminCookie })).response.status).toBe(400);
  });

  it('GET /api/admin/users backfills missing accounts.handle via outbound DID resolution and persists to D1', async () => {
    const adminCookie = await signIn({ did: ADMIN_DID, handle: 'admin.example.com', roles: ['admin'] });
    const legacyDid = 'did:plc:legacyalice';
    await upsertAccount(env.DB, legacyDid, '2026-12-01T00:00:00.000Z');

    let outboundCalls = 0;
    const outbound: Outbound = async (url) => {
      outboundCalls += 1;
      expect(url).toBe(`https://plc.directory/${encodeURIComponent(legacyDid)}`);
      return new Response(
        JSON.stringify({
          id: legacyDid,
          alsoKnownAs: ['at://alice.bsky.social'],
          service: [
            {
              id: '#atproto_pds',
              type: 'AtprotoPersonalDataServer',
              serviceEndpoint: 'https://pds.example.com',
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    // Query with ?q=alice before handle was backfilled; backfill should resolve it first
    const first = await call('GET', '/api/admin/users?q=alice', { cookie: adminCookie, outbound });
    expect(first.response.status).toBe(200);
    expect(outboundCalls).toBe(1);
    const firstUsers = first.body.users as Array<Record<string, unknown>>;
    expect(firstUsers).toHaveLength(1);
    expect(firstUsers[0]).toMatchObject({
      did: legacyDid,
      handle: 'alice.bsky.social',
    });

    // Verify persisted in D1
    const dbRow = await db.prepare('SELECT handle FROM accounts WHERE did = ?').bind(legacyDid).first<{ handle: string | null }>();
    expect(dbRow?.handle).toBe('alice.bsky.social');

    // Subsequent request needs 0 outbound calls
    const second = await call('GET', '/api/admin/users', { cookie: adminCookie, outbound });
    expect(second.response.status).toBe(200);
    expect(outboundCalls).toBe(1);
    const secondUsers = second.body.users as Array<Record<string, unknown>>;
    expect(secondUsers.find((u) => u.did === legacyDid)?.handle).toBe('alice.bsky.social');
  });

  it('POST /api/admin/roles enforces Origin CSRF, admin vs owner boundaries, protected roles, and writes audit rows', async () => {
    const memberCookie = await signIn({ did: MEMBER_DID, handle: 'member.example.com' });
    const modCookie = await signIn({ did: MOD_DID, handle: 'mod.example.com', roles: ['mod'] });
    const adminCookie = await signIn({ did: ADMIN_DID, handle: 'admin.example.com', roles: ['admin'] });
    const ownerCookie = await signIn({ did: OWNER_DID, handle: 'owner.example.com', roles: ['owner'] });
    await signIn({ did: TARGET_DID, handle: 'target.example.com' });

    // Cross-origin CSRF rejection
    const csrfFail = await call('POST', '/api/admin/roles', {
      cookie: ownerCookie,
      origin: 'https://evil.example',
      body: { did: TARGET_DID, role: 'editor', action: 'grant' },
    });
    expect(csrfFail.response.status).toBe(403);
    expect(csrfFail.body.error).toBe('cross_origin');

    // Non-admins cannot grant roles
    expect(
      (
        await call('POST', '/api/admin/roles', {
          cookie: memberCookie,
          body: { did: TARGET_DID, role: 'editor', action: 'grant' },
        })
      ).response.status,
    ).toBe(403);
    expect(
      (
        await call('POST', '/api/admin/roles', {
          cookie: modCookie,
          body: { did: TARGET_DID, role: 'editor', action: 'grant' },
        })
      ).response.status,
    ).toBe(403);

    // Admin cannot grant or revoke 'admin' role (owner only)
    expect(
      (
        await call('POST', '/api/admin/roles', {
          cookie: adminCookie,
          body: { did: TARGET_DID, role: 'admin', action: 'grant' },
        })
      ).response.status,
    ).toBe(403);

    // Protected roles ('owner', 'member') cannot be granted/revoked
    for (const protectedRole of ['owner', 'member']) {
      expect(
        (
          await call('POST', '/api/admin/roles', {
            cookie: ownerCookie,
            body: { did: TARGET_DID, role: protectedRole, action: 'grant' },
          })
        ).response.status,
      ).toBe(403);
    }

    // Admin grants and revokes editor/mod/ops
    for (const role of ['editor', 'mod', 'ops'] as const) {
      const grantRes = await call('POST', '/api/admin/roles', {
        cookie: adminCookie,
        body: { did: TARGET_DID, role, action: 'grant' },
      });
      expect(grantRes.response.status).toBe(200);
      expect(grantRes.body.roles).toContain(role);
    }

    const revokeMod = await call('POST', '/api/admin/roles', {
      cookie: adminCookie,
      body: { did: TARGET_DID, role: 'mod', action: 'revoke' },
    });
    expect(revokeMod.response.status).toBe(200);
    expect(revokeMod.body.roles).toEqual(['editor', 'ops']);

    // Owner grants and revokes admin
    const grantAdmin = await call('POST', '/api/admin/roles', {
      cookie: ownerCookie,
      body: { did: TARGET_DID, role: 'admin', action: 'grant' },
    });
    expect(grantAdmin.response.status).toBe(200);
    expect(grantAdmin.body.roles).toEqual(['admin', 'editor', 'ops']);

    const revokeAdmin = await call('POST', '/api/admin/roles', {
      cookie: ownerCookie,
      body: { did: TARGET_DID, role: 'admin', action: 'revoke' },
    });
    expect(revokeAdmin.response.status).toBe(200);
    expect(revokeAdmin.body.roles).toEqual(['editor', 'ops']);

    // Missing target returns 404
    expect(
      (
        await call('POST', '/api/admin/roles', {
          cookie: ownerCookie,
          body: { did: 'did:plc:doesnotexist', role: 'editor', action: 'grant' },
        })
      ).response.status,
    ).toBe(404);

    // Audit rows recorded
    const rows = await auditRows(TARGET_DID);
    expect(rows.map((r) => r.action)).toEqual([
      'grant_role',
      'grant_role',
      'grant_role',
      'revoke_role',
      'grant_role',
      'revoke_role',
    ]);
    expect(rows[0].actor_did).toBe(ADMIN_DID);
    expect(rows[4].actor_did).toBe(OWNER_DID);
  });

  it('POST /api/admin/ops-scopes grants and revokes ops_scopes with ops:manage_scopes permission', async () => {
    const opsCookie = await signIn({
      did: 'did:plc:ops1',
      handle: 'ops.example.com',
      roles: ['ops'],
      opsScopes: ['petitions'],
    });
    const adminCookie = await signIn({ did: ADMIN_DID, handle: 'admin.example.com', roles: ['admin'] });
    await signIn({ did: TARGET_DID, handle: 'target.example.com', roles: ['ops'] });

    // Bare ops cannot manage ops scopes
    expect(
      (
        await call('POST', '/api/admin/ops-scopes', {
          cookie: opsCookie,
          body: { did: TARGET_DID, scope: 'mod', action: 'grant' },
        })
      ).response.status,
    ).toBe(403);

    // Admin grants and revokes scopes
    const grantRes = await call('POST', '/api/admin/ops-scopes', {
      cookie: adminCookie,
      body: { did: TARGET_DID, scope: 'petitions', action: 'grant' },
    });
    expect(grantRes.response.status).toBe(200);
    expect(grantRes.body).toEqual({
      ok: true,
      did: TARGET_DID,
      roles: ['ops'],
      opsScopes: ['petitions'],
    });

    const revokeRes = await call('POST', '/api/admin/ops-scopes', {
      cookie: adminCookie,
      body: { did: TARGET_DID, scope: 'petitions', action: 'revoke' },
    });
    expect(revokeRes.response.status).toBe(200);
    expect(revokeRes.body.opsScopes).toEqual([]);

    const rows = await auditRows(TARGET_DID);
    expect(rows.map((r) => r.action)).toEqual(['grant_ops_scope', 'revoke_ops_scope']);
  });

  it('POST /api/admin/moderation suspends (with immediate session lockout), protects owner/admin, and unsuspends', async () => {
    const ownerCookie = await signIn({ did: OWNER_DID, handle: 'owner.example.com', roles: ['owner'] });
    const adminCookie = await signIn({ did: ADMIN_DID, handle: 'admin.example.com', roles: ['admin'] });
    const modCookie = await signIn({ did: MOD_DID, handle: 'mod.example.com', roles: ['mod'] });
    const editorCookie = await signIn({ did: EDITOR_DID, handle: 'editor.example.com', roles: ['editor'] });
    const targetCookie = await signIn({ did: TARGET_DID, handle: 'target.example.com' });

    // Editor cannot moderate
    expect(
      (
        await call('POST', '/api/admin/moderation', {
          cookie: editorCookie,
          body: { did: TARGET_DID, action: 'suspend', reason: 'spam' },
        })
      ).response.status,
    ).toBe(403);

    // Cannot suspend self
    expect(
      (
        await call('POST', '/api/admin/moderation', {
          cookie: modCookie,
          body: { did: MOD_DID, action: 'suspend', reason: 'oops' },
        })
      ).response.status,
    ).toBe(400);

    // Cannot suspend owner (ever)
    expect(
      (
        await call('POST', '/api/admin/moderation', {
          cookie: adminCookie,
          body: { did: OWNER_DID, action: 'suspend', reason: 'coup' },
        })
      ).response.status,
    ).toBe(403);

    // Mod/admin cannot suspend admin (owner only)
    expect(
      (
        await call('POST', '/api/admin/moderation', {
          cookie: modCookie,
          body: { did: ADMIN_DID, action: 'suspend', reason: 'test' },
        })
      ).response.status,
    ).toBe(403);

    // Mod suspends target -> sets status='suspended', writes did_moderation, deletes oauth_sessions
    const suspendRes = await call('POST', '/api/admin/moderation', {
      cookie: modCookie,
      body: { did: TARGET_DID, action: 'suspend', reason: 'Spamming catalog submissions' },
    });
    expect(suspendRes.response.status).toBe(200);
    expect(suspendRes.body).toEqual({ ok: true, did: TARGET_DID, status: 'suspended' });

    const accountRow = await db
      .prepare('SELECT status FROM accounts WHERE did = ?')
      .bind(TARGET_DID)
      .first<{ status: string }>();
    expect(accountRow?.status).toBe('suspended');

    const modRow = await db
      .prepare('SELECT role, notes FROM did_moderation WHERE did = ?')
      .bind(TARGET_DID)
      .first<{ role: string; notes: string }>();
    expect(modRow).toEqual({ role: 'blocked', notes: 'Spamming catalog submissions' });

    const sessionCount = await db
      .prepare('SELECT count(*) AS c FROM oauth_sessions WHERE did = ?')
      .bind(TARGET_DID)
      .first<{ c: number }>();
    expect(sessionCount?.c).toBe(0);

    // Target's existing cookie is immediately invalid
    const meAfterSuspend = await call('GET', '/api/me', { cookie: targetCookie });
    expect(meAfterSuspend.body).toEqual({ authenticated: false, user: null });

    // Users list surfaces moderationReason
    const listAfterSuspend = await call('GET', `/api/admin/users?q=${encodeURIComponent(TARGET_DID)}`, {
      cookie: ownerCookie,
    });
    expect((listAfterSuspend.body.users as Array<Record<string, unknown>>)[0].moderationReason).toBe(
      'Spamming catalog submissions',
    );

    // Unsuspend restores active status and clears did_moderation block
    const unsuspendRes = await call('POST', '/api/admin/moderation', {
      cookie: modCookie,
      body: { did: TARGET_DID, action: 'unsuspend' },
    });
    expect(unsuspendRes.response.status).toBe(200);
    expect(unsuspendRes.body).toEqual({ ok: true, did: TARGET_DID, status: 'active' });

    const accountAfter = await db
      .prepare('SELECT status FROM accounts WHERE did = ?')
      .bind(TARGET_DID)
      .first<{ status: string }>();
    expect(accountAfter?.status).toBe('active');

    const modAfter = await db
      .prepare('SELECT * FROM did_moderation WHERE did = ?')
      .bind(TARGET_DID)
      .first();
    expect(modAfter).toBeNull();

    const rows = await auditRows(TARGET_DID);
    expect(rows.map((r) => r.action)).toEqual(['suspend_did', 'unsuspend_did']);
  });
});
