import { rmSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestHarness, type TestHarness } from 'wrangler';
import {
  decodeJwtPayload,
  exchangeAuthorizationCode,
  exportPublicJwks,
  type FetchLike,
  generateDpopKeyPair,
  generatePkcePair,
  resolveIdentity,
  signClientAssertion,
  signDpopProof,
} from '../src/auth/atprotoOAuth.js';
import type { AuthEnv } from '../src/auth/routes.js';
import { handle } from '../src/index.js';
import { copyWorkerProject } from './workerProject.js';

const encoder = new TextEncoder();

async function generateTestClientJwkJson(kid = 'test-key-1'): Promise<string> {
  const pair = (await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey('jwk', pair.privateKey)) as JsonWebKey & { kid?: string };
  jwk.kid = kid;
  return JSON.stringify(jwk);
}

async function verifyEs256Jwt(jwt: string, publicJwk: JsonWebKey): Promise<boolean> {
  const parts = jwt.split('.');
  if (parts.length !== 3) return false;
  const signingInput = encoder.encode(`${parts[0]}.${parts[1]}`);
  const sigB64 = parts[2].replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (parts[2].length % 4)) % 4);
  const sigBytes = Uint8Array.from(atob(sigB64), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey(
    'jwk',
    publicJwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['verify'],
  );
  return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, sigBytes, signingInput);
}

function makeCtx(): ExecutionContext {
  return {
    waitUntil: () => {},
    passThroughOnException: () => {},
    props: {},
  } as unknown as ExecutionContext;
}

function extractCookiePair(setCookie: string | null): string {
  expect(setCookie).toBeTruthy();
  return setCookie!.split(';')[0];
}

