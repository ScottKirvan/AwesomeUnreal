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
import { LEXICON_NSIDS } from '../src/lexicons/namespace.js';
import type { Outbound } from '../src/submissions.js';
import { copyWorkerProject } from './workerProject.js';

const SESSION_SECRET = 'test-session-secret-for-watches-stacks-api';
const ORIGIN = 'https://awesomeunreal.scottkirvan.com';
const TEST_PDS = 'https://pds.example.com';
const TEST_ISSUER = 'https://auth.example.com';

async function generateTestClientJwkJson(kid = 'watches-stacks-test-key'): Promise<string> {
  const pair = (await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey('jwk', pair.privateKey)) as JsonWebKey & { kid?: string };
  jwk.kid = kid;
  return JSON.stringify(jwk);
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

describe('Watchlist & Project Stacks API (/api/watch, /api/stacks)', () => {
  let root: string;
  let workerRoot: string;
  let server: TestHarness;
  let baseEnv: AuthEnv;
  let clientJwkJson: string;

  beforeAll(async () => {
    ({ root, workerRoot } = copyWorkerProject('worker-watches-stacks-api-'));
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
      accessToken: 'access-token-initial',
      refreshToken: 'refresh-token-initial',
      dpopJwkJson: dpop.privateJwkJson,
      expiresAt,
    });
    const token = await signSessionToken(sessionId, SESSION_SECRET);
    const cookie = buildSessionCookie(token, ORIGIN).split(';')[0];
    return { cookieHeader: cookie, sessionId, did: options.did };
  }

  describe('/api/watch', () => {
    it('returns 401 on GET without subjectUrl when unauthenticated, and public watchCount when subjectUrl is provided', async () => {
      const unauthList = await handle(
        new Request(`${ORIGIN}/api/watch`),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(unauthList.status).toBe(401);
      expect(await unauthList.json()).toMatchObject({ error: 'unauthenticated' });

      const unauthCount = await handle(
        new Request(`${ORIGIN}/api/watch?subjectUrl=https://github.com/EpicGames/UnrealEngine`),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(unauthCount.status).toBe(200);
      expect(await unauthCount.json()).toEqual({
        ok: true,
        watching: false,
        watch: null,
        watchCount: 0,
      });
    });

    it('rejects unauthenticated, suspended, and invalid-Lexicon POST /api/watch', async () => {
      const unauth = await handle(
        new Request(`${ORIGIN}/api/watch`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ subjectUrl: 'https://github.com/EpicGames/UnrealEngine' }),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(unauth.status).toBe(401);

      const suspended = await seedUser({ did: 'did:plc:susp1', suspended: true });
      let pdsCalled = false;
      const outbound: Outbound = async () => {
        pdsCalled = true;
        return new Response('{}', { status: 500 });
      };

      const suspRes = await handle(
        new Request(`${ORIGIN}/api/watch`, {
          method: 'POST',
          headers: { origin: ORIGIN, cookie: suspended.cookieHeader, 'content-type': 'application/json' },
          body: JSON.stringify({ subjectUrl: 'https://github.com/EpicGames/UnrealEngine' }),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
        outbound,
      );
      expect(suspRes.status).toBe(403);
      expect(await suspRes.json()).toMatchObject({ error: 'account_suspended' });

      const alice = await seedUser({ did: 'did:plc:alice1' });
      const badRes = await handle(
        new Request(`${ORIGIN}/api/watch`, {
          method: 'POST',
          headers: { origin: ORIGIN, cookie: alice.cookieHeader, 'content-type': 'application/json' },
          body: JSON.stringify({ subjectUrl: 'not-a-uri' }),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
        outbound,
      );
      expect(badRes.status).toBe(400);
      expect(await badRes.json()).toMatchObject({ error: 'validation_error' });
      expect(pdsCalled).toBe(false);
    });

    it('creates watch on PDS + D1, is idempotent on repeat POST, aggregates watchCount, and deletes cleanly', async () => {
      const alice = await seedUser({ did: 'did:plc:alice1', handle: 'alice.bsky.social' });
      const bob = await seedUser({ did: 'did:plc:bob1', handle: 'bob.bsky.social' });
      const mod = await seedUser({ did: 'did:plc:mod1', handle: 'mod.bsky.social', role: 'mod' });

      let createCalls = 0;
      let deleteCalls = 0;
      const outbound: Outbound = async (url, init) => {
        if (url === `${TEST_PDS}/xrpc/com.atproto.repo.createRecord`) {
          createCalls += 1;
          const body = JSON.parse(String(init?.body)) as { repo: string; collection: string };
          expect(body.collection).toBe(LEXICON_NSIDS.watch);
          return new Response(
            JSON.stringify({
              uri: `at://${body.repo}/${LEXICON_NSIDS.watch}/3kw${createCalls}`,
              cid: `bafywatch${createCalls}`,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (url === `${TEST_PDS}/xrpc/com.atproto.repo.deleteRecord`) {
          deleteCalls += 1;
          return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
        }
        throw new Error(`Unexpected outbound URL: ${url}`);
      };

      // 1. Alice watches a repo (with trailing slash and uppercase host to test normalization)
      const post1 = await handle(
        new Request(`${ORIGIN}/api/watch`, {
          method: 'POST',
          headers: { origin: ORIGIN, cookie: alice.cookieHeader, 'content-type': 'application/json' },
          body: JSON.stringify({ subjectUrl: 'HTTPS://GitHub.com/EpicGames/UnrealEngine/' }),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
        outbound,
      );
      expect(post1.status).toBe(201);
      const post1Body = (await post1.json()) as {
        ok: boolean;
        atUri: string;
        watch: { atUri: string; subjectUrl: string; createdAt: string };
      };
      expect(post1Body.ok).toBe(true);
      expect(post1Body.watch.subjectUrl).toBe('https://github.com/EpicGames/UnrealEngine');
      expect(createCalls).toBe(1);

      // 2. Idempotent repeat POST returns 200 with existing atUri and does not call PDS again
      const postRepeat = await handle(
        new Request(`${ORIGIN}/api/watch`, {
          method: 'POST',
          headers: { origin: ORIGIN, cookie: alice.cookieHeader, 'content-type': 'application/json' },
          body: JSON.stringify({ subjectUrl: 'https://github.com/EpicGames/UnrealEngine' }),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
        outbound,
      );
      expect(postRepeat.status).toBe(200);
      const postRepeatBody = (await postRepeat.json()) as { ok: boolean; atUri: string };
      expect(postRepeatBody.atUri).toBe(post1Body.atUri);
      expect(createCalls).toBe(1);

      // 3. Bob watches the same repo
      const bobPost = await handle(
        new Request(`${ORIGIN}/api/watch`, {
          method: 'POST',
          headers: { origin: ORIGIN, cookie: bob.cookieHeader, 'content-type': 'application/json' },
          body: JSON.stringify({ subjectUrl: 'https://github.com/EpicGames/UnrealEngine' }),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
        outbound,
      );
      expect(bobPost.status).toBe(201);
      expect(createCalls).toBe(2);

      // 4. GET with subjectUrl (authenticated & unauthenticated) sees watchCount = 2
      const aliceGetOne = await handle(
        new Request(`${ORIGIN}/api/watch?subjectUrl=https://github.com/EpicGames/UnrealEngine`, {
          headers: { origin: ORIGIN, cookie: alice.cookieHeader },
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(aliceGetOne.status).toBe(200);
      expect(await aliceGetOne.json()).toMatchObject({
        ok: true,
        watching: true,
        watch: { atUri: post1Body.atUri, subjectUrl: 'https://github.com/EpicGames/UnrealEngine' },
        watchCount: 2,
      });

      const anonGetOne = await handle(
        new Request(`${ORIGIN}/api/watch?subjectUrl=https://github.com/EpicGames/UnrealEngine`),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(anonGetOne.status).toBe(200);
      expect(await anonGetOne.json()).toEqual({
        ok: true,
        watching: false,
        watch: null,
        watchCount: 2,
      });

      // 5. GET /api/watch (authenticated, no subjectUrl) lists Alice's watches
      const aliceList = await handle(
        new Request(`${ORIGIN}/api/watch`, {
          headers: { origin: ORIGIN, cookie: alice.cookieHeader },
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(aliceList.status).toBe(200);
      const aliceListBody = (await aliceList.json()) as {
        ok: boolean;
        watches: Array<{ atUri: string; subjectUrl: string }>;
      };
      expect(aliceListBody.watches).toHaveLength(1);
      expect(aliceListBody.watches[0].atUri).toBe(post1Body.atUri);

      // 6. DELETE by non-owner (even mod) -> 403 forbidden, no PDS call
      const modDel = await handle(
        new Request(`${ORIGIN}/api/watch?atUri=${encodeURIComponent(post1Body.atUri)}`, {
          method: 'DELETE',
          headers: { origin: ORIGIN, cookie: mod.cookieHeader },
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
        outbound,
      );
      expect(modDel.status).toBe(403);
      expect(deleteCalls).toBe(0);

      // 7. DELETE missing -> 404
      const missingDel = await handle(
        new Request(`${ORIGIN}/api/watch?subjectUrl=https://github.com/Other/Repo`, {
          method: 'DELETE',
          headers: { origin: ORIGIN, cookie: alice.cookieHeader },
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
        outbound,
      );
      expect(missingDel.status).toBe(404);

      // 8. Owner DELETE by subjectUrl -> 200, calls PDS deleteRecord, removes from D1
      const aliceDel = await handle(
        new Request(`${ORIGIN}/api/watch?subjectUrl=https://github.com/EpicGames/UnrealEngine`, {
          method: 'DELETE',
          headers: { origin: ORIGIN, cookie: alice.cookieHeader },
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
        outbound,
      );
      expect(aliceDel.status).toBe(200);
      expect(await aliceDel.json()).toEqual({ ok: true });
      expect(deleteCalls).toBe(1);

      const afterDel = await handle(
        new Request(`${ORIGIN}/api/watch?subjectUrl=https://github.com/EpicGames/UnrealEngine`, {
          headers: { origin: ORIGIN, cookie: alice.cookieHeader },
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(await afterDel.json()).toEqual({
        ok: true,
        watching: false,
        watch: null,
        watchCount: 1,
      });
    });
  });

  describe('/api/stacks', () => {
    it('rejects unauthenticated, suspended, oversized (>64KB), and invalid Lexicon POST /api/stacks', async () => {
      const unauth = await handle(
        new Request(`${ORIGIN}/api/stacks`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            name: 'My Stack',
            items: [{ subjectUrl: 'https://github.com/EpicGames/UnrealEngine' }],
          }),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(unauth.status).toBe(401);

      const suspended = await seedUser({ did: 'did:plc:susp2', suspended: true });
      let pdsCalled = false;
      const outbound: Outbound = async () => {
        pdsCalled = true;
        return new Response('{}', { status: 500 });
      };

      const suspRes = await handle(
        new Request(`${ORIGIN}/api/stacks`, {
          method: 'POST',
          headers: { origin: ORIGIN, cookie: suspended.cookieHeader, 'content-type': 'application/json' },
          body: JSON.stringify({
            name: 'My Stack',
            items: [{ subjectUrl: 'https://github.com/EpicGames/UnrealEngine' }],
          }),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
        outbound,
      );
      expect(suspRes.status).toBe(403);
      expect(await suspRes.json()).toMatchObject({ error: 'account_suspended' });

      const alice = await seedUser({ did: 'did:plc:alice2' });
      const oversized = JSON.stringify({
        name: 'Huge Stack',
        description: 'x'.repeat(65 * 1024),
        items: [{ subjectUrl: 'https://github.com/EpicGames/UnrealEngine' }],
      });
      const tooLargeRes = await handle(
        new Request(`${ORIGIN}/api/stacks`, {
          method: 'POST',
          headers: { origin: ORIGIN, cookie: alice.cookieHeader, 'content-type': 'application/json' },
          body: oversized,
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
        outbound,
      );
      expect(tooLargeRes.status).toBe(413);
      expect(await tooLargeRes.json()).toMatchObject({ error: 'too_large' });

      const badLexiconRes = await handle(
        new Request(`${ORIGIN}/api/stacks`, {
          method: 'POST',
          headers: { origin: ORIGIN, cookie: alice.cookieHeader, 'content-type': 'application/json' },
          body: JSON.stringify({
            name: 'Broken Stack',
            items: [{ subjectUrl: 'not-a-uri' }],
          }),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
        outbound,
      );
      expect(badLexiconRes.status).toBe(400);
      expect(await badLexiconRes.json()).toMatchObject({ error: 'validation_error' });
      expect(pdsCalled).toBe(false);
    });

    it('creates, lists, and deletes stacks with owner vs non-owner vs mod permissions', async () => {
      const alice = await seedUser({
        did: 'did:plc:alice-stack',
        handle: 'alice.bsky.social',
        displayName: 'Alice',
        avatarUrl: 'https://cdn.example.com/alice.png',
        githubLogin: 'alice-gh',
      });
      const bob = await seedUser({ did: 'did:plc:bob-stack', handle: 'bob.bsky.social' });
      const mod = await seedUser({
        did: 'did:plc:mod-stack',
        handle: 'mod.bsky.social',
        role: 'mod',
      });
      const suspended = await seedUser({ did: 'did:plc:susp-stack', suspended: true });

      // Seed a stack from suspended account to ensure GET excludes it
      await baseEnv.DB.prepare(
        `INSERT INTO stacks (at_uri, author_did, name, description, target_ue_version, items_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          `at://${suspended.did}/${LEXICON_NSIDS.stack}/3ksusp1`,
          suspended.did,
          'Hidden Stack',
          null,
          null,
          JSON.stringify([{ subjectUrl: 'https://github.com/EpicGames/UnrealEngine' }]),
          '2026-01-01T00:00:00.000Z',
        )
        .run();

      let createCalls = 0;
      let deleteCalls = 0;
      const outbound: Outbound = async (url, init) => {
        if (url === `${TEST_PDS}/xrpc/com.atproto.repo.createRecord`) {
          createCalls += 1;
          const body = JSON.parse(String(init?.body)) as { repo: string; collection: string };
          expect(body.collection).toBe(LEXICON_NSIDS.stack);
          return new Response(
            JSON.stringify({
              uri: `at://${body.repo}/${LEXICON_NSIDS.stack}/3ks${createCalls}`,
              cid: `bafystack${createCalls}`,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (url === `${TEST_PDS}/xrpc/com.atproto.repo.deleteRecord`) {
          deleteCalls += 1;
          return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
        }
        throw new Error(`Unexpected outbound URL: ${url}`);
      };

      // Create 2 stacks for Alice
      const create1 = await handle(
        new Request(`${ORIGIN}/api/stacks`, {
          method: 'POST',
          headers: { origin: ORIGIN, cookie: alice.cookieHeader, 'content-type': 'application/json' },
          body: JSON.stringify({
            name: 'UE 5.5 Core Plugins',
            description: 'Essential plugins',
            targetUeVersion: '5.5',
            items: [
              { subjectUrl: 'HTTPS://GitHub.com/EpicGames/UnrealEngine/', note: 'Engine' },
            ],
          }),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
        outbound,
      );
      expect(create1.status).toBe(201);
      const stack1 = (await create1.json()) as {
        ok: boolean;
        atUri: string;
        stack: { name: string; items: Array<{ subjectUrl: string; note?: string }> };
      };
      expect(stack1.stack.items[0].subjectUrl).toBe('https://github.com/EpicGames/UnrealEngine');

      const create2 = await handle(
        new Request(`${ORIGIN}/api/stacks`, {
          method: 'POST',
          headers: { origin: ORIGIN, cookie: alice.cookieHeader, 'content-type': 'application/json' },
          body: JSON.stringify({
            name: 'Networking Stack',
            items: [{ subjectUrl: 'https://github.com/SomeOrg/NetPlugin' }],
          }),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
        outbound,
      );
      expect(create2.status).toBe(201);
      const stack2 = (await create2.json()) as { atUri: string };
      expect(createCalls).toBe(2);

      // Public GET /api/stacks lists active stacks with enriched author fields
      const listRes = await handle(
        new Request(`${ORIGIN}/api/stacks`),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(listRes.status).toBe(200);
      const listBody = (await listRes.json()) as {
        ok: boolean;
        stacks: Array<{
          atUri: string;
          authorHandle: string | null;
          authorDisplayName: string | null;
          authorGithubLogin: string | null;
          name: string;
          items: Array<{ subjectUrl: string }>;
        }>;
      };
      expect(listBody.stacks).toHaveLength(2);
      expect(listBody.stacks[0].authorHandle).toBe('alice.bsky.social');
      expect(listBody.stacks[0].authorDisplayName).toBe('Alice');
      expect(listBody.stacks[0].authorGithubLogin).toBe('alice-gh');

      // Filter by atUri
      const byUriRes = await handle(
        new Request(`${ORIGIN}/api/stacks?atUri=${encodeURIComponent(stack1.atUri)}`),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(byUriRes.status).toBe(200);
      const byUriBody = (await byUriRes.json()) as { stacks: Array<{ atUri: string }> };
      expect(byUriBody.stacks).toHaveLength(1);
      expect(byUriBody.stacks[0].atUri).toBe(stack1.atUri);

      // Non-owner regular member cannot delete -> 403, no PDS call
      const bobDel = await handle(
        new Request(`${ORIGIN}/api/stacks?atUri=${encodeURIComponent(stack1.atUri)}`, {
          method: 'DELETE',
          headers: { origin: ORIGIN, cookie: bob.cookieHeader },
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
        outbound,
      );
      expect(bobDel.status).toBe(403);
      expect(deleteCalls).toBe(0);

      // Owner deletes stack1 -> calls PDS deleteRecord & removes from D1
      const aliceDel = await handle(
        new Request(`${ORIGIN}/api/stacks?atUri=${encodeURIComponent(stack1.atUri)}`, {
          method: 'DELETE',
          headers: { origin: ORIGIN, cookie: alice.cookieHeader },
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
        outbound,
      );
      expect(aliceDel.status).toBe(200);
      expect(deleteCalls).toBe(1);

      // Mod deletes stack2 -> does NOT call PDS deleteRecord, removes from D1 AppView index
      const modDel = await handle(
        new Request(`${ORIGIN}/api/stacks?atUri=${encodeURIComponent(stack2.atUri)}`, {
          method: 'DELETE',
          headers: { origin: ORIGIN, cookie: mod.cookieHeader },
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
        outbound,
      );
      expect(modDel.status).toBe(200);
      expect(deleteCalls).toBe(1);

      const finalList = await handle(
        new Request(`${ORIGIN}/api/stacks?authorDid=${encodeURIComponent(alice.did)}`),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(await finalList.json()).toEqual({ ok: true, stacks: [] });
    });

    it('supports private stacks, includePrivate=1 for the owner only, and PATCH /api/stacks visibility toggle', async () => {
      const alice = await seedUser({ did: 'did:plc:alice-vis', handle: 'alice-vis.bsky.social' });
      const bob = await seedUser({ did: 'did:plc:bob-vis', handle: 'bob-vis.bsky.social' });

      let createCalls = 0;
      const outbound: Outbound = async (url, init) => {
        if (url === `${TEST_PDS}/xrpc/com.atproto.repo.createRecord`) {
          createCalls += 1;
          const body = JSON.parse(String(init?.body)) as { repo: string };
          return new Response(
            JSON.stringify({
              uri: `at://${body.repo}/${LEXICON_NSIDS.stack}/3kvis${createCalls}`,
              cid: `bafyvis${createCalls}`,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        throw new Error(`Unexpected outbound URL: ${url}`);
      };

      // Alice creates one public stack and one private stack
      const pubRes = await handle(
        new Request(`${ORIGIN}/api/stacks`, {
          method: 'POST',
          headers: { origin: ORIGIN, cookie: alice.cookieHeader, 'content-type': 'application/json' },
          body: JSON.stringify({
            name: 'Public Stack',
            isPublic: true,
            items: [{ subjectUrl: 'https://github.com/EpicGames/UnrealEngine' }],
          }),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
        outbound,
      );
      expect(pubRes.status).toBe(201);
      const pubBody = (await pubRes.json()) as { atUri: string; stack: { isPublic: boolean } };
      expect(pubBody.stack.isPublic).toBe(true);

      const privRes = await handle(
        new Request(`${ORIGIN}/api/stacks`, {
          method: 'POST',
          headers: { origin: ORIGIN, cookie: alice.cookieHeader, 'content-type': 'application/json' },
          body: JSON.stringify({
            name: 'Secret Stack',
            isPublic: false,
            items: [{ subjectUrl: 'https://github.com/SomeOrg/PrivatePlugin' }],
          }),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
        outbound,
      );
      expect(privRes.status).toBe(201);
      const privBody = (await privRes.json()) as { atUri: string; stack: { isPublic: boolean } };
      expect(privBody.stack.isPublic).toBe(false);

      // Public GET /api/stacks only returns the public stack
      const anonList = await handle(
        new Request(`${ORIGIN}/api/stacks?authorDid=${encodeURIComponent(alice.did)}`),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(anonList.status).toBe(200);
      const anonBody = (await anonList.json()) as { stacks: Array<{ name: string; isPublic: boolean }> };
      expect(anonBody.stacks.map((s) => s.name)).toEqual(['Public Stack']);
      expect(anonBody.stacks[0].isPublic).toBe(true);

      // Bob passing includePrivate=1 still only sees Alice's public stack
      const bobList = await handle(
        new Request(
          `${ORIGIN}/api/stacks?authorDid=${encodeURIComponent(alice.did)}&includePrivate=1`,
          { headers: { origin: ORIGIN, cookie: bob.cookieHeader } },
        ),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(bobList.status).toBe(200);
      const bobBody = (await bobList.json()) as { stacks: Array<{ name: string }> };
      expect(bobBody.stacks.map((s) => s.name)).toEqual(['Public Stack']);

      // Alice passing includePrivate=1 sees both her public and private stacks
      const aliceList = await handle(
        new Request(
          `${ORIGIN}/api/stacks?authorDid=${encodeURIComponent(alice.did)}&includePrivate=1`,
          { headers: { origin: ORIGIN, cookie: alice.cookieHeader } },
        ),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(aliceList.status).toBe(200);
      const aliceBody = (await aliceList.json()) as {
        stacks: Array<{ name: string; isPublic: boolean }>;
      };
      expect(aliceBody.stacks).toHaveLength(2);
      expect(aliceBody.stacks.find((s) => s.name === 'Secret Stack')?.isPublic).toBe(false);

      // Bob cannot PATCH Alice's stack -> 403
      const bobPatch = await handle(
        new Request(`${ORIGIN}/api/stacks`, {
          method: 'PATCH',
          headers: { origin: ORIGIN, cookie: bob.cookieHeader, 'content-type': 'application/json' },
          body: JSON.stringify({ atUri: privBody.atUri, isPublic: true }),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(bobPatch.status).toBe(403);

      // Alice toggles Secret Stack to public -> now visible on public GET /api/stacks
      const alicePatch = await handle(
        new Request(`${ORIGIN}/api/stacks`, {
          method: 'PATCH',
          headers: { origin: ORIGIN, cookie: alice.cookieHeader, 'content-type': 'application/json' },
          body: JSON.stringify({ atUri: privBody.atUri, isPublic: true }),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(alicePatch.status).toBe(200);
      expect(await alicePatch.json()).toEqual({ ok: true, atUri: privBody.atUri, isPublic: true });

      const afterPatchList = await handle(
        new Request(`${ORIGIN}/api/stacks?authorDid=${encodeURIComponent(alice.did)}`),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      const afterPatchBody = (await afterPatchList.json()) as { stacks: Array<{ name: string }> };
      expect(afterPatchBody.stacks).toHaveLength(2);
    });
  });
});
