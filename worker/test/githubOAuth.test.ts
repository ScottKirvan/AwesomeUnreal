import { rmSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestHarness, type TestHarness } from 'wrangler';
import { generateDpopKeyPair } from '../src/auth/atprotoOAuth.js';
import type { AuthEnv } from '../src/auth/routes.js';
import {
  buildSessionCookie,
  createOAuthSession,
  signSessionToken,
  upsertAccount,
} from '../src/auth/session.js';
import { handle } from '../src/index.js';
import type { Outbound } from '../src/submissions.js';
import { copyWorkerProject } from './workerProject.js';

const SESSION_SECRET = 'test-session-secret-github-oauth-0123456789';
const ORIGIN = 'https://awesomeunreal.scottkirvan.com';
const ALICE_DID = 'did:plc:alicegithub1';
const BOB_DID = 'did:plc:bobgithub2';
const GITHUB_CLIENT_ID = 'gh-client-id-test';
const GITHUB_CLIENT_SECRET = 'gh-client-secret-test';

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

describe('GitHub OAuth Account Linking', () => {
  let root: string;
  let workerRoot: string;
  let server: TestHarness;
  let baseEnv: AuthEnv;

  beforeAll(async () => {
    ({ root, workerRoot } = copyWorkerProject('worker-github-oauth-'));
    server = createTestHarness({ root: workerRoot, workers: [{ configPath: './wrangler.jsonc' }] });
    await server.listen();
  });

  beforeEach(async () => {
    const worker = server.getWorker<Env>();
    await worker.applyD1Migrations('DB');
    const env = await worker.getEnv();
    baseEnv = {
      ...env,
      SESSION_SECRET,
      SITE_ENV: 'production',
      GITHUB_OAUTH_CLIENT_ID: GITHUB_CLIENT_ID,
      GITHUB_OAUTH_CLIENT_SECRET: GITHUB_CLIENT_SECRET,
      OAUTH_RATE_LIMITER: { limit: vi.fn(async () => ({ success: true })) } as unknown as RateLimit,
    };
  });

  afterEach(async () => {
    await server.reset();
  });

  afterAll(async () => {
    await server?.close();
    rmSync(root, { recursive: true, force: true });
  });

  async function createSessionCookie(did: string, handleName = 'alice.bsky.social'): Promise<string> {
    await upsertAccount(baseEnv.DB, did);
    const dpop = await generateDpopKeyPair();
    const sessionId = crypto.randomUUID();
    const nowMs = Date.now();
    await createOAuthSession(baseEnv.DB, {
      sessionId,
      did,
      handle: handleName,
      pdsUrl: 'https://pds.example.com',
      issuer: 'https://auth.example.com',
      accessToken: 'atproto-access',
      refreshToken: 'atproto-refresh',
      dpopJwkJson: dpop.privateJwkJson,
      expiresAt: new Date(nowMs + 3600_000).toISOString(),
      createdAt: new Date(nowMs).toISOString(),
    });
    const token = await signSessionToken(sessionId, SESSION_SECRET, 3600, nowMs);
    return buildSessionCookie(token, ORIGIN, 3600).split(';')[0];
  }

  async function seedCatalogResource(id: string, githubOwner: string): Promise<void> {
    const recordJson = JSON.stringify({
      id,
      subjectUrl: `https://github.com/${githubOwner}/${id}`,
      name: id,
      category: 'Plugins',
      categorySlug: 'plugins',
      sourceType: 'github',
      ueVersions: ['5.5'],
      moduleType: 'runtime',
      isArchived: 0,
      githubStars: 10,
      githubOwner,
      updatedAt: '2026-01-01T00:00:00Z',
    });
    await baseEnv.DB
      .prepare(`INSERT INTO resources (id, record_json) VALUES (?, ?)`)
      .bind(id, recordJson)
      .run();
  }

  it('GET /oauth/github/login redirects unauthenticated requests and returns 401 when JSON is accepted', async () => {
    const redirectRes = await handle(
      new Request(`${ORIGIN}/oauth/github/login`),
      baseEnv,
      makeCtx(),
      dummyCache,
    );
    expect(redirectRes.status).toBe(302);
    expect(redirectRes.headers.get('location')).toBe('/profile/edit/?githubError=unauthenticated');

    const jsonRes = await handle(
      new Request(`${ORIGIN}/oauth/github/login?returnTo=/profile/`, {
        headers: { accept: 'application/json' },
      }),
      baseEnv,
      makeCtx(),
      dummyCache,
    );
    expect(jsonRes.status).toBe(401);
    expect(await jsonRes.json()).toMatchObject({ error: 'unauthenticated' });
  });

  it('GET /oauth/github/login handles missing GitHub OAuth configuration', async () => {
    const cookie = await createSessionCookie(ALICE_DID);
    const unconfiguredEnv: AuthEnv = {
      ...baseEnv,
      GITHUB_OAUTH_CLIENT_ID: undefined,
      GITHUB_OAUTH_CLIENT_SECRET: undefined,
    };

    const redirectRes = await handle(
      new Request(`${ORIGIN}/oauth/github/login`, { headers: { origin: ORIGIN, cookie } }),
      unconfiguredEnv,
      makeCtx(),
      dummyCache,
    );
    expect(redirectRes.status).toBe(302);
    expect(redirectRes.headers.get('location')).toBe('/profile/edit/?githubError=not_configured');

    const jsonRes = await handle(
      new Request(`${ORIGIN}/oauth/github/login`, {
        headers: { origin: ORIGIN, cookie, accept: 'application/json' },
      }),
      unconfiguredEnv,
      makeCtx(),
      dummyCache,
    );
    expect(jsonRes.status).toBe(503);
    expect(await jsonRes.json()).toMatchObject({ error: 'not_configured' });
  });

  it('GET /oauth/github/login redirects to GitHub with read:user read:org scope and stores single-use state', async () => {
    const cookie = await createSessionCookie(ALICE_DID);
    const res = await handle(
      new Request(`${ORIGIN}/oauth/github/login?returnTo=/profile/edit/`, {
        headers: { origin: ORIGIN, cookie },
      }),
      baseEnv,
      makeCtx(),
      dummyCache,
    );

    expect(res.status).toBe(302);
    const location = new URL(res.headers.get('location')!);
    expect(location.origin).toBe('https://github.com');
    expect(location.pathname).toBe('/login/oauth/authorize');
    expect(location.searchParams.get('client_id')).toBe(GITHUB_CLIENT_ID);
    expect(location.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/oauth/github/callback`);
    expect(location.searchParams.get('scope')).toBe('read:user read:org');
    expect(location.searchParams.get('allow_signup')).toBe('false');

    const state = location.searchParams.get('state')!;
    expect(state).toBeTruthy();

    const row = await baseEnv.DB
      .prepare(`SELECT state, did, issuer, return_to FROM oauth_state WHERE state = ?`)
      .bind(state)
      .first<{ state: string; did: string; issuer: string; return_to: string }>();
    expect(row).toEqual({
      state,
      did: ALICE_DID,
      issuer: 'github',
      return_to: '/profile/edit/',
    });
  });

  it('GET /oauth/github/callback handles access_denied and consumes state', async () => {
    const cookie = await createSessionCookie(ALICE_DID);
    const loginRes = await handle(
      new Request(`${ORIGIN}/oauth/github/login?returnTo=/profile/edit/`, { headers: { origin: ORIGIN, cookie } }),
      baseEnv,
      makeCtx(),
      dummyCache,
    );
    const state = new URL(loginRes.headers.get('location')!).searchParams.get('state')!;

    const cbRes = await handle(
      new Request(`${ORIGIN}/oauth/github/callback?error=access_denied&state=${encodeURIComponent(state)}`, {
        headers: { origin: ORIGIN, cookie },
      }),
      baseEnv,
      makeCtx(),
      dummyCache,
    );
    expect(cbRes.status).toBe(302);
    expect(cbRes.headers.get('location')).toBe('/profile/edit/?githubError=access_denied');

    const remaining = await baseEnv.DB
      .prepare(`SELECT state FROM oauth_state WHERE state = ?`)
      .bind(state)
      .first();
    expect(remaining).toBeNull();
  });

  it('GET /oauth/github/callback rejects expired/unknown state and session mismatch', async () => {
    const aliceCookie = await createSessionCookie(ALICE_DID);
    const bobCookie = await createSessionCookie(BOB_DID, 'bob.bsky.social');

    const unknownStateRes = await handle(
      new Request(`${ORIGIN}/oauth/github/callback?code=c1&state=nonexistent`, {
        headers: { origin: ORIGIN, cookie: aliceCookie },
      }),
      baseEnv,
      makeCtx(),
      dummyCache,
    );
    expect(unknownStateRes.status).toBe(302);
    expect(unknownStateRes.headers.get('location')).toBe('/profile/edit/?githubError=expired');

    const loginRes = await handle(
      new Request(`${ORIGIN}/oauth/github/login`, { headers: { origin: ORIGIN, cookie: aliceCookie } }),
      baseEnv,
      makeCtx(),
      dummyCache,
    );
    const state = new URL(loginRes.headers.get('location')!).searchParams.get('state')!;

    const mismatchRes = await handle(
      new Request(`${ORIGIN}/oauth/github/callback?code=c1&state=${encodeURIComponent(state)}`, {
        headers: { origin: ORIGIN, cookie: bobCookie },
      }),
      baseEnv,
      makeCtx(),
      dummyCache,
    );
    expect(mismatchRes.status).toBe(302);
    expect(mismatchRes.headers.get('location')).toBe('/profile/edit/?githubError=session_mismatch');
  });

  it('GET /oauth/github/callback exchanges code, upserts github_links, grants maintainer role on catalog match, and surfaces in /api/me', async () => {
    const cookie = await createSessionCookie(ALICE_DID);
    await seedCatalogResource('alice-plugin', 'AliceDev');

    const loginRes = await handle(
      new Request(`${ORIGIN}/oauth/github/login?returnTo=/profile/edit/`, { headers: { origin: ORIGIN, cookie } }),
      baseEnv,
      makeCtx(),
      dummyCache,
    );
    const state = new URL(loginRes.headers.get('location')!).searchParams.get('state')!;

    const outbound: Outbound = async (input) => {
      const url = input.toString();
      if (url === 'https://github.com/login/oauth/access_token') {
        return Response.json({ access_token: 'gho_secret_token_never_stored', token_type: 'bearer' });
      }
      if (url === 'https://api.github.com/user') {
        return Response.json({ id: 987654, login: 'alicedev' });
      }
      if (url === 'https://api.github.com/user/orgs') {
        return Response.json([]);
      }
      throw new Error(`Unexpected outbound URL: ${url}`);
    };

    const cbRes = await handle(
      new Request(`${ORIGIN}/oauth/github/callback?code=gh-code-1&state=${encodeURIComponent(state)}`, {
        headers: { origin: ORIGIN, cookie },
      }),
      baseEnv,
      makeCtx(),
      dummyCache,
      outbound,
    );
    expect(cbRes.status).toBe(302);
    expect(cbRes.headers.get('location')).toBe('/profile/edit/?githubLinked=1');

    const linkRow = await baseEnv.DB
      .prepare(`SELECT author_did, github_user_id, github_login FROM github_links WHERE author_did = ?`)
      .bind(ALICE_DID)
      .first<{ author_did: string; github_user_id: string; github_login: string }>();
    expect(linkRow).toEqual({
      author_did: ALICE_DID,
      github_user_id: '987654',
      github_login: 'alicedev',
    });

    const roleRow = await baseEnv.DB
      .prepare(`SELECT role, granted_by_did FROM role_grants WHERE did = ?`)
      .bind(ALICE_DID)
      .first<{ role: string; granted_by_did: string }>();
    expect(roleRow).toEqual({
      role: 'maintainer',
      granted_by_did: 'system:github_oauth',
    });

    const meRes = await handle(
      new Request(`${ORIGIN}/api/me`, { headers: { origin: ORIGIN, cookie } }),
      baseEnv,
      makeCtx(),
      dummyCache,
    );
    expect(meRes.status).toBe(200);
    const meJson = (await meRes.json()) as {
      authenticated: boolean;
      user: {
        did: string;
        githubLink: { githubUserId: string; githubLogin: string; verifiedAt: string } | null;
        roles: string[];
      };
    };
    expect(meJson.authenticated).toBe(true);
    expect(meJson.user.githubLink).toMatchObject({
      githubUserId: '987654',
      githubLogin: 'alicedev',
    });
    expect(meJson.user.roles).toEqual(['maintainer']);
  });

  it('GET /oauth/github/callback returns already_linked when GitHub user is linked to another DID', async () => {
    const aliceCookie = await createSessionCookie(ALICE_DID);
    const bobCookie = await createSessionCookie(BOB_DID, 'bob.bsky.social');

    await baseEnv.DB
      .prepare(
        `INSERT INTO github_links (author_did, github_user_id, github_login, verified_at)
         VALUES (?, '555123', 'shareduser', '2026-01-01T00:00:00Z')`,
      )
      .bind(ALICE_DID)
      .run();

    const loginRes = await handle(
      new Request(`${ORIGIN}/oauth/github/login`, { headers: { origin: ORIGIN, cookie: bobCookie } }),
      baseEnv,
      makeCtx(),
      dummyCache,
    );
    const state = new URL(loginRes.headers.get('location')!).searchParams.get('state')!;

    const outbound: Outbound = async (input) => {
      const url = input.toString();
      if (url === 'https://github.com/login/oauth/access_token') {
        return Response.json({ access_token: 'gho_bob_token' });
      }
      if (url === 'https://api.github.com/user') {
        return Response.json({ id: 555123, login: 'shareduser' });
      }
      throw new Error(`Unexpected outbound URL: ${url}`);
    };

    const cbRes = await handle(
      new Request(`${ORIGIN}/oauth/github/callback?code=gh-code-2&state=${encodeURIComponent(state)}`, {
        headers: { origin: ORIGIN, cookie: bobCookie },
      }),
      baseEnv,
      makeCtx(),
      dummyCache,
      outbound,
    );
    expect(cbRes.status).toBe(302);
    expect(cbRes.headers.get('location')).toBe('/profile/edit/?githubError=already_linked');

    const bobLink = await baseEnv.DB
      .prepare(`SELECT author_did FROM github_links WHERE author_did = ?`)
      .bind(BOB_DID)
      .first();
    expect(bobLink).toBeNull();

    // Ensure Alice's link is untouched
    const aliceMe = await handle(
      new Request(`${ORIGIN}/api/me`, { headers: { origin: ORIGIN, cookie: aliceCookie } }),
      baseEnv,
      makeCtx(),
      dummyCache,
    );
    expect(((await aliceMe.json()) as { user: { githubLink: { githubLogin: string } } }).user.githubLink.githubLogin).toBe(
      'shareduser',
    );
  });

  it('DELETE /api/github-link requires auth, unlinks GitHub, and removes system:github_oauth maintainer role', async () => {
    const unauthRes = await handle(
      new Request(`${ORIGIN}/api/github-link`, { method: 'DELETE' }),
      baseEnv,
      makeCtx(),
      dummyCache,
    );
    expect(unauthRes.status).toBe(401);

    const cookie = await createSessionCookie(ALICE_DID);
    await baseEnv.DB.batch([
      baseEnv.DB
        .prepare(
          `INSERT INTO github_links (author_did, github_user_id, github_login, verified_at)
           VALUES (?, '987654', 'alicedev', '2026-01-01T00:00:00Z')`,
        )
        .bind(ALICE_DID),
      baseEnv.DB
        .prepare(
          `INSERT INTO role_grants (did, role, granted_by_did, granted_at)
           VALUES (?, 'maintainer', 'system:github_oauth', '2026-01-01T00:00:00Z')`,
        )
        .bind(ALICE_DID),
      baseEnv.DB
        .prepare(
          `INSERT INTO role_grants (did, role, granted_by_did, granted_at)
           VALUES (?, 'editor', 'did:plc:admin', '2026-01-01T00:00:00Z')`,
        )
        .bind(ALICE_DID),
    ]);

    const delRes = await handle(
      new Request(`${ORIGIN}/api/github-link`, { method: 'DELETE', headers: { origin: ORIGIN, cookie } }),
      baseEnv,
      makeCtx(),
      dummyCache,
    );
    expect(delRes.status).toBe(200);
    expect(await delRes.json()).toEqual({ ok: true });

    const meRes = await handle(
      new Request(`${ORIGIN}/api/me`, { headers: { origin: ORIGIN, cookie } }),
      baseEnv,
      makeCtx(),
      dummyCache,
    );
    const meJson = (await meRes.json()) as {
      user: { githubLink: null; roles: string[] };
    };
    expect(meJson.user.githubLink).toBeNull();
    expect(meJson.user.roles).toEqual(['editor']);
  });
});