describe('ATProto OAuth crypto & discovery helpers', () => {
  it('exportPublicJwks returns empty keys when unset and strips private d when set', async () => {
    expect(exportPublicJwks(undefined)).toEqual({ keys: [] });
    expect(exportPublicJwks('   ')).toEqual({ keys: [] });

    const privateJwkJson = await generateTestClientJwkJson('kid-42');
    const jwks = exportPublicJwks(privateJwkJson);
    expect(jwks.keys).toHaveLength(1);
    expect(jwks.keys[0]).toMatchObject({ kty: 'EC', crv: 'P-256', alg: 'ES256', use: 'sig', kid: 'kid-42' });
    expect('d' in jwks.keys[0]).toBe(false);
    expect(JSON.stringify(jwks)).not.toContain('"d"');
  });

  it('generatePkcePair creates a verifier and matching S256 challenge', async () => {
    const pkce = await generatePkcePair();
    expect(pkce.method).toBe('S256');
    expect(pkce.verifier.length).toBeGreaterThanOrEqual(43);

    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(pkce.verifier)));
    const expected = btoa(String.fromCharCode(...digest)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    expect(pkce.challenge).toBe(expected);
  });

  it('signDpopProof produces a verifiable ES256 dpop+jwt with normalized htu and optional nonce/ath', async () => {
    const dpop = await generateDpopKeyPair();
    const proof = await signDpopProof({
      privateJwk: dpop.privateJwk,
      htm: 'post',
      htu: 'https://auth.example.com/oauth/token?foo=bar#frag',
      nonce: 'server-nonce-1',
      accessToken: 'access-tok-1',
      nowMs: 1_700_000_000_000,
    });

    const [headerB64] = proof.split('.');
    const header = JSON.parse(atob(headerB64.replace(/-/g, '+').replace(/_/g, '/'))) as Record<string, unknown>;
    expect(header.typ).toBe('dpop+jwt');
    expect(header.alg).toBe('ES256');
    expect(header.jwk).toEqual(dpop.publicJwk);
    expect('d' in (header.jwk as Record<string, unknown>)).toBe(false);

    const payload = decodeJwtPayload(proof);
    expect(payload).toMatchObject({
      htm: 'POST',
      htu: 'https://auth.example.com/oauth/token',
      nonce: 'server-nonce-1',
      iat: 1_700_000_000,
    });
    expect(typeof payload?.jti).toBe('string');
    expect(typeof payload?.ath).toBe('string');

    expect(await verifyEs256Jwt(proof, dpop.publicJwk)).toBe(true);
  });

  it('signClientAssertion produces a verifiable ES256 private_key_jwt', async () => {
    const privateJwkJson = await generateTestClientJwkJson('client-kid');
    const publicJwk = exportPublicJwks(privateJwkJson).keys[0];
    const assertion = await signClientAssertion({
      privateJwkJson,
      clientId: 'https://awesomeunreal.scottkirvan.com/oauth/client-metadata.json',
      audience: 'https://bsky.social',
      nowMs: 1_700_000_000_000,
    });

    const payload = decodeJwtPayload(assertion);
    expect(payload).toMatchObject({
      iss: 'https://awesomeunreal.scottkirvan.com/oauth/client-metadata.json',
      sub: 'https://awesomeunreal.scottkirvan.com/oauth/client-metadata.json',
      aud: 'https://bsky.social',
      iat: 1_700_000_000,
      exp: 1_700_000_060,
    });
    expect(await verifyEs256Jwt(assertion, publicJwk)).toBe(true);
  });

  it('resolveIdentity resolves handle via .well-known fallback to XRPC and resolves did:web', async () => {
    const mockFetch: FetchLike = async (input) => {
      const url = input.toString();
      if (url === 'https://alice.example.com/.well-known/atproto-did') {
        return new Response('not found', { status: 404 });
      }
      if (url === 'https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle?handle=alice.example.com') {
        return Response.json({ did: 'did:plc:alice123' });
      }
      if (url === 'https://plc.directory/did%3Aplc%3Aalice123') {
        return Response.json({
          id: 'did:plc:alice123',
          alsoKnownAs: ['at://alice.example.com'],
          service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: 'https://pds.example.com' }],
        });
      }
      if (url === 'https://bob.example.com/.well-known/did.json') {
        return Response.json({
          id: 'did:web:bob.example.com',
          alsoKnownAs: ['at://bob.example.com'],
          service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: 'https://bob-pds.example.com' }],
        });
      }
      return new Response('unexpected', { status: 500 });
    };

    await expect(resolveIdentity('alice.example.com', mockFetch)).resolves.toEqual({
      did: 'did:plc:alice123',
      handle: 'alice.example.com',
      pdsUrl: 'https://pds.example.com',
    });

    await expect(resolveIdentity('did:web:bob.example.com', mockFetch)).resolves.toEqual({
      did: 'did:web:bob.example.com',
      handle: 'bob.example.com',
      pdsUrl: 'https://bob-pds.example.com',
    });
  });

  it('exchangeAuthorizationCode retries once on use_dpop_nonce', async () => {
    const dpop = await generateDpopKeyPair();
    const seenNonces: Array<unknown> = [];

    const mockFetch: FetchLike = async (_input, init) => {
      const headers = new Headers(init?.headers);
      const proof = headers.get('dpop')!;
      const payload = decodeJwtPayload(proof);
      seenNonces.push(payload?.nonce);

      if (seenNonces.length === 1) {
        return Response.json(
          { error: 'use_dpop_nonce' },
          { status: 400, headers: { 'DPoP-Nonce': 'nonce-abc' } },
        );
      }
      return Response.json({
        access_token: 'at-123',
        refresh_token: 'rt-123',
        expires_in: 3600,
        sub: 'did:plc:alice123',
      });
    };

    const result = await exchangeAuthorizationCode({
      tokenEndpoint: 'https://auth.example.com/oauth/token',
      issuer: 'https://auth.example.com',
      clientId: 'https://awesomeunreal.scottkirvan.com/oauth/client-metadata.json',
      redirectUri: 'https://awesomeunreal.scottkirvan.com/oauth/callback',
      code: 'code-1',
      codeVerifier: 'verifier-1',
      dpopPrivateJwk: dpop.privateJwk,
      fetchFn: mockFetch,
    });

    expect(seenNonces).toEqual([undefined, 'nonce-abc']);
    expect(result).toMatchObject({
      accessToken: 'at-123',
      refreshToken: 'rt-123',
      sub: 'did:plc:alice123',
      dpopNonce: 'nonce-abc',
    });
  });
});

