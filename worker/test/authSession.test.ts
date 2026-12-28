import { rmSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestHarness, type TestHarness } from 'wrangler';
import {
  buildClientMetadata,
  CLIENT_METADATA_ROUTE,
  OAUTH_CALLBACK_ROUTE,
  OAUTH_JWKS_ROUTE,
} from '../src/auth/clientMetadata.js';
import {
  buildClearSessionCookie,
  buildSessionCookie,
  consumeOAuthState,
  createOAuthSession,
  deleteOAuthSession,
  getOAuthSession,
  pruneExpiredAuthRows,
  readSessionCookie,
  saveOAuthState,
  signSessionToken,
  upsertAccount,
  verifySessionToken,
} from '../src/auth/session.js';
import { handle } from '../src/index.js';
import { copyWorkerProject } from './workerProject.js';

function makeEnv(siteEnv: 'production' | 'staging' = 'production'): Env {
  return {
    ASSETS: { fetch: vi.fn(async () => new Response('from assets', { status: 200 })) } as unknown as Fetcher,
    DB: {} as D1Database,
    BUCKET: {} as R2Bucket,
    MCP_RATE_LIMITER: {} as RateLimit,
    SUBMISSION_RATE_LIMITER: {} as RateLimit,
    OAUTH_RATE_LIMITER: {} as RateLimit,
    PREVIEW_RATE_LIMITER: {} as RateLimit,
    SITE_ENV: siteEnv,
    TURNSTILE_SITE_KEY: '1x00000000000000000000AA' as Env['TURNSTILE_SITE_KEY'],
    ACCESS_TEAM_DOMAIN: '' as Env['ACCESS_TEAM_DOMAIN'],
    ACCESS_AUD: '' as Env['ACCESS_AUD'],
  };
}

function makeCtx(): ExecutionContext {
  return {
    waitUntil: () => {},
    passThroughOnException: () => {},
    props: {},
  } as unknown as ExecutionContext;
}

