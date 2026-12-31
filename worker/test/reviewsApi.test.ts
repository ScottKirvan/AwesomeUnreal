import { rmSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestHarness, type TestHarness } from 'wrangler';
import { decodeJwtPayload, generateDpopKeyPair } from '../src/auth/atprotoOAuth.js';
import type { AuthEnv } from '../src/auth/routes.js';
import {
  buildSessionCookie,
  createOAuthSession,
  signSessionToken,
  upsertAccount,
} from '../src/auth/session.js';
import { handle } from '../src/index.js';
import { LEXICON_NSIDS } from '../src/lexicons/namespace.js';
import type { Outbound } from '../src/submissions.js';
import { copyWorkerProject } from './workerProject.js';

const encoder = new TextEncoder();
const SESSION_SECRET = 'test-session-secret-for-reviews-api';
const ORIGIN = 'https://awesomeunreal.scottkirvan.com';
const TEST_PDS = 'https://pds.example.com';
const TEST_ISSUER = 'https://auth.example.com';

async function generateTestClientJwkJson(kid = 'reviews-test-key'): Promise<string> {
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

describe('Reviews & Ratings API (/api/reviews, /api/ratings-summary)', () => {
  let root: string;
  let workerRoot: string;
  let server: TestHarness;
  let baseEnv: AuthEnv;
  let clientJwkJson: string;

  beforeAll(async () => {
    ({ root, workerRoot } = copyWorkerProject('worker-reviews-api-'));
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

  async function seedUser(options: {
    did: string;
    handle?: string;
    suspended?: boolean;
    role?: 'mod' | 'admin';
    displayName?: string;
    avatarUrl?: string;
    githubLogin?: string;
    accessToken?: string;
  }): Promise<{ cookieHeader: string; sessionId: string; did: string }> {
    const handle = options.handle ?? 'alice.bsky.social';
    await upsertAccount(baseEnv.DB, options.did, handle);
    if (options.suspended) {
      await baseEnv.DB.prepare(`UPDATE accounts SET status = 'suspended' WHERE did = ?`)
        .bind(options.did)
        .run();
    }
    if (options.role) {
      await baseEnv.DB.prepare(
        `INSERT INTO role_grants (did, role, granted_by_did, granted_at) VALUES (?, ?, ?, ?)`,
      )
        .bind(options.did, options.role, 'did:plc:admin', new Date().toISOString())
        .run();
    }
    if (options.displayName || options.avatarUrl) {
      await baseEnv.DB.prepare(
        `INSERT INTO profiles (author_did, profile_json, updated_at) VALUES (?, ?, ?)`,
      )
        .bind(
          options.did,
          JSON.stringify({
            displayName: options.displayName,
            avatarUrl: options.avatarUrl,
          }),
          new Date().toISOString(),
        )
        .run();
    }
    if (options.githubLogin) {
      await baseEnv.DB.prepare(
        `INSERT INTO github_links (author_did, github_user_id, github_login, verified_at) VALUES (?, ?, ?, ?)`,
      )
        .bind(options.did, `gh-${options.did}`, options.githubLogin, new Date().toISOString())
        .run();
    }

    const dpop = await generateDpopKeyPair();
    const sessionId = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + 3_600_000).toISOString();
    await createOAuthSession(baseEnv.DB, {
      sessionId,
      did: options.did,
      handle,
      pdsUrl: TEST_PDS,
      issuer: TEST_ISSUER,
      accessToken: options.accessToken ?? 'access-token-initial',
      refreshToken: 'refresh-token-initial',
      dpopJwkJson: dpop.privateJwkJson,
      expiresAt,
    });
    const token = await signSessionToken(sessionId, SESSION_SECRET);
    const cookie = buildSessionCookie(token, ORIGIN).split(';')[0];
    return { cookieHeader: cookie, sessionId, did: options.did };
  }

  describe('POST /api/reviews', () => {
    it('returns 401 when unauthenticated', async () => {
      const res = await handle(
        new Request(`${ORIGIN}/api/reviews`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            subjectUrl: 'https://github.com/EpicGames/UnrealEngine',
            rating: 5,
          }),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(res.status).toBe(401);
      expect(await res.json()).toMatchObject({ error: 'unauthenticated' });
    });

    it('returns 403 account_suspended for suspended accounts without calling PDS', async () => {
      const { cookieHeader } = await seedUser({ did: 'did:plc:suspended1', suspended: true });
      let pdsCalled = false;
      const outbound: Outbound = async () => {
        pdsCalled = true;
        return new Response('{}', { status: 500 });
      };

      const res = await handle(
        new Request(`${ORIGIN}/api/reviews`, {
          method: 'POST',
          headers: { origin: ORIGIN, cookie: cookieHeader, 'content-type': 'application/json' },
          body: JSON.stringify({
            subjectUrl: 'https://github.com/EpicGames/UnrealEngine',
            rating: 5,
          }),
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

    it('returns 400 validation_error for invalid Lexicon fields without calling PDS', async () => {
      const { cookieHeader } = await seedUser({ did: 'did:plc:alice1' });
      let pdsCalled = false;
      const outbound: Outbound = async () => {
        pdsCalled = true;
        return new Response('{}', { status: 500 });
      };

      const badRes = await handle(
        new Request(`${ORIGIN}/api/reviews`, {
          method: 'POST',
          headers: { origin: ORIGIN, cookie: cookieHeader, 'content-type': 'application/json' },
          body: JSON.stringify({
            subjectUrl: 'not-a-uri',
            rating: 6,
          }),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
        outbound,
      );
      expect(badRes.status).toBe(400);
      const body = (await badRes.json()) as { error: string; issues: Array<{ path: string }> };
      expect(body.error).toBe('validation_error');
      expect(body.issues.some((i) => i.path === 'subjectUrl')).toBe(true);
      expect(body.issues.some((i) => i.path === 'rating')).toBe(true);
      expect(pdsCalled).toBe(false);
    });

    it('returns 413 too_large when payload exceeds 32 KB', async () => {
      const { cookieHeader } = await seedUser({ did: 'did:plc:alice1' });
      const oversized = JSON.stringify({
        subjectUrl: 'https://github.com/EpicGames/UnrealEngine',
        body: 'x'.repeat(33 * 1024),
      });
      const res = await handle(
        new Request(`${ORIGIN}/api/reviews`, {
          method: 'POST',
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

    it('creates record on PDS with DPoP-Nonce retry, inserts into D1, and GET /api/reviews returns enriched review excluding suspended accounts', async () => {
      const alice = await seedUser({
        did: 'did:plc:alice1',
        handle: 'alice.bsky.social',
        displayName: 'Alice Unreal',
        avatarUrl: 'https://cdn.example.com/alice.png',
        githubLogin: 'alice-ue',
        accessToken: 'tok-alice-1',
      });
      const bobSuspended = await seedUser({
        did: 'did:plc:bob-suspended',
        handle: 'bob.bsky.social',
        suspended: true,
      });
      // Seed a review from the suspended account directly in D1 to verify GET excludes it
      await baseEnv.DB.prepare(
        `INSERT INTO reviews (at_uri, author_did, subject_url, rating, title, body, ue_version, compat_status, platform, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          `at://${bobSuspended.did}/${LEXICON_NSIDS.review}/3k111111111`,
          bobSuspended.did,
          'https://github.com/EpicGames/UnrealEngine',
          1,
          'Spam',
          'Hidden',
          null,
          'broken',
          null,
          '2026-01-01T00:00:00.000Z',
        )
        .run();

      const expectedAth = await sha256Base64Url('tok-alice-1');
      let pdsAttempt = 0;
      const pdsRequests: Array<{ dpopPayload: Record<string, unknown> | null; body: Record<string, unknown> }> = [];

      const outbound: Outbound = async (url, init) => {
        expect(url).toBe(`${TEST_PDS}/xrpc/com.atproto.repo.createRecord`);
        const headers = new Headers(init?.headers);
        const dpopPayload = decodeJwtPayload(headers.get('dpop') ?? '');
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        pdsRequests.push({ dpopPayload, body });

        pdsAttempt += 1;
        if (pdsAttempt === 1) {
          return new Response(JSON.stringify({ error: 'use_dpop_nonce' }), {
            status: 401,
            headers: { 'content-type': 'application/json', 'dpop-nonce': 'pds-nonce-1' },
          });
        }
        return new Response(
          JSON.stringify({
            uri: `at://${alice.did}/${LEXICON_NSIDS.review}/3k222222222`,
            cid: 'bafyreireviewcid1',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      };

      const postRes = await handle(
        new Request(`${ORIGIN}/api/reviews`, {
          method: 'POST',
          headers: { origin: ORIGIN, cookie: alice.cookieHeader, 'content-type': 'application/json' },
          body: JSON.stringify({
            subjectUrl: 'https://www.github.com/EpicGames/UnrealEngine.git/',
            rating: 5,
            title: 'Rock solid on 5.7',
            body: 'Compiled cleanly on Win64.',
            compatibility: {
              ueVersion: '5.7',
              status: 'works',
              platform: 'Win64',
            },
          }),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
        outbound,
      );

      expect(postRes.status).toBe(201);
      const postBody = (await postRes.json()) as {
        ok: boolean;
        atUri: string;
        review: { subjectUrl: string; rating: number; compatStatus: string };
      };
      expect(postBody.ok).toBe(true);
      expect(postBody.atUri).toBe(`at://${alice.did}/${LEXICON_NSIDS.review}/3k222222222`);
      expect(postBody.review.subjectUrl).toBe('https://github.com/EpicGames/UnrealEngine');
      expect(postBody.review.rating).toBe(5);
      expect(postBody.review.compatStatus).toBe('works');

      expect(pdsRequests).toHaveLength(2);
      expect(pdsRequests[1].dpopPayload?.ath).toBe(expectedAth);
      expect(pdsRequests[1].dpopPayload?.nonce).toBe('pds-nonce-1');
      expect(pdsRequests[1].body.collection).toBe(LEXICON_NSIDS.review);
      expect(pdsRequests[1].body.repo).toBe(alice.did);

      const getRes = await handle(
        new Request(
          `${ORIGIN}/api/reviews?subjectUrl=${encodeURIComponent('https://github.com/EpicGames/UnrealEngine/')}`,
        ),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(getRes.status).toBe(200);
      expect(getRes.headers.get('cache-control')).toBe('no-store');
      const getBody = (await getRes.json()) as {
        ok: boolean;
        reviews: Array<{
          atUri: string;
          authorDid: string;
          authorHandle: string;
          authorDisplayName: string;
          authorAvatarUrl: string;
          authorGithubLogin: string;
          subjectUrl: string;
          rating: number;
          title: string;
          body: string;
          ueVersion: string;
          compatStatus: string;
          platform: string;
        }>;
      };
      expect(getBody.ok).toBe(true);
      expect(getBody.reviews).toHaveLength(1);
      expect(getBody.reviews[0]).toMatchObject({
        atUri: `at://${alice.did}/${LEXICON_NSIDS.review}/3k222222222`,
        authorDid: alice.did,
        authorHandle: 'alice.bsky.social',
        authorDisplayName: 'Alice Unreal',
        authorAvatarUrl: 'https://cdn.example.com/alice.png',
        authorGithubLogin: 'alice-ue',
        subjectUrl: 'https://github.com/EpicGames/UnrealEngine',
        rating: 5,
        title: 'Rock solid on 5.7',
        body: 'Compiled cleanly on Win64.',
        ueVersion: '5.7',
        compatStatus: 'works',
        platform: 'Win64',
      });
    });

    it('returns 400 when GET /api/reviews has neither subjectUrl nor authorDid', async () => {
      const res = await handle(
        new Request(`${ORIGIN}/api/reviews`),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: 'invalid_parameter' });
    });
  });

  describe('GET /api/reviews?recent=', () => {
    const listedUrl = 'https://github.com/Voxel/VoxelPlugin';
    const unlistedUrl = 'https://github.com/Someone/NotListed';

    async function seedRecentReviews() {
      await seedUser({ did: 'did:plc:r1', handle: 'r1.bsky.social' });
      await seedUser({ did: 'did:plc:r2', handle: 'r2.bsky.social' });
      await seedUser({ did: 'did:plc:r3', handle: 'r3.bsky.social', suspended: true });
      const record = {
        id: 'voxel-1',
        name: 'Voxel Plugin',
        subjectUrl: listedUrl,
        category: 'Procedural',
        categorySlug: 'procedural',
        categoryGroupSlug: 'plugins',
        sourceType: 'github',
        ueVersions: ['5.6'],
        moduleType: 'runtime',
        isArchived: false,
        githubStars: 10,
        imageUrl: 'https://cdn.example.com/voxel.png',
        updatedAt: '2026-12-01T00:00:00Z',
      };
      const insertReview = baseEnv.DB.prepare(
        `INSERT INTO reviews (at_uri, author_did, subject_url, rating, title, body, compat_status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      await baseEnv.DB.batch([
        baseEnv.DB.prepare('INSERT INTO resources (id, record_json) VALUES (?, ?)').bind(
          record.id,
          JSON.stringify(record),
        ),
        insertReview.bind('at://did:plc:r1/org.awesomeunreal.review/1', 'did:plc:r1', listedUrl, 5, 'Oldest', 'b', 'works', '2026-12-01T00:00:00Z'),
        insertReview.bind('at://did:plc:r2/org.awesomeunreal.review/2', 'did:plc:r2', unlistedUrl, 3, 'Middle', 'b', 'works', '2026-12-02T00:00:00Z'),
        insertReview.bind('at://did:plc:r1/org.awesomeunreal.review/3', 'did:plc:r1', listedUrl, 4, 'Newest', 'b', 'needs-patch', '2026-12-03T00:00:00Z'),
        insertReview.bind('at://did:plc:r3/org.awesomeunreal.review/4', 'did:plc:r3', listedUrl, 1, 'Suspended', 'b', 'broken', '2026-12-04T00:00:00Z'),
      ]);
    }

    async function getRecent(query: string) {
      const res = await handle(new Request(`${ORIGIN}/api/reviews?${query}`), baseEnv, makeCtx(), dummyCache);
      return { res, body: (await res.json()) as { reviews?: Array<Record<string, unknown>>; error?: string } };
    }

    it('given reviews across plugins, then it returns the newest from active accounts, newest first, up to the limit', async () => {
      await seedRecentReviews();
      const { res, body } = await getRecent('recent=2');
      expect(res.status).toBe(200);
      expect(body.reviews?.map((r) => r.title)).toEqual(['Newest', 'Middle']);
    });

    it('given a review of a listed plugin, then it carries that plugin, and an unlisted subject carries none', async () => {
      await seedRecentReviews();
      const { body } = await getRecent('recent=5');
      const byTitle = new Map(body.reviews?.map((r) => [r.title, r]));
      expect(byTitle.get('Newest')?.resource).toEqual({
        id: 'voxel-1',
        name: 'Voxel Plugin',
        category: 'Procedural',
        categoryGroupSlug: 'plugins',
        imageUrl: 'https://cdn.example.com/voxel.png',
      });
      expect(byTitle.get('Middle')?.resource).toBeNull();
    });

    it.each(['recent=0', 'recent=21', 'recent=abc'])('given %s, then it is refused as an invalid parameter', async (query) => {
      const { res, body } = await getRecent(query);
      expect(res.status).toBe(400);
      expect(body.error).toBe('invalid_parameter');
    });
  });

  describe('GET /api/ratings-summary', () => {
    it('computes accurate averageRating, ratingCount, reviewCount, and compat counts excluding suspended accounts', async () => {
      await seedUser({ did: 'did:plc:u1', handle: 'u1.bsky.social' });
      await seedUser({ did: 'did:plc:u2', handle: 'u2.bsky.social' });
      await seedUser({ did: 'did:plc:u3', handle: 'u3.bsky.social' });
      await seedUser({ did: 'did:plc:u4', handle: 'u4.bsky.social', suspended: true });

      const subject = 'https://github.com/Awesome/Plugin';
      const emptySubject = 'https://github.com/Awesome/Empty';

      await baseEnv.DB.batch([
        baseEnv.DB.prepare(
          `INSERT INTO reviews (at_uri, author_did, subject_url, rating, compat_status, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        ).bind('at://did:plc:u1/org.awesomeunreal.review/1', 'did:plc:u1', subject, 5, 'works', '2026-01-01T00:00:00Z'),
        baseEnv.DB.prepare(
          `INSERT INTO reviews (at_uri, author_did, subject_url, rating, compat_status, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        ).bind('at://did:plc:u2/org.awesomeunreal.review/2', 'did:plc:u2', subject, 4, 'needs-patch', '2026-01-02T00:00:00Z'),
        baseEnv.DB.prepare(
          `INSERT INTO reviews (at_uri, author_did, subject_url, rating, compat_status, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        ).bind('at://did:plc:u3/org.awesomeunreal.review/3', 'did:plc:u3', subject, null, 'broken', '2026-01-03T00:00:00Z'),
        baseEnv.DB.prepare(
          `INSERT INTO reviews (at_uri, author_did, subject_url, rating, compat_status, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        ).bind('at://did:plc:u4/org.awesomeunreal.review/4', 'did:plc:u4', subject, 1, 'broken', '2026-01-04T00:00:00Z'),
      ]);

      const res = await handle(
        new Request(
          `${ORIGIN}/api/ratings-summary?subjectUrls=${encodeURIComponent(`${subject},${emptySubject}`)}`,
        ),
        baseEnv,
        makeCtx(),
        dummyCache,
      );

      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('public, max-age=60');
      const body = (await res.json()) as {
        ok: boolean;
        summaries: Record<
          string,
          {
            ratingCount: number;
            averageRating: number | null;
            reviewCount: number;
            compat: { works: number; 'needs-patch': number; broken: number };
          }
        >;
      };
      expect(body.ok).toBe(true);
      expect(body.summaries[subject]).toEqual({
        ratingCount: 2,
        averageRating: 4.5,
        reviewCount: 3,
        compat: {
          works: 1,
          'needs-patch': 1,
          broken: 1,
        },
      });
      expect(body.summaries[emptySubject]).toEqual({
        ratingCount: 0,
        averageRating: null,
        reviewCount: 0,
        compat: {
          works: 0,
          'needs-patch': 0,
          broken: 0,
        },
      });
    });
  });

  describe('DELETE /api/reviews', () => {
    it('returns 403 for non-owner non-mod, 200 for owner (calling PDS deleteRecord), and 200 for mod (without calling PDS)', async () => {
      const owner = await seedUser({ did: 'did:plc:owner1', handle: 'owner.bsky.social' });
      const other = await seedUser({ did: 'did:plc:other1', handle: 'other.bsky.social' });
      const mod = await seedUser({ did: 'did:plc:mod1', handle: 'mod.bsky.social', role: 'mod' });

      const ownerUri1 = `at://${owner.did}/${LEXICON_NSIDS.review}/rkey1`;
      const ownerUri2 = `at://${owner.did}/${LEXICON_NSIDS.review}/rkey2`;

      await baseEnv.DB.batch([
        baseEnv.DB.prepare(
          `INSERT INTO reviews (at_uri, author_did, subject_url, rating, created_at) VALUES (?, ?, ?, ?, ?)`,
        ).bind(ownerUri1, owner.did, 'https://github.com/Awesome/Plugin', 5, '2026-01-01T00:00:00Z'),
        baseEnv.DB.prepare(
          `INSERT INTO reviews (at_uri, author_did, subject_url, rating, created_at) VALUES (?, ?, ?, ?, ?)`,
        ).bind(ownerUri2, owner.did, 'https://github.com/Awesome/Plugin', 4, '2026-01-02T00:00:00Z'),
      ]);

      // Non-owner non-mod -> 403
      let pdsCalls = 0;
      const outbound: Outbound = async (url, init) => {
        pdsCalls += 1;
        expect(url).toBe(`${TEST_PDS}/xrpc/com.atproto.repo.deleteRecord`);
        const body = JSON.parse(String(init?.body)) as { repo: string; collection: string; rkey: string };
        expect(body).toEqual({
          repo: owner.did,
          collection: LEXICON_NSIDS.review,
          rkey: 'rkey1',
        });
        return new Response(JSON.stringify({}), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      };

      const forbiddenRes = await handle(
        new Request(`${ORIGIN}/api/reviews?atUri=${encodeURIComponent(ownerUri1)}`, {
          method: 'DELETE',
          headers: { origin: ORIGIN, cookie: other.cookieHeader },
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
        outbound,
      );
      expect(forbiddenRes.status).toBe(403);
      expect(await forbiddenRes.json()).toMatchObject({ error: 'forbidden' });
      expect(pdsCalls).toBe(0);

      // Owner -> 200 + calls PDS deleteRecord + deletes D1 row
      const ownerRes = await handle(
        new Request(`${ORIGIN}/api/reviews?atUri=${encodeURIComponent(ownerUri1)}`, {
          method: 'DELETE',
          headers: { origin: ORIGIN, cookie: owner.cookieHeader },
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
        outbound,
      );
      expect(ownerRes.status).toBe(200);
      expect(await ownerRes.json()).toEqual({ ok: true });
      expect(pdsCalls).toBe(1);

      const remainingAfterOwner = await baseEnv.DB.prepare(
        `SELECT at_uri FROM reviews WHERE at_uri = ?`,
      )
        .bind(ownerUri1)
        .first();
      expect(remainingAfterOwner).toBeNull();

      // Mod deleting someone else's review -> 200 + deletes D1 row WITHOUT calling PDS
      const modRes = await handle(
        new Request(`${ORIGIN}/api/reviews?atUri=${encodeURIComponent(ownerUri2)}`, {
          method: 'DELETE',
          headers: { origin: ORIGIN, cookie: mod.cookieHeader },
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
        outbound,
      );
      expect(modRes.status).toBe(200);
      expect(await modRes.json()).toEqual({ ok: true });
      expect(pdsCalls).toBe(1);

      const remainingAfterMod = await baseEnv.DB.prepare(
        `SELECT at_uri FROM reviews WHERE at_uri = ?`,
      )
        .bind(ownerUri2)
        .first();
      expect(remainingAfterMod).toBeNull();
    });
  });
});
