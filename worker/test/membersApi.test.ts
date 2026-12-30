import { rmSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestHarness, type TestHarness } from 'wrangler';
import { generateDpopKeyPair } from '../src/auth/atprotoOAuth.js';
import type { AuthEnv } from '../src/auth/routes.js';
import { createOAuthSession, deleteOAuthSession, upsertAccount } from '../src/auth/session.js';
import { handle } from '../src/index.js';
import type { Outbound } from '../src/submissions.js';
import { copyWorkerProject } from './workerProject.js';

const ORIGIN = 'https://awesomeunreal.scottkirvan.com';

function makeCtx(): ExecutionContext {
  return {
    waitUntil: () => {},
    passThroughOnException: () => {},
    props: {},
  } as unknown as ExecutionContext;
}

const dummyCache = {
  match: async () => undefined,
  put: async () => {},
  delete: async () => false,
} as unknown as Cache;

describe('Members directory API (GET /api/members)', () => {
  let root: string;
  let workerRoot: string;
  let server: TestHarness;
  let baseEnv: AuthEnv;

  beforeAll(async () => {
    ({ root, workerRoot } = copyWorkerProject('worker-members-api-'));
    server = createTestHarness({ root: workerRoot, workers: [{ configPath: './wrangler.jsonc' }] });
    await server.listen();
  });

  beforeEach(async () => {
    const worker = server.getWorker<Env>();
    await worker.applyD1Migrations('DB');
    const env = await worker.getEnv();
    baseEnv = {
      ...env,
      SESSION_SECRET: 'test-session-secret-for-members-api',
    };
  });

  afterEach(async () => {
    await server.reset();
  });

  afterAll(async () => {
    await server?.close();
    rmSync(root, { recursive: true, force: true });
  });

  async function seedMember(options: {
    did: string;
    handle?: string;
    status?: 'active' | 'suspended';
    profileJson?: string | null;
    ueVersion?: string | null;
    platformsJson?: string | null;
    profileUpdatedAt?: string;
    githubLogin?: string;
    githubUserId?: string;
    isMaintainer?: boolean;
  }) {
    await upsertAccount(baseEnv.DB, options.did);
    if (options.status === 'suspended') {
      await baseEnv.DB.prepare(`UPDATE accounts SET status = 'suspended' WHERE did = ?`)
        .bind(options.did)
        .run();
    }

    if (options.handle) {
      const dpop = await generateDpopKeyPair();
      await createOAuthSession(baseEnv.DB, {
        sessionId: crypto.randomUUID(),
        did: options.did,
        handle: options.handle,
        pdsUrl: 'https://pds.example.com',
        issuer: 'https://auth.example.com',
        accessToken: 'access-token',
        refreshToken: 'refresh-token',
        dpopJwkJson: dpop.privateJwkJson,
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      });
    }

    if (options.profileJson !== undefined || options.ueVersion || options.platformsJson) {
      await baseEnv.DB.prepare(
        `INSERT INTO profiles (author_did, ue_version, platforms_json, profile_json, updated_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
        .bind(
          options.did,
          options.ueVersion ?? null,
          options.platformsJson ?? null,
          options.profileJson ?? null,
          options.profileUpdatedAt ?? '2026-12-20T00:00:00.000Z',
        )
        .run();
    }

    if (options.githubLogin) {
      await baseEnv.DB.prepare(
        `INSERT INTO github_links (author_did, github_user_id, github_login, verified_at)
         VALUES (?, ?, ?, ?)`,
      )
        .bind(
          options.did,
          options.githubUserId ?? `gh-${options.did}`,
          options.githubLogin,
          '2026-12-20T00:00:00.000Z',
        )
        .run();
    }

    if (options.isMaintainer) {
      await baseEnv.DB.prepare(
        `INSERT INTO role_grants (did, role, granted_by_did, granted_at)
         VALUES (?, 'maintainer', ?, ?)`,
      )
        .bind(options.did, options.did, '2026-12-20T00:00:00.000Z')
        .run();
    }
  }

  it('returns active accounts with parsed profile_json, githubLogin, isMaintainer, and handle while excluding suspended accounts', async () => {
    await seedMember({
      did: 'did:plc:alice',
      handle: 'alice.bsky.social',
      profileJson: JSON.stringify({
        displayName: 'Alice Unreal',
        bio: 'Building UE5 shaders',
        avatarUrl: 'https://cdn.example.com/alice.webp',
        bannerUrl: 'https://cdn.example.com/alice-banner.webp',
        websiteUrl: 'https://alice.dev',
        ueVersions: ['5.7', '5.6'],
        platforms: ['Win64', 'Linux'],
      }),
      ueVersion: '5.7',
      platformsJson: JSON.stringify(['Win64', 'Linux']),
      profileUpdatedAt: '2026-12-25T10:00:00.000Z',
      githubLogin: 'AliceUE',
      githubUserId: '101',
      isMaintainer: true,
    });

    await seedMember({
      did: 'did:plc:bob',
      handle: 'bob.bsky.social',
      profileJson: '{not-valid-json',
      ueVersion: '5.5',
      platformsJson: JSON.stringify(['Mac']),
      profileUpdatedAt: '2026-12-24T10:00:00.000Z',
    });

    await seedMember({
      did: 'did:plc:suspended',
      handle: 'suspended.bsky.social',
      status: 'suspended',
      profileJson: JSON.stringify({ displayName: 'Suspended User' }),
      githubLogin: 'SuspendedDev',
      githubUserId: '999',
      isMaintainer: true,
    });

    const res = await handle(
      new Request(`${ORIGIN}/api/members`),
      baseEnv,
      makeCtx(),
      dummyCache,
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');

    const body = (await res.json()) as {
      ok: boolean;
      members: Array<Record<string, unknown>>;
    };
    expect(body.ok).toBe(true);
    expect(body.members).toHaveLength(2);
    expect(body.members.map((m) => m.did)).toEqual(['did:plc:alice', 'did:plc:bob']);

    expect(body.members[0]).toEqual({
      did: 'did:plc:alice',
      handle: 'alice.bsky.social',
      displayName: 'Alice Unreal',
      bio: 'Building UE5 shaders',
      avatarUrl: 'https://cdn.example.com/alice.webp',
      bannerUrl: 'https://cdn.example.com/alice-banner.webp',
      websiteUrl: 'https://alice.dev',
      ueVersions: ['5.7', '5.6'],
      platforms: ['Win64', 'Linux'],
      githubLogin: 'AliceUE',
      isMaintainer: true,
      submittedCount: 0,
      updatedAt: '2026-12-25T10:00:00.000Z',
    });

    expect(body.members[1]).toEqual({
      did: 'did:plc:bob',
      handle: 'bob.bsky.social',
      displayName: null,
      bio: null,
      avatarUrl: null,
      bannerUrl: null,
      websiteUrl: null,
      ueVersions: ['5.5'],
      platforms: ['Mac'],
      githubLogin: null,
      isMaintainer: false,
      submittedCount: 0,
      updatedAt: '2026-12-24T10:00:00.000Z',
    });
  });

  it('retains member handle in GET /api/members after oauth_sessions row is deleted on logout', async () => {
    const did = 'did:plc:loggedout';
    const sessionId = crypto.randomUUID();
    const dpop = await generateDpopKeyPair();

    await upsertAccount(baseEnv.DB, did, '2026-12-26T00:00:00.000Z', 'loggedout.bsky.social');
    await createOAuthSession(baseEnv.DB, {
      sessionId,
      did,
      handle: 'loggedout.bsky.social',
      pdsUrl: 'https://pds.example.com',
      issuer: 'https://auth.example.com',
      accessToken: 'access-token',
      refreshToken: 'refresh-token',
      dpopJwkJson: dpop.privateJwkJson,
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    });

    await deleteOAuthSession(baseEnv.DB, sessionId);

    // Calling upsertAccount again without a handle should preserve the existing handle.
    await upsertAccount(baseEnv.DB, did, '2026-12-26T01:00:00.000Z');

    const res = await handle(
      new Request(`${ORIGIN}/api/members`),
      baseEnv,
      makeCtx(),
      dummyCache,
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      members: Array<{ did: string; handle: string | null }>;
    };
    expect(body.ok).toBe(true);
    expect(body.members).toHaveLength(1);
    expect(body.members[0]).toMatchObject({
      did,
      handle: 'loggedout.bsky.social',
    });
  });

  it('backfills missing accounts.handle in GET /api/members via outbound DID resolution and persists to D1', async () => {
    const legacyDid = 'did:plc:legacybob';
    await upsertAccount(baseEnv.DB, legacyDid, '2026-12-01T00:00:00.000Z');

    let outboundCalls = 0;
    const outbound: Outbound = async (url) => {
      outboundCalls += 1;
      expect(url).toBe(`https://plc.directory/${encodeURIComponent(legacyDid)}`);
      return new Response(
        JSON.stringify({
          id: legacyDid,
          alsoKnownAs: ['at://bob.bsky.social'],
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

    const firstRes = await handle(
      new Request(`${ORIGIN}/api/members`),
      baseEnv,
      makeCtx(),
      dummyCache,
      outbound,
    );
    expect(firstRes.status).toBe(200);
    expect(outboundCalls).toBe(1);
    const firstBody = (await firstRes.json()) as {
      ok: boolean;
      members: Array<{ did: string; handle: string | null }>;
    };
    expect(firstBody.ok).toBe(true);
    expect(firstBody.members).toHaveLength(1);
    expect(firstBody.members[0]).toMatchObject({
      did: legacyDid,
      handle: 'bob.bsky.social',
    });

    const dbRow = await baseEnv.DB.prepare('SELECT handle FROM accounts WHERE did = ?')
      .bind(legacyDid)
      .first<{ handle: string | null }>();
    expect(dbRow?.handle).toBe('bob.bsky.social');

    // Subsequent request needs 0 outbound calls
    const secondRes = await handle(
      new Request(`${ORIGIN}/api/members`),
      baseEnv,
      makeCtx(),
      dummyCache,
      outbound,
    );
    expect(secondRes.status).toBe(200);
    expect(outboundCalls).toBe(1);
    const secondBody = (await secondRes.json()) as {
      ok: boolean;
      members: Array<{ did: string; handle: string | null }>;
    };
    expect(secondBody.members[0]).toMatchObject({
      did: legacyDid,
      handle: 'bob.bsky.social',
    });
  });

  it('returns 405 method_not_allowed for POST /api/members', async () => {
    const res = await handle(
      new Request(`${ORIGIN}/api/members`, { method: 'POST' }),
      baseEnv,
      makeCtx(),
      dummyCache,
    );

    expect(res.status).toBe(405);
    expect(res.headers.get('allow')).toBe('GET, HEAD');
    expect(await res.json()).toMatchObject({ error: 'method_not_allowed' });
  });

  it('includes submittedCount for published/listed submissions by submitter_did', async () => {
    const did = 'did:plc:submitter1';
    const now = new Date().toISOString();
    await baseEnv.DB.prepare('INSERT INTO accounts (did, status, handle, created_at) VALUES (?, ?, ?, ?)')
      .bind(did, 'active', 'alice.bsky.social', now)
      .run();

    const insertSub = (id: string, url: string, status: string, resourceId: string | null) =>
      baseEnv.DB.prepare(
        `INSERT INTO submissions (id, submitter_did, name, name_source, description, submitted_url, subject_url, category, status, resource_id, created_at, updated_at)
         VALUES (?, ?, ?, 'github', 'Desc', ?, ?, 'Gameplay', ?, ?, ?, ?)`,
      )
        .bind(id, did, id, url, url, status, resourceId, now, now)
        .run();

    await insertSub('s1', 'https://github.com/a/one', 'published', 'a-one-111');
    await insertSub('s2', 'https://github.com/a/two', 'merged', 'a-two-222');
    await insertSub('s3', 'https://github.com/a/three', 'received', null);
    await insertSub('s4', 'https://github.com/a/four', 'unpublished', 'a-four-444');

    const res = await handle(new Request(`${ORIGIN}/api/members`), baseEnv, makeCtx(), dummyCache);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; members: Array<{ did: string; submittedCount: number }> };
    expect(body.members.find((m) => m.did === did)?.submittedCount).toBe(2);
  });
});