describe('ATProto OAuth Worker routes and full login lifecycle', () => {
  let root: string;
  let workerRoot: string;
  let server: TestHarness;
  let db: D1Database;
  let clientJwkJson: string;

  const SESSION_SECRET = 'oauth-test-session-secret-0123456789';
  const ALICE_DID = 'did:plc:alice123';
  const ALICE_HANDLE = 'alice.bsky.social';
  const ALICE_PDS = 'https://pds.alice.example';
  const AUTH_ISSUER = 'https://auth.alice.example';

  beforeAll(async () => {
    ({ root, workerRoot } = copyWorkerProject('worker-oauth-'));
    server = createTestHarness({ root: workerRoot, workers: [{ configPath: './wrangler.jsonc' }] });
    await server.listen();
    clientJwkJson = await generateTestClientJwkJson('prod-key-1');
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

  function makeAuthEnv(overrides: Partial<AuthEnv> = {}): AuthEnv {
    return {
      ASSETS: { fetch: vi.fn(async () => new Response('from assets', { status: 200 })) } as unknown as Fetcher,
      DB: db,
      BUCKET: {} as R2Bucket,
      MCP_RATE_LIMITER: {} as RateLimit,
      SUBMISSION_RATE_LIMITER: {} as RateLimit,
      OAUTH_RATE_LIMITER: { limit: vi.fn(async () => ({ success: true })) } as unknown as RateLimit,
      PREVIEW_RATE_LIMITER: {} as RateLimit,
      SITE_ENV: 'production',
      TURNSTILE_SITE_KEY: '1x00000000000000000000AA' as Env['TURNSTILE_SITE_KEY'],
      ATPROTO_OAUTH_JWK: clientJwkJson,
      SESSION_SECRET,
      ...overrides,
    };
  }

  function createMockAtprotoFetch() {
    let parAttempts = 0;
    let tokenAttempts = 0;
    const seenParNonces: Array<unknown> = [];
    const seenTokenNonces: Array<unknown> = [];

    const fetchFn: FetchLike = async (input, init) => {
      const url = input.toString();
      if (url === `https://${ALICE_HANDLE}/.well-known/atproto-did`) {
        return new Response(ALICE_DID, { status: 200 });
      }
      if (url === `https://plc.directory/${encodeURIComponent(ALICE_DID)}`) {
        return Response.json({
          id: ALICE_DID,
          alsoKnownAs: [`at://${ALICE_HANDLE}`],
          service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: ALICE_PDS }],
        });
      }
      if (url === `${ALICE_PDS}/.well-known/oauth-protected-resource`) {
        return Response.json({ authorization_servers: [AUTH_ISSUER] });
      }
      if (url === `${AUTH_ISSUER}/.well-known/oauth-authorization-server`) {
        return Response.json({
          issuer: AUTH_ISSUER,
          authorization_endpoint: `${AUTH_ISSUER}/oauth/authorize`,
          token_endpoint: `${AUTH_ISSUER}/oauth/token`,
          pushed_authorization_request_endpoint: `${AUTH_ISSUER}/oauth/par`,
        });
      }
      if (url === `${AUTH_ISSUER}/oauth/par`) {
        parAttempts++;
        const dpopHeader = new Headers(init?.headers).get('dpop')!;
        seenParNonces.push(decodeJwtPayload(dpopHeader)?.nonce);
        if (parAttempts === 1) {
          return Response.json(
            { error: 'use_dpop_nonce' },
            { status: 400, headers: { 'DPoP-Nonce': 'par-nonce-1' } },
          );
        }
        return Response.json({ request_uri: 'urn:ietf:params:oauth:request_uri:req-1', expires_in: 60 }, { status: 201 });
      }
      if (url === `${AUTH_ISSUER}/oauth/token`) {
        tokenAttempts++;
        const dpopHeader = new Headers(init?.headers).get('dpop')!;
        seenTokenNonces.push(decodeJwtPayload(dpopHeader)?.nonce);
        if (tokenAttempts === 1) {
          return Response.json(
            { error: 'use_dpop_nonce' },
            { status: 400, headers: { 'DPoP-Nonce': 'tok-nonce-1' } },
          );
        }
        return Response.json({
          access_token: 'at-alice-1',
          refresh_token: 'rt-alice-1',
          expires_in: 3600,
          sub: ALICE_DID,
        });
      }
      return new Response(`Unexpected fetch: ${url}`, { status: 500 });
    };

    return { fetchFn, seenParNonces, seenTokenNonces };
  }

  it('given GET /oauth/jwks.json, then it serves public JWKS without private d and caches for 300s', async () => {
    const response = await handle(
      new Request('https://awesomeunreal.scottkirvan.com/oauth/jwks.json'),
      makeAuthEnv(),
      makeCtx(),
      {} as Cache,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('public, max-age=300');
    const body = (await response.json()) as { keys: Array<Record<string, unknown>> };
    expect(body.keys).toHaveLength(1);
    expect(body.keys[0].kid).toBe('prod-key-1');
    expect('d' in body.keys[0]).toBe(false);
  });

  it('given GET /oauth/login with unsafe returnTo, then it rejects open redirects with 400', async () => {
    const env = makeAuthEnv();
    for (const badTarget of ['https://evil.com/steal', '//evil.com', '/\\evil.com']) {
      const response = await handle(
        new Request(`https://awesomeunreal.scottkirvan.com/oauth/login?handle=${ALICE_HANDLE}&returnTo=${encodeURIComponent(badTarget)}`),
        env,
        makeCtx(),
        {} as Cache,
      );
      expect(response.status, badTarget).toBe(400);
      expect(await response.json()).toMatchObject({ error: 'invalid_parameter', parameter: 'returnTo' });
    }
  });

  it('given /oauth/login -> /oauth/callback -> /api/me -> /oauth/logout -> /api/me, then the full lifecycle succeeds', async () => {
    const env = makeAuthEnv();
    const { fetchFn, seenParNonces, seenTokenNonces } = createMockAtprotoFetch();

    // 1. Unauthenticated /api/me
    const meBefore = await handle(
      new Request('https://awesomeunreal.scottkirvan.com/api/me'),
      env,
      makeCtx(),
      {} as Cache,
    );
    expect(meBefore.status).toBe(200);
    expect(meBefore.headers.get('cache-control')).toBe('no-store');
    expect(await meBefore.json()).toEqual({ authenticated: false, user: null });

    // 2. /oauth/login performs discovery, PAR with DPoP-Nonce retry, saves state, redirects
    const loginRes = await handle(
      new Request(`https://awesomeunreal.scottkirvan.com/oauth/login?handle=${ALICE_HANDLE}&returnTo=%2Fsubmit`),
      env,
      makeCtx(),
      {} as Cache,
      fetchFn,
    );
    expect(loginRes.status).toBe(302);
    expect(seenParNonces).toEqual([undefined, 'par-nonce-1']);
    const authRedirect = new URL(loginRes.headers.get('location')!);
    expect(authRedirect.origin).toBe(AUTH_ISSUER);
    expect(authRedirect.pathname).toBe('/oauth/authorize');
    expect(authRedirect.searchParams.get('request_uri')).toBe('urn:ietf:params:oauth:request_uri:req-1');

    const stateRow = await db.prepare('SELECT state, return_to FROM oauth_state').first<{ state: string; return_to: string }>();
    expect(stateRow?.return_to).toBe('/submit');
    expect(stateRow?.state).toBeTruthy();

    // 3. /oauth/callback exchanges code, creates session, sets signed HTTP-only cookie, redirects
    const callbackUrl = new URL('https://awesomeunreal.scottkirvan.com/oauth/callback');
    callbackUrl.searchParams.set('code', 'auth-code-1');
    callbackUrl.searchParams.set('state', stateRow!.state);
    callbackUrl.searchParams.set('iss', AUTH_ISSUER);

    const callbackRes = await handle(new Request(callbackUrl.toString()), env, makeCtx(), {} as Cache, fetchFn);
    expect(callbackRes.status).toBe(302);
    expect(callbackRes.headers.get('location')).toBe('/submit');
    expect(seenTokenNonces).toEqual([undefined, 'tok-nonce-1']);

    const setCookie = callbackRes.headers.get('set-cookie');
    expect(setCookie).toContain('__Host-au_session=');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('Secure');
    const cookiePair = extractCookiePair(setCookie);

    // State replay is rejected without setting a session cookie
    const replayRes = await handle(new Request(callbackUrl.toString()), env, makeCtx(), {} as Cache, fetchFn);
    expect(replayRes.status).toBe(302);
    expect(replayRes.headers.get('set-cookie')).toBeNull();
    expect(new URL(replayRes.headers.get('location')!, 'https://awesomeunreal.scottkirvan.com').searchParams.get('authError')).toBe('expired');

    // 4. Authenticated /api/me returns user profile
    const meAuthed = await handle(
      new Request('https://awesomeunreal.scottkirvan.com/api/me', { headers: { cookie: cookiePair } }),
      env,
      makeCtx(),
      {} as Cache,
    );
    expect(meAuthed.status).toBe(200);
    expect(meAuthed.headers.get('cache-control')).toBe('no-store');
    expect(await meAuthed.json()).toEqual({
      authenticated: true,
      user: {
        did: ALICE_DID,
        handle: ALICE_HANDLE,
        pdsUrl: ALICE_PDS,
      },
    });

    // 5. POST /oauth/logout deletes D1 session and clears cookie
    const logoutRes = await handle(
      new Request('https://awesomeunreal.scottkirvan.com/oauth/logout', {
        method: 'POST',
        headers: { cookie: cookiePair },
      }),
      env,
      makeCtx(),
      {} as Cache,
    );
    expect(logoutRes.status).toBe(200);
    expect(await logoutRes.json()).toEqual({ ok: true });
    expect(logoutRes.headers.get('set-cookie')).toContain('__Host-au_session=;');
    expect(logoutRes.headers.get('set-cookie')).toContain('Max-Age=0');

    // 6. /api/me with the old cookie is now unauthenticated
    const meAfterLogout = await handle(
      new Request('https://awesomeunreal.scottkirvan.com/api/me', { headers: { cookie: cookiePair } }),
      env,
      makeCtx(),
      {} as Cache,
    );
    expect(meAfterLogout.status).toBe(200);
    expect(await meAfterLogout.json()).toEqual({ authenticated: false, user: null });
  });

  it('given ALLOWED_DIDS is set, then unlisted DIDs are rejected with 403 at callback', async () => {
    const env = makeAuthEnv({ ALLOWED_DIDS: 'did:plc:someoneelse, did:plc:admin' });
    const { fetchFn } = createMockAtprotoFetch();

    const loginRes = await handle(
      new Request(`https://awesomeunreal.scottkirvan.com/oauth/login?handle=${ALICE_HANDLE}`),
      env,
      makeCtx(),
      {} as Cache,
      fetchFn,
    );
    expect(loginRes.status).toBe(302);

    const stateRow = await db.prepare('SELECT state FROM oauth_state').first<{ state: string }>();
    const callbackUrl = new URL('https://awesomeunreal.scottkirvan.com/oauth/callback');
    callbackUrl.searchParams.set('code', 'auth-code-2');
    callbackUrl.searchParams.set('state', stateRow!.state);
    callbackUrl.searchParams.set('iss', AUTH_ISSUER);

    const callbackRes = await handle(new Request(callbackUrl.toString()), env, makeCtx(), {} as Cache, fetchFn);
    expect(callbackRes.status).toBe(403);
    expect(callbackRes.headers.get('set-cookie')).toBeNull();
    expect(await callbackRes.json()).toMatchObject({ error: 'forbidden' });

    const sessionCount = await db.prepare('SELECT COUNT(*) AS n FROM oauth_sessions').first<{ n: number }>();
    expect(sessionCount?.n).toBe(0);
  });

  it('given missing SESSION_SECRET, then /oauth/login and /oauth/callback fail fast with 503 before outbound or D1 writes', async () => {
    const env = makeAuthEnv({ SESSION_SECRET: undefined });
    const outbound = vi.fn(async () => new Response('unexpected', { status: 500 }));

    const loginRes = await handle(
      new Request(`https://awesomeunreal.scottkirvan.com/oauth/login?handle=${ALICE_HANDLE}`),
      env,
      makeCtx(),
      {} as Cache,
      outbound,
    );
    expect(loginRes.status).toBe(503);
    expect(await loginRes.json()).toMatchObject({ error: 'not_configured' });
    expect(outbound).not.toHaveBeenCalled();

    await db
      .prepare(
        `INSERT INTO oauth_state (state, pkce_verifier, did, issuer, dpop_jwk_json, return_to, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind('state-1', 'verifier-1', ALICE_DID, AUTH_ISSUER, '{}', '/', '2099-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')
      .run();

    const callbackRes = await handle(
      new Request(`https://awesomeunreal.scottkirvan.com/oauth/callback?code=c&state=state-1&iss=${encodeURIComponent(AUTH_ISSUER)}`),
      env,
      makeCtx(),
      {} as Cache,
      outbound,
    );
    expect(callbackRes.status).toBe(503);
    expect(await callbackRes.json()).toMatchObject({ error: 'not_configured' });
    expect(outbound).not.toHaveBeenCalled();

    const accountCount = await db.prepare('SELECT COUNT(*) AS n FROM accounts').first<{ n: number }>();
    expect(accountCount?.n).toBe(0);
  });

  it('given OAUTH_RATE_LIMITER denies, then /oauth/login returns 429 with Retry-After: 60 before outbound or D1 writes', async () => {
    const limitMock = vi.fn(async () => ({ success: false }));
    const env = makeAuthEnv({
      OAUTH_RATE_LIMITER: { limit: limitMock } as unknown as RateLimit,
    });
    const outbound = vi.fn(async () => new Response('unexpected', { status: 500 }));

    const loginRes = await handle(
      new Request(`https://awesomeunreal.scottkirvan.com/oauth/login?handle=${ALICE_HANDLE}`, {
        headers: { 'cf-connecting-ip': '203.0.113.42' },
      }),
      env,
      makeCtx(),
      {} as Cache,
      outbound,
    );
    expect(loginRes.status).toBe(429);
    expect(loginRes.headers.get('retry-after')).toBe('60');
    expect(await loginRes.json()).toMatchObject({ error: 'rate_limited' });
    expect(limitMock).toHaveBeenCalledWith({ key: 'oauth:203.0.113.42' });
    expect(outbound).not.toHaveBeenCalled();
  });

  it('given abandoned expired oauth_state rows, then a new /oauth/login prunes them', async () => {
    await db
      .prepare(
        `INSERT INTO oauth_state (state, pkce_verifier, did, issuer, dpop_jwk_json, return_to, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind('expired-state', 'v', ALICE_DID, AUTH_ISSUER, '{}', '/', '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z')
      .run();

    const env = makeAuthEnv();
    const { fetchFn } = createMockAtprotoFetch();
    const loginRes = await handle(
      new Request(`https://awesomeunreal.scottkirvan.com/oauth/login?handle=${ALICE_HANDLE}`),
      env,
      makeCtx(),
      {} as Cache,
      fetchFn,
    );
    expect(loginRes.status).toBe(302);

    const expiredRow = await db.prepare('SELECT state FROM oauth_state WHERE state = ?').bind('expired-state').first();
    expect(expiredRow).toBeNull();
  });

  it('given a user cancels, enters an unknown handle, or receives crafted provider error_description, then redirects use fixed codes only', async () => {
    const env = makeAuthEnv();
    const failingOutbound = vi.fn(async () => new Response('Not Found', { status: 404 }));

    const badHandleRes = await handle(
      new Request('https://awesomeunreal.scottkirvan.com/oauth/login?handle=nobody.invalid&returnTo=%2Fmembers%2F'),
      env,
      makeCtx(),
      {} as Cache,
      failingOutbound,
    );
    expect(badHandleRes.status).toBe(302);
    const badLoc = new URL(badHandleRes.headers.get('location')!, 'https://awesomeunreal.scottkirvan.com');
    expect(badLoc.pathname).toBe('/members/');
    expect(badLoc.searchParams.get('authError')).toBe('lookup_failed');

    await db
      .prepare(
        `INSERT INTO oauth_state (state, pkce_verifier, did, issuer, dpop_jwk_json, return_to, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind('cancel-state', 'v', ALICE_DID, AUTH_ISSUER, '{}', '/news/', '2099-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')
      .run();

    const cancelRes = await handle(
      new Request('https://awesomeunreal.scottkirvan.com/oauth/callback?error=access_denied&state=cancel-state'),
      env,
      makeCtx(),
      {} as Cache,
    );
    expect(cancelRes.status).toBe(302);
    const cancelLoc = new URL(cancelRes.headers.get('location')!, 'https://awesomeunreal.scottkirvan.com');
    expect(cancelLoc.pathname).toBe('/news/');
    expect(cancelLoc.searchParams.get('authError')).toBe('cancelled');
    expect(await db.prepare('SELECT state FROM oauth_state WHERE state = ?').bind('cancel-state').first()).toBeNull();

    const craftedRes = await handle(
      new Request(
        'https://awesomeunreal.scottkirvan.com/oauth/callback?error=server_error&error_description=Email+support%40evil.example+to+unlock',
      ),
      env,
      makeCtx(),
      {} as Cache,
    );
    expect(craftedRes.status).toBe(302);
    const craftedLocation = craftedRes.headers.get('location')!;
    expect(craftedLocation).not.toContain('evil.example');
    expect(new URL(craftedLocation, 'https://awesomeunreal.scottkirvan.com').searchParams.get('authError')).toBe('failed');
  });

  it('given login/logout/stale hint cookie, then au_signed_in=1 is set non-HttpOnly and cleared on logout or stale /api/me', async () => {
    const env = makeAuthEnv();
    const { fetchFn } = createMockAtprotoFetch();

    const loginRes = await handle(
      new Request(`https://awesomeunreal.scottkirvan.com/oauth/login?handle=${ALICE_HANDLE}`),
      env,
      makeCtx(),
      {} as Cache,
      fetchFn,
    );
    expect(loginRes.status).toBe(302);
    const stateRow = await db.prepare('SELECT state FROM oauth_state').first<{ state: string }>();

    const cbRes = await handle(
      new Request(`https://awesomeunreal.scottkirvan.com/oauth/callback?code=c1&state=${stateRow!.state}&iss=${encodeURIComponent(AUTH_ISSUER)}`),
      env,
      makeCtx(),
      {} as Cache,
      fetchFn,
    );
    expect(cbRes.status).toBe(302);
    const setCookies = cbRes.headers.getSetCookie();
    expect(setCookies.some((c) => c.startsWith('__Host-au_session=') && c.includes('HttpOnly'))).toBe(true);
    expect(setCookies.some((c) => c.startsWith('au_signed_in=1;') && !c.includes('HttpOnly'))).toBe(true);

    const logoutRes = await handle(
      new Request('https://awesomeunreal.scottkirvan.com/oauth/logout', { method: 'POST' }),
      env,
      makeCtx(),
      {} as Cache,
    );
    const logoutCookies = logoutRes.headers.getSetCookie();
    expect(logoutCookies.some((c) => c.startsWith('__Host-au_session=;') && c.includes('Max-Age=0'))).toBe(true);
    expect(logoutCookies.some((c) => c.startsWith('au_signed_in=;') && c.includes('Max-Age=0'))).toBe(true);

    const staleMeRes = await handle(
      new Request('https://awesomeunreal.scottkirvan.com/api/me', { headers: { cookie: 'au_signed_in=1' } }),
      env,
      makeCtx(),
      {} as Cache,
    );
    expect(staleMeRes.status).toBe(200);
    expect(staleMeRes.headers.getSetCookie().some((c) => c.startsWith('au_signed_in=;') && c.includes('Max-Age=0'))).toBe(true);
  });
});
