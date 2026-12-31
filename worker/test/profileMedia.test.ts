import { rmSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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
import { copyWorkerProject } from './workerProject.js';

const SESSION_SECRET = 'test-session-secret-for-profile-media';
const ORIGIN = 'https://awesomeunreal.scottkirvan.com';
const TEST_DID = 'did:plc:mediauser1';
const TEST_PDS = 'https://pds.example.com';
const TEST_ISSUER = 'https://auth.example.com';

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

async function sha256Hex(value: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)),
  );
  return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
}

describe('Profile Media API (/api/profile/media and /api/profile-media/:didHash/:kind)', () => {
  let root: string;
  let workerRoot: string;
  let server: TestHarness;
  let baseEnv: AuthEnv;

  beforeAll(async () => {
    ({ root, workerRoot } = copyWorkerProject('worker-profile-media-'));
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
  } = {}): Promise<{ cookieHeader: string; did: string; didHash: string }> {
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
      accessToken: 'access-token-initial',
      refreshToken: 'refresh-token-initial',
      dpopJwkJson: dpop.privateJwkJson,
      expiresAt,
    });
    const token = await signSessionToken(sessionId, SESSION_SECRET);
    const cookie = buildSessionCookie(token, ORIGIN).split(';')[0];
    return { cookieHeader: cookie, did, didHash: await sha256Hex(did) };
  }

  describe('given an unauthenticated or suspended caller', () => {
    it('when POST /api/profile/media is called without a session, then it returns 401 unauthenticated', async () => {
      const res = await handle(
        new Request(`${ORIGIN}/api/profile/media?kind=avatar`, {
          method: 'POST',
          headers: { 'content-type': 'image/webp' },
          body: new Uint8Array([1, 2, 3]),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(res.status).toBe(401);
      expect(await res.json()).toMatchObject({ error: 'unauthenticated' });
    });

    it('when POST /api/profile/media is called by a suspended account, then it returns 403 account_suspended', async () => {
      const { cookieHeader } = await seedAuthenticatedSession({ suspended: true });
      const res = await handle(
        new Request(`${ORIGIN}/api/profile/media?kind=avatar`, {
          method: 'POST',
          headers: { origin: ORIGIN,
            cookie: cookieHeader,
            'content-type': 'image/webp', },
          body: new Uint8Array([1, 2, 3]),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ error: 'account_suspended' });
    });
  });

  describe('given an authenticated caller with invalid inputs', () => {
    it('when kind is missing or invalid, then it returns 400 invalid_parameter', async () => {
      const { cookieHeader } = await seedAuthenticatedSession();
      for (const query of ['', '?kind=icon']) {
        const res = await handle(
          new Request(`${ORIGIN}/api/profile/media${query}`, {
            method: 'POST',
            headers: { origin: ORIGIN,
              cookie: cookieHeader,
              'content-type': 'image/webp', },
            body: new Uint8Array([1, 2, 3]),
          }),
          baseEnv,
          makeCtx(),
          dummyCache,
        );
        expect(res.status).toBe(400);
        expect(await res.json()).toMatchObject({ error: 'invalid_parameter', parameter: 'kind' });
      }
    });

    it('when content-type is not webp/png/jpeg, then it returns 400 invalid_content_type', async () => {
      const { cookieHeader } = await seedAuthenticatedSession();
      const res = await handle(
        new Request(`${ORIGIN}/api/profile/media?kind=avatar`, {
          method: 'POST',
          headers: { origin: ORIGIN,
            cookie: cookieHeader,
            'content-type': 'image/gif', },
          body: new Uint8Array([1, 2, 3]),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: 'invalid_content_type' });
    });

    it('when body is empty, then it returns 400 empty_body', async () => {
      const { cookieHeader } = await seedAuthenticatedSession();
      const res = await handle(
        new Request(`${ORIGIN}/api/profile/media?kind=avatar`, {
          method: 'POST',
          headers: { origin: ORIGIN,
            cookie: cookieHeader,
            'content-type': 'image/png', },
          body: new Uint8Array([]),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: 'empty_body' });
    });

    it('when avatar exceeds 1 MB or banner exceeds 2 MB, then it returns 413 too_large', async () => {
      const { cookieHeader } = await seedAuthenticatedSession();

      const tooBigAvatar = new Uint8Array(1 * 1024 * 1024 + 1);
      const avatarRes = await handle(
        new Request(`${ORIGIN}/api/profile/media?kind=avatar`, {
          method: 'POST',
          headers: { origin: ORIGIN,
            cookie: cookieHeader,
            'content-type': 'image/webp', },
          body: tooBigAvatar,
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(avatarRes.status).toBe(413);
      expect(await avatarRes.json()).toMatchObject({ error: 'too_large' });

      const tooBigBanner = new Uint8Array(2 * 1024 * 1024 + 1);
      const bannerRes = await handle(
        new Request(`${ORIGIN}/api/profile/media?kind=banner`, {
          method: 'POST',
          headers: { origin: ORIGIN,
            cookie: cookieHeader,
            'content-type': 'image/jpeg', },
          body: tooBigBanner,
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(bannerRes.status).toBe(413);
      expect(await bannerRes.json()).toMatchObject({ error: 'too_large' });
    });
  });

  describe('given valid uploads and media serving', () => {
    it('when avatar and banner are uploaded and overwritten, then R2 stores the latest bytes and GET /api/profile-media/:didHash/:kind serves them', async () => {
      const { cookieHeader, didHash } = await seedAuthenticatedSession();

      const firstAvatar = new Uint8Array([10, 20, 30, 40]);
      const upload1 = await handle(
        new Request(`${ORIGIN}/api/profile/media?kind=avatar`, {
          method: 'POST',
          headers: { origin: ORIGIN,
            cookie: cookieHeader,
            'content-type': 'image/png', },
          body: firstAvatar,
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(upload1.status).toBe(200);
      expect(await upload1.json()).toEqual({
        ok: true,
        url: `${ORIGIN}/api/profile-media/${didHash}/avatar`,
      });

      const secondAvatar = new Uint8Array([99, 88, 77]);
      const upload2 = await handle(
        new Request(`${ORIGIN}/api/profile/media?kind=avatar`, {
          method: 'POST',
          headers: { origin: ORIGIN,
            cookie: cookieHeader,
            'content-type': 'image/webp', },
          body: secondAvatar,
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(upload2.status).toBe(200);

      const serveAvatar = await handle(
        new Request(`${ORIGIN}/api/profile-media/${didHash}/avatar`),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(serveAvatar.status).toBe(200);
      expect(serveAvatar.headers.get('content-type')).toBe('image/webp');
      expect(serveAvatar.headers.get('cache-control')).toBe('public, max-age=300');
      expect(new Uint8Array(await serveAvatar.arrayBuffer())).toEqual(secondAvatar);

      const bannerBytes = new Uint8Array(1_500_000);
      bannerBytes[0] = 7;
      bannerBytes[bannerBytes.length - 1] = 42;
      const uploadBanner = await handle(
        new Request(`${ORIGIN}/api/profile/media?kind=banner`, {
          method: 'POST',
          headers: { origin: ORIGIN,
            cookie: cookieHeader,
            'content-type': 'image/jpeg', },
          body: bannerBytes,
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(uploadBanner.status).toBe(200);
      expect(await uploadBanner.json()).toEqual({
        ok: true,
        url: `${ORIGIN}/api/profile-media/${didHash}/banner`,
      });

      const serveBanner = await handle(
        new Request(`${ORIGIN}/api/profile-media/${didHash}/banner`),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(serveBanner.status).toBe(200);
      expect(serveBanner.headers.get('content-type')).toBe('image/jpeg');
      expect(serveBanner.headers.get('cache-control')).toBe('public, max-age=300');
      expect(new Uint8Array(await serveBanner.arrayBuffer())).toEqual(bannerBytes);
    });

    it('when GET /api/profile-media/:didHash/:kind is missing or malformed, then it returns 404 or 400', async () => {
      const missingHash = 'a'.repeat(64);
      const missingRes = await handle(
        new Request(`${ORIGIN}/api/profile-media/${missingHash}/avatar`),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(missingRes.status).toBe(404);
      expect(await missingRes.json()).toMatchObject({ error: 'not_found' });

      const badHashRes = await handle(
        new Request(`${ORIGIN}/api/profile-media/not-a-hash/avatar`),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(badHashRes.status).toBe(400);
      expect(await badHashRes.json()).toMatchObject({ error: 'invalid_parameter' });

      const badKindRes = await handle(
        new Request(`${ORIGIN}/api/profile-media/${missingHash}/icon`),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(badKindRes.status).toBe(400);
      expect(await badKindRes.json()).toMatchObject({ error: 'invalid_parameter' });
    });
  });
});
