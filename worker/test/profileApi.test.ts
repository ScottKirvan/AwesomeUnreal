import { rmSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestHarness, type TestHarness } from 'wrangler';
import {
  decodeJwtPayload,
  generateDpopKeyPair,
} from '../src/auth/atprotoOAuth.js';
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

const encoder = new TextEncoder();
const SESSION_SECRET = 'test-session-secret-for-profile-api';
const ORIGIN = 'https://awesomeunreal.scottkirvan.com';
const TEST_DID = 'did:plc:profileuser1';
const TEST_PDS = 'https://pds.example.com';
const TEST_ISSUER = 'https://auth.example.com';

async function generateTestClientJwkJson(kid = 'profile-test-key'): Promise<string> {
  const pair = (await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey('jwk', pair.privateKey)) as JsonWebKey & { kid?: string };
  jwk.kid = kid;
  return JSON.stringify(jwk);
}

async function sha256Base64Url(value: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
  let binary = '';
  for (const byte of digest) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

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

describe('Profile API (/api/profile) with PDS write-through and D1 upsert', () => {
  let root: string;
  let workerRoot: string;
  let server: TestHarness;
  let baseEnv: AuthEnv;
  let clientJwkJson: string;

  beforeAll(async () => {
    ({ root, workerRoot } = copyWorkerProject('worker-profile-api-'));
    server = createTestHarness({ root: workerRoot, workers: [{ configPath: './wrangler.jsonc' }] });
    await server.listen();
    clientJwkJson = await generateTestClientJwkJson();
  });

  beforeEach(async () => {
    const worker = server.getWorker<Env>();
    await worker.applyD1Migrations('DB');
    const env = await worker.getEnv();
    baseEnv = {
      ...env,
      SESSION_SECRET,
      ATPROTO_OAUTH_JWK: clientJwkJson,
    };
  });

  afterEach(async () => {
    await server.reset();
  });

  afterAll(async () => {
    await server?.close();
    rmSync(root, { recursive: true, force: true });
  });

  async function seedAuthenticatedSession(options: {
    did?: string;
    suspended?: boolean;
    accessToken?: string;
    refreshToken?: string | null;
  } = {}): Promise<{ cookieHeader: string; sessionId: string; did: string }> {
    const did = options.did ?? TEST_DID;
    await upsertAccount(baseEnv.DB, did);
    if (options.suspended) {
      await baseEnv.DB.prepare(`UPDATE accounts SET status = 'suspended' WHERE did = ?`).bind(did).run();
    }
    const dpop = await generateDpopKeyPair();
    const sessionId = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + 3_600_000).toISOString();
    await createOAuthSession(baseEnv.DB, {
      sessionId,
      did,
      handle: 'alice.bsky.social',
      pdsUrl: TEST_PDS,
      issuer: TEST_ISSUER,
      accessToken: options.accessToken ?? 'access-token-initial',
      refreshToken: options.refreshToken === undefined ? 'refresh-token-initial' : options.refreshToken,
      dpopJwkJson: dpop.privateJwkJson,
      expiresAt,
    });
    const token = await signSessionToken(sessionId, SESSION_SECRET);
    const cookie = buildSessionCookie(token, ORIGIN).split(';')[0];
    return { cookieHeader: cookie, sessionId, did };
  }

  describe('given an unauthenticated caller', () => {
    it('when GET /api/profile is called without ?did=, then it returns 401 unauthenticated', async () => {
      const res = await handle(
        new Request(`${ORIGIN}/api/profile`),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(res.status).toBe(401);
      expect(await res.json()).toMatchObject({ error: 'unauthenticated' });
    });

    it('when GET /api/profile?did= is called for a user with no profile, then it returns 200 with profile: null', async () => {
      const res = await handle(
        new Request(`${ORIGIN}/api/profile?did=${encodeURIComponent(TEST_DID)}`),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        did: TEST_DID,
        profile: null,
        updatedAt: null,
      });
    });

    it('when PUT /api/profile is called, then it returns 401 unauthenticated', async () => {
      const res = await handle(
        new Request(`${ORIGIN}/api/profile`, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ueVersion: '5.7' }),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(res.status).toBe(401);
      expect(await res.json()).toMatchObject({ error: 'unauthenticated' });
    });
  });

  describe('given a suspended account with a valid session', () => {
    it('when PUT /api/profile is called, then it returns 403 account_suspended without calling PDS', async () => {
      const { cookieHeader } = await seedAuthenticatedSession({ suspended: true });
      let pdsCalled = false;
      const outbound: Outbound = async () => {
        pdsCalled = true;
        return new Response('{}', { status: 500 });
      };

      const res = await handle(
        new Request(`${ORIGIN}/api/profile`, {
          method: 'PUT',
          headers: { origin: ORIGIN,
            cookie: cookieHeader,
            'content-type': 'application/json', },
          body: JSON.stringify({ ueVersion: '5.7' }),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
        outbound,
      );

      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ error: 'account_suspended' });
      expect(pdsCalled).toBe(false);
    });
  });

  describe('given an active authenticated user sending invalid payloads', () => {
    it('when PUT /api/profile receives invalid JSON or Lexicon-invalid fields, then it returns 400 without calling PDS', async () => {
      const { cookieHeader } = await seedAuthenticatedSession();
      let pdsCalled = false;
      const outbound: Outbound = async () => {
        pdsCalled = true;
        return new Response('{}', { status: 500 });
      };

      const badJsonRes = await handle(
        new Request(`${ORIGIN}/api/profile`, {
          method: 'PUT',
          headers: { origin: ORIGIN, cookie: cookieHeader, 'content-type': 'application/json' },
          body: '{not-json',
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
        outbound,
      );
      expect(badJsonRes.status).toBe(400);
      expect(await badJsonRes.json()).toMatchObject({ error: 'invalid_json' });

      const badSchemaRes = await handle(
        new Request(`${ORIGIN}/api/profile`, {
          method: 'PUT',
          headers: { origin: ORIGIN, cookie: cookieHeader, 'content-type': 'application/json' },
          body: JSON.stringify({
            ueVersion: '5.7',
            websiteUrl: 'not-a-valid-uri',
          }),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
        outbound,
      );
      expect(badSchemaRes.status).toBe(400);
      const schemaBody = (await badSchemaRes.json()) as { error: string; issues: Array<{ path: string }> };
      expect(schemaBody.error).toBe('validation_error');
      expect(schemaBody.issues.some((issue) => issue.path === 'websiteUrl')).toBe(true);
      expect(pdsCalled).toBe(false);
    });

    it('when PUT /api/profile exceeds 16 KB, then it returns 413 too_large', async () => {
      const { cookieHeader } = await seedAuthenticatedSession();
      const oversized = JSON.stringify({ bio: 'a'.repeat(17 * 1024) });
      const res = await handle(
        new Request(`${ORIGIN}/api/profile`, {
          method: 'PUT',
          headers: { origin: ORIGIN, cookie: cookieHeader, 'content-type': 'application/json' },
          body: oversized,
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(res.status).toBe(413);
      expect(await res.json()).toMatchObject({ error: 'too_large' });
    });
  });

  describe('given an active authenticated user saving a valid profile', () => {
    it('when PDS requires a DPoP-Nonce retry, then PUT /api/profile retries with DPoP ath + nonce, upserts D1, and GET /api/profile returns it', async () => {
      const { cookieHeader } = await seedAuthenticatedSession({ accessToken: 'tok-valid-1' });
      const expectedAth = await sha256Base64Url('tok-valid-1');
      const pdsRequests: Array<{ auth: string | null; dpopPayload: Record<string, unknown> | null; body: Record<string, unknown> }> = [];
      let pdsAttempt = 0;

      const outbound: Outbound = async (url, init) => {
        expect(url).toBe(`${TEST_PDS}/xrpc/com.atproto.repo.putRecord`);
        const headers = new Headers(init?.headers);
        const dpopHeader = headers.get('dpop') ?? '';
        const dpopPayload = decodeJwtPayload(dpopHeader);
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        pdsRequests.push({ auth: headers.get('authorization'), dpopPayload, body });

        pdsAttempt += 1;
        if (pdsAttempt === 1) {
          return new Response(JSON.stringify({ error: 'use_dpop_nonce' }), {
            status: 401,
            headers: {
              'content-type': 'application/json',
              'dpop-nonce': 'pds-nonce-1',
            },
          });
        }

        return new Response(
          JSON.stringify({
            uri: `at://${TEST_DID}/org.awesomeunreal.profile/self`,
            cid: 'bafyreiprofilecid1',
          }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          },
        );
      };

      const putRes = await handle(
        new Request(`${ORIGIN}/api/profile`, {
          method: 'PUT',
          headers: { origin: ORIGIN, cookie: cookieHeader, 'content-type': 'application/json' },
          body: JSON.stringify({
            displayName: 'Alice Unreal',
            ueVersion: '5.7',
            platforms: ['Win64', 'Linux'],
            allowedLicenses: ['MIT', 'Apache-2.0'],
            websiteUrl: 'https://alice.example.dev',
          }),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
        outbound,
      );

      expect(putRes.status).toBe(200);
      const putBody = (await putRes.json()) as {
        ok: boolean;
        did: string;
        atUri: string;
        profile: Record<string, unknown>;
      };
      expect(putBody.ok).toBe(true);
      expect(putBody.did).toBe(TEST_DID);
      expect(putBody.atUri).toBe(`at://${TEST_DID}/org.awesomeunreal.profile/self`);
      expect(putBody.profile).toMatchObject({
        $type: 'org.awesomeunreal.profile',
        displayName: 'Alice Unreal',
        ueVersion: '5.7',
        platforms: ['Win64', 'Linux'],
        allowedLicenses: ['MIT', 'Apache-2.0'],
        websiteUrl: 'https://alice.example.dev',
      });
      expect(typeof putBody.profile.updatedAt).toBe('string');

      // Verify DPoP proof & nonce retry
      expect(pdsRequests).toHaveLength(2);
      expect(pdsRequests[0].auth).toBe('DPoP tok-valid-1');
      expect(pdsRequests[0].dpopPayload).toMatchObject({
        htm: 'POST',
        htu: `${TEST_PDS}/xrpc/com.atproto.repo.putRecord`,
        ath: expectedAth,
      });
      expect(pdsRequests[0].dpopPayload?.nonce).toBeUndefined();

      expect(pdsRequests[1].auth).toBe('DPoP tok-valid-1');
      expect(pdsRequests[1].dpopPayload).toMatchObject({
        htm: 'POST',
        htu: `${TEST_PDS}/xrpc/com.atproto.repo.putRecord`,
        ath: expectedAth,
        nonce: 'pds-nonce-1',
      });
      expect(pdsRequests[1].body).toMatchObject({
        repo: TEST_DID,
        collection: 'org.awesomeunreal.profile',
        rkey: 'self',
      });

      // Verify D1 row columns
      const d1Row = await baseEnv.DB.prepare(
        `SELECT author_did, ue_version, platforms_json, allowed_licenses_json, profile_json, updated_at
         FROM profiles WHERE author_did = ?`,
      )
        .bind(TEST_DID)
        .first<Record<string, unknown>>();
      expect(d1Row).toMatchObject({
        author_did: TEST_DID,
        ue_version: '5.7',
        platforms_json: '["Win64","Linux"]',
        allowed_licenses_json: '["MIT","Apache-2.0"]',
      });
      expect(JSON.parse(String(d1Row?.profile_json))).toEqual(putBody.profile);

      // Verify GET /api/profile (authenticated) and GET /api/profile?did=... (public)
      const meGetRes = await handle(
        new Request(`${ORIGIN}/api/profile`, { headers: { origin: ORIGIN, cookie: cookieHeader } }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(meGetRes.status).toBe(200);
      expect(await meGetRes.json()).toEqual({
        did: TEST_DID,
        profile: putBody.profile,
        updatedAt: putBody.profile.updatedAt,
      });

      const publicGetRes = await handle(
        new Request(`${ORIGIN}/api/profile?did=${encodeURIComponent(TEST_DID)}`),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(publicGetRes.status).toBe(200);
      expect(await publicGetRes.json()).toEqual({
        did: TEST_DID,
        profile: putBody.profile,
        updatedAt: putBody.profile.updatedAt,
      });
    });

    it('when PDS returns 401 expired token, then PUT /api/profile refreshes tokens via private_key_jwt + DPoP, updates oauth_sessions, and succeeds', async () => {
      const { cookieHeader, sessionId } = await seedAuthenticatedSession({
        accessToken: 'expired-access-tok',
        refreshToken: 'refresh-tok-1',
      });
      const expectedNewAth = await sha256Base64Url('fresh-access-tok');
      let tokenBodyParams: URLSearchParams | null = null;
      let pdsCalls = 0;
      let lastPdsDpopPayload: Record<string, unknown> | null = null;

      const outbound: Outbound = async (url, init) => {
        if (url === `${TEST_ISSUER}/.well-known/oauth-authorization-server`) {
          return new Response(
            JSON.stringify({
              issuer: TEST_ISSUER,
              authorization_endpoint: `${TEST_ISSUER}/oauth/authorize`,
              token_endpoint: `${TEST_ISSUER}/oauth/token`,
              pushed_authorization_request_endpoint: `${TEST_ISSUER}/oauth/par`,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }

        if (url === `${TEST_ISSUER}/oauth/token`) {
          tokenBodyParams = new URLSearchParams(String(init?.body));
          return new Response(
            JSON.stringify({
              access_token: 'fresh-access-tok',
              refresh_token: 'refresh-tok-2',
              expires_in: 1800,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }

        if (url === `${TEST_PDS}/xrpc/com.atproto.repo.putRecord`) {
          pdsCalls += 1;
          const headers = new Headers(init?.headers);
          const auth = headers.get('authorization');
          lastPdsDpopPayload = decodeJwtPayload(headers.get('dpop') ?? '');

          if (auth === 'DPoP expired-access-tok') {
            return new Response(JSON.stringify({ error: 'ExpiredToken' }), {
              status: 401,
              headers: { 'content-type': 'application/json' },
            });
          }

          if (auth === 'DPoP fresh-access-tok') {
            return new Response(
              JSON.stringify({
                uri: `at://${TEST_DID}/org.awesomeunreal.profile/self`,
                cid: 'bafyreirefreshedcid',
              }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            );
          }
        }

        return new Response('Not Found', { status: 404 });
      };

      const res = await handle(
        new Request(`${ORIGIN}/api/profile`, {
          method: 'PUT',
          headers: { origin: ORIGIN, cookie: cookieHeader, 'content-type': 'application/json' },
          body: JSON.stringify({ ueVersion: '5.8', platforms: ['Win64'] }),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
        outbound,
      );

      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        ok: true,
        did: TEST_DID,
        atUri: `at://${TEST_DID}/org.awesomeunreal.profile/self`,
      });

      expect(pdsCalls).toBe(2);
      expect(lastPdsDpopPayload).toMatchObject({ ath: expectedNewAth });

      expect(tokenBodyParams).not.toBeNull();
      expect(tokenBodyParams!.get('grant_type')).toBe('refresh_token');
      expect(tokenBodyParams!.get('refresh_token')).toBe('refresh-tok-1');
      expect(tokenBodyParams!.get('client_assertion_type')).toBe(
        'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
      );
      expect(tokenBodyParams!.get('client_assertion')).toBeTruthy();

      const sessionRow = await baseEnv.DB.prepare(
        `SELECT access_token, refresh_token FROM oauth_sessions WHERE session_id = ?`,
      )
        .bind(sessionId)
        .first<{ access_token: string; refresh_token: string }>();
      expect(sessionRow).toEqual({
        access_token: 'fresh-access-tok',
        refresh_token: 'refresh-tok-2',
      });
    });

    it('persists normalized techStack tags in PUT /api/profile and rejects > 20 tags', async () => {
      const { cookieHeader } = await seedAuthenticatedSession();
      const outbound: Outbound = async (url) => {
        if (url === `${TEST_PDS}/xrpc/com.atproto.repo.putRecord`) {
          return new Response(
            JSON.stringify({
              uri: `at://${TEST_DID}/org.awesomeunreal.profile/self`,
              cid: 'bafyreitechstackcid',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response('Not Found', { status: 404 });
      };

      const tooManyRes = await handle(
        new Request(`${ORIGIN}/api/profile`, {
          method: 'PUT',
          headers: { origin: ORIGIN, cookie: cookieHeader, 'content-type': 'application/json' },
          body: JSON.stringify({
            techStack: Array.from({ length: 21 }, (_, i) => `Tag-${i}`),
          }),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
        outbound,
      );
      expect(tooManyRes.status).toBe(400);
      expect(await tooManyRes.json()).toMatchObject({ error: 'validation_error' });

      const putRes = await handle(
        new Request(`${ORIGIN}/api/profile`, {
          method: 'PUT',
          headers: { origin: ORIGIN, cookie: cookieHeader, 'content-type': 'application/json' },
          body: JSON.stringify({
            displayName: 'Tech Dev',
            techStack: [' C++ ', 'GAS', 'C++', '', 'Replication'],
          }),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
        outbound,
      );
      expect(putRes.status).toBe(200);
      const putBody = (await putRes.json()) as {
        ok: boolean;
        profile: { techStack?: string[] };
      };
      expect(putBody.profile.techStack).toEqual(['C++', 'GAS', 'Replication']);

      const getRes = await handle(
        new Request(`${ORIGIN}/api/profile?did=${encodeURIComponent(TEST_DID)}`),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(getRes.status).toBe(200);
      const getBody = (await getRes.json()) as { profile: { techStack?: string[] } | null };
      expect(getBody.profile?.techStack).toEqual(['C++', 'GAS', 'Replication']);
    });
  });
});