describe('ATProto OAuth client metadata', () => {
  it('builds confidential ATProto client metadata for an origin', () => {
    const metadata = buildClientMetadata('https://awesomeunreal.scottkirvan.com/');
    expect(metadata).toEqual({
      client_id: `https://awesomeunreal.scottkirvan.com${CLIENT_METADATA_ROUTE}`,
      client_name: 'AwesomeUnreal',
      client_uri: 'https://awesomeunreal.scottkirvan.com',
      redirect_uris: [`https://awesomeunreal.scottkirvan.com${OAUTH_CALLBACK_ROUTE}`],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      scope: 'atproto transition:generic',
      token_endpoint_auth_method: 'private_key_jwt',
      token_endpoint_auth_signing_alg: 'ES256',
      dpop_bound_access_tokens: true,
      application_type: 'web',
      jwks_uri: `https://awesomeunreal.scottkirvan.com${OAUTH_JWKS_ROUTE}`,
    });
  });

  it('omits jwks_uri and signing alg when hasPublicJwk is false', () => {
    const metadata = buildClientMetadata('https://staging.awesomeunreal.scottkirvan.com', { hasPublicJwk: false });
    expect(metadata.token_endpoint_auth_method).toBe('none');
    expect(metadata.token_endpoint_auth_signing_alg).toBeUndefined();
    expect(metadata.jwks_uri).toBeUndefined();
  });

  it('given GET /oauth/client-metadata.json on the Worker, then it serves the site metadata with Cache-Control', async () => {
    const response = await handle(
      new Request('https://awesomeunreal.scottkirvan.com/oauth/client-metadata.json'),
      makeEnv('staging'),
      makeCtx(),
      {} as Cache,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('public, max-age=300');
    expect(await response.json()).toEqual(buildClientMetadata('https://staging.awesomeunreal.scottkirvan.com'));
  });

  it('given POST /oauth/client-metadata.json, then it returns 405 with Allow: GET, HEAD', async () => {
    const response = await handle(
      new Request('https://awesomeunreal.scottkirvan.com/oauth/client-metadata.json', { method: 'POST' }),
      makeEnv('production'),
      makeCtx(),
      {} as Cache,
    );

    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('GET, HEAD');
  });
});

describe('session cookie signing and serialization', () => {
  const secret = 'test-hmac-secret-0123456789abcdef';

  it('given a signed session token, when verified with the same secret before expiry, then it returns the session ID', async () => {
    const now = 1_700_000_000_000;
    const token = await signSessionToken('sess-123', secret, 60, now);

    expect(await verifySessionToken(token, secret, now + 59_000)).toBe('sess-123');
  });

  it('given a tampered, wrong-secret, malformed, or expired token, then verification returns null', async () => {
    const now = 1_700_000_000_000;
    const token = await signSessionToken('sess-123', secret, 60, now);
    const [payload, sig] = token.split('.');
    const flippedSig = (sig[0] === 'A' ? 'B' : 'A') + sig.slice(1);
    const flippedPayload = (payload[0] === 'A' ? 'B' : 'A') + payload.slice(1);

    expect(await verifySessionToken(`${payload}.${flippedSig}`, secret, now)).toBeNull();
    expect(await verifySessionToken(`${flippedPayload}.${sig}`, secret, now)).toBeNull();
    expect(await verifySessionToken(token, 'wrong-secret', now)).toBeNull();
    expect(await verifySessionToken('not-a-token', secret, now)).toBeNull();
    expect(await verifySessionToken(token, secret, now + 60_000)).toBeNull();
  });

  it('given HTTPS vs localhost HTTP, then cookie names and Secure flags follow the origin', () => {
    const httpsCookie = buildSessionCookie('tok', 'https://awesomeunreal.scottkirvan.com', 300);
    expect(httpsCookie).toBe('__Host-au_session=tok; Path=/; HttpOnly; SameSite=Lax; Max-Age=300; Secure');
    expect(buildClearSessionCookie('https://awesomeunreal.scottkirvan.com')).toBe(
      '__Host-au_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Secure',
    );

    const localCookie = buildSessionCookie('tok', 'http://localhost:8787', 300);
    expect(localCookie).toBe('au_session=tok; Path=/; HttpOnly; SameSite=Lax; Max-Age=300');
    expect(buildSessionCookie('tok', 'http://127.0.0.1:8787', 300)).toBe(
      'au_session=tok; Path=/; HttpOnly; SameSite=Lax; Max-Age=300',
    );

    const httpsReq = new Request('https://awesomeunreal.scottkirvan.com/api/health', {
      headers: { cookie: 'other=1; __Host-au_session=tok-https' },
    });
    expect(readSessionCookie(httpsReq)).toBe('tok-https');

    const localReq = new Request('http://localhost:8787/api/health', {
      headers: { cookie: 'au_session=tok-local; other=2' },
    });
    expect(readSessionCookie(localReq)).toBe('tok-local');
  });
});

describe('given D1 auth tables with Stage 3 migrations applied', () => {
  let root: string;
  let workerRoot: string;
  let server: TestHarness;
  let db: D1Database;

  beforeAll(async () => {
    ({ root, workerRoot } = copyWorkerProject('worker-auth-'));
    server = createTestHarness({ root: workerRoot, workers: [{ configPath: './wrangler.jsonc' }] });
    await server.listen();
  });

  beforeEach(async () => {
    const worker = server.getWorker<{ DB: D1Database }>();
    await worker.applyD1Migrations('DB');
    db = (await worker.getEnv()).DB;
  });

  afterEach(async () => {
    await server.reset();
  });

  afterAll(async () => {
    await server?.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('when an OAuth state is saved and consumed, then it succeeds once and is rejected on replay', async () => {
    await saveOAuthState(db, {
      state: 'state-1',
      pkceVerifier: 'verifier-1',
      did: 'did:plc:alice',
      issuer: 'https://bsky.social',
      dpopJwkJson: '{"kty":"EC"}',
      returnTo: '/submit',
      expiresAt: '2026-12-26T19:00:00Z',
      createdAt: '2026-12-26T18:50:00Z',
    });

    const first = await consumeOAuthState(db, 'state-1', '2026-12-26T18:55:00Z');
    expect(first).toEqual({
      state: 'state-1',
      pkceVerifier: 'verifier-1',
      did: 'did:plc:alice',
      issuer: 'https://bsky.social',
      dpopJwkJson: '{"kty":"EC"}',
      returnTo: '/submit',
      expiresAt: '2026-12-26T19:00:00Z',
      createdAt: '2026-12-26T18:50:00Z',
    });

    const replay = await consumeOAuthState(db, 'state-1', '2026-12-26T18:55:01Z');
    expect(replay).toBeNull();
  });

  it('when an OAuth state is expired, then consuming it returns null and removes the row', async () => {
    await saveOAuthState(db, {
      state: 'state-expired',
      pkceVerifier: 'verifier-2',
      issuer: 'https://bsky.social',
      dpopJwkJson: '{"kty":"EC"}',
      expiresAt: '2026-12-26T18:00:00Z',
    });

    expect(await consumeOAuthState(db, 'state-expired', '2026-12-26T18:00:01Z')).toBeNull();
    const remaining = await db.prepare('SELECT COUNT(*) AS n FROM oauth_state WHERE state = ?').bind('state-expired').first<{ n: number }>();
    expect(remaining?.n).toBe(0);
  });

  it('when an OAuth session is created for an active account, then it is readable until deleted, expired, or suspended', async () => {
    const account = await upsertAccount(db, 'did:plc:bob', '2026-12-26T18:00:00Z');
    expect(account).toEqual({ did: 'did:plc:bob', status: 'active', createdAt: '2026-12-26T18:00:00Z' });

    await createOAuthSession(db, {
      sessionId: 'sess-bob',
      did: 'did:plc:bob',
      handle: 'bob.bsky.social',
      pdsUrl: 'https://pds.example',
      issuer: 'https://bsky.social',
      accessToken: 'at-1',
      refreshToken: 'rt-1',
      dpopJwkJson: '{"kty":"EC"}',
      expiresAt: '2026-12-27T00:00:00Z',
      createdAt: '2026-12-26T18:00:00Z',
    });

    const active = await getOAuthSession(db, 'sess-bob', '2026-12-26T19:00:00Z');
    expect(active?.did).toBe('did:plc:bob');
    expect(active?.handle).toBe('bob.bsky.social');

    expect(await getOAuthSession(db, 'sess-bob', '2026-12-27T00:00:00Z')).toBeNull();

    await db.prepare(`UPDATE accounts SET status = 'suspended' WHERE did = ?`).bind('did:plc:bob').run();
    expect(await upsertAccount(db, 'did:plc:bob')).toMatchObject({ status: 'suspended' });
    expect(await getOAuthSession(db, 'sess-bob', '2026-12-26T19:00:00Z')).toBeNull();

    await db.prepare(`UPDATE accounts SET status = 'active' WHERE did = ?`).bind('did:plc:bob').run();
    expect(await getOAuthSession(db, 'sess-bob', '2026-12-26T19:00:00Z')).not.toBeNull();

    await deleteOAuthSession(db, 'sess-bob');
    expect(await getOAuthSession(db, 'sess-bob', '2026-12-26T19:00:00Z')).toBeNull();
  });

  it('when expired auth rows are pruned, then only expired states and sessions are removed', async () => {
    await upsertAccount(db, 'did:plc:carol');
    await saveOAuthState(db, {
      state: 'old-state',
      pkceVerifier: 'v1',
      issuer: 'https://bsky.social',
      dpopJwkJson: '{}',
      expiresAt: '2026-12-26T10:00:00Z',
    });
    await saveOAuthState(db, {
      state: 'fresh-state',
      pkceVerifier: 'v2',
      issuer: 'https://bsky.social',
      dpopJwkJson: '{}',
      expiresAt: '2026-12-26T20:00:00Z',
    });
    await createOAuthSession(db, {
      sessionId: 'old-sess',
      did: 'did:plc:carol',
      pdsUrl: 'https://pds.example',
      issuer: 'https://bsky.social',
      accessToken: 'at-old',
      dpopJwkJson: '{}',
      expiresAt: '2026-12-26T10:00:00Z',
    });
    await createOAuthSession(db, {
      sessionId: 'fresh-sess',
      did: 'did:plc:carol',
      pdsUrl: 'https://pds.example',
      issuer: 'https://bsky.social',
      accessToken: 'at-fresh',
      dpopJwkJson: '{}',
      expiresAt: '2026-12-26T20:00:00Z',
    });

    const pruned = await pruneExpiredAuthRows(db, '2026-12-26T12:00:00Z');
    expect(pruned).toEqual({ deletedStates: 1, deletedSessions: 1 });
    expect(await getOAuthSession(db, 'fresh-sess', '2026-12-26T12:00:00Z')).not.toBeNull();
    expect(await consumeOAuthState(db, 'fresh-state', '2026-12-26T12:00:00Z')).not.toBeNull();
  });
});
