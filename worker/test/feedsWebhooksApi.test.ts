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

const SESSION_SECRET = 'test-session-secret-for-feeds-webhooks-api';
const ORIGIN = 'https://awesomeunreal.scottkirvan.com';
const TEST_PDS = 'https://pds.example.com';
const TEST_ISSUER = 'https://auth.example.com';

async function generateTestClientJwkJson(kid = 'feeds-webhooks-test-key'): Promise<string> {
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

describe('Saved Feeds & Discord Webhooks API (/api/feeds, /api/webhooks/discord)', () => {
  let root: string;
  let workerRoot: string;
  let server: TestHarness;
  let baseEnv: AuthEnv;
  let clientJwkJson: string;

  beforeAll(async () => {
    ({ root, workerRoot } = copyWorkerProject('worker-feeds-webhooks-api-'));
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
    role?: 'mod' | 'editor' | 'admin' | 'owner';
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

  describe('/api/feeds', () => {
    it('supports public GET with filtering and excludes suspended authors', async () => {
      await seedUser({
        did: 'did:plc:alice',
        handle: 'alice.bsky.social',
        displayName: 'Alice',
        avatarUrl: 'https://cdn.example.com/alice.png',
        githubLogin: 'alice-dev',
      });
      await seedUser({
        did: 'did:plc:bob',
        handle: 'bob.bsky.social',
        suspended: true,
      });

      await baseEnv.DB.prepare(
        `INSERT INTO feeds (at_uri, author_did, name, description, query_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          'at://did:plc:alice/org.awesomeunreal.feed/3kfeed1',
          'did:plc:alice',
          'UE 5.5 Networking',
          'Multiplayer plugins',
          JSON.stringify({ q: 'replication', ueVersions: ['5.5'], moduleType: 'runtime' }),
          '2026-01-02T00:00:00.000Z',
        )
        .run();

      await baseEnv.DB.prepare(
        `INSERT INTO feeds (at_uri, author_did, name, description, query_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          'at://did:plc:bob/org.awesomeunreal.feed/3kfeed2',
          'did:plc:bob',
          'Suspended Feed',
          null,
          JSON.stringify({ q: 'hidden' }),
          '2026-01-03T00:00:00.000Z',
        )
        .run();

      const res = await handle(new Request(`${ORIGIN}/api/feeds`), baseEnv, makeCtx(), dummyCache);
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      const body = (await res.json()) as {
        ok: boolean;
        feeds: Array<{
          atUri: string;
          authorDid: string;
          authorHandle: string | null;
          authorDisplayName: string | null;
          authorAvatarUrl: string | null;
          authorGithubLogin: string | null;
          name: string;
          description: string | null;
          query: Record<string, unknown>;
        }>;
      };
      expect(body.ok).toBe(true);
      expect(body.feeds).toHaveLength(1);
      expect(body.feeds[0]).toMatchObject({
        atUri: 'at://did:plc:alice/org.awesomeunreal.feed/3kfeed1',
        authorDid: 'did:plc:alice',
        authorHandle: 'alice.bsky.social',
        authorDisplayName: 'Alice',
        authorAvatarUrl: 'https://cdn.example.com/alice.png',
        authorGithubLogin: 'alice-dev',
        name: 'UE 5.5 Networking',
        description: 'Multiplayer plugins',
        query: { q: 'replication', ueVersions: ['5.5'], moduleType: 'runtime' },
      });

      const byAtUri = await handle(
        new Request(
          `${ORIGIN}/api/feeds?atUri=${encodeURIComponent('at://did:plc:alice/org.awesomeunreal.feed/3kfeed1')}`,
        ),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(byAtUri.status).toBe(200);
      const byAtUriBody = (await byAtUri.json()) as { feeds: unknown[] };
      expect(byAtUriBody.feeds).toHaveLength(1);

      const byOtherAuthor = await handle(
        new Request(`${ORIGIN}/api/feeds?authorDid=did:plc:nobody`),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(byOtherAuthor.status).toBe(200);
      const byOtherBody = (await byOtherAuthor.json()) as { feeds: unknown[] };
      expect(byOtherBody.feeds).toHaveLength(0);
    });

    it('enforces auth, staff role, suspended check, 32 KB limit, lexicon validation, and creates PDS + D1 records on POST', async () => {
      const unauth = await handle(
        new Request(`${ORIGIN}/api/feeds`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: 'Test', query: { q: 'vr' } }),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(unauth.status).toBe(401);

      const suspended = await seedUser({ did: 'did:plc:suspended', suspended: true });
      const suspRes = await handle(
        new Request(`${ORIGIN}/api/feeds`, {
          method: 'POST',
          headers: { origin: ORIGIN,
            'content-type': 'application/json',
            cookie: suspended.cookieHeader, },
          body: JSON.stringify({ name: 'Test', query: { q: 'vr' } }),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(suspRes.status).toBe(403);
      expect(((await suspRes.json()) as { error: string }).error).toBe('account_suspended');

      const member = await seedUser({ did: 'did:plc:member', handle: 'member.bsky.social' });
      const memberRes = await handle(
        new Request(`${ORIGIN}/api/feeds`, {
          method: 'POST',
          headers: { origin: ORIGIN,
            'content-type': 'application/json',
            cookie: member.cookieHeader, },
          body: JSON.stringify({ name: 'Member Feed', query: { q: 'vr' } }),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(memberRes.status).toBe(403);
      expect(((await memberRes.json()) as { error: string }).error).toBe('forbidden');

      const alice = await seedUser({ did: 'did:plc:alice', role: 'editor' });

      const oversizedRes = await handle(
        new Request(`${ORIGIN}/api/feeds`, {
          method: 'POST',
          headers: { origin: ORIGIN,
            'content-type': 'application/json',
            cookie: alice.cookieHeader, },
          body: JSON.stringify({ name: 'Big', query: { q: 'x'.repeat(33 * 1024) } }),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(oversizedRes.status).toBe(413);

      const invalidRes = await handle(
        new Request(`${ORIGIN}/api/feeds`, {
          method: 'POST',
          headers: { origin: ORIGIN,
            'content-type': 'application/json',
            cookie: alice.cookieHeader, },
          body: JSON.stringify({ name: 'Missing Query' }),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(invalidRes.status).toBe(400);
      expect(((await invalidRes.json()) as { error: string }).error).toBe('validation_error');

      const pdsCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
      const outbound: Outbound = async (url, init) => {
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
        pdsCalls.push({ url, body });
        return new Response(
          JSON.stringify({
            uri: `at://did:plc:alice/${LEXICON_NSIDS.feed}/3kcreated1`,
            cid: 'bafyreifeed1',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      };

      const createRes = await handle(
        new Request(`${ORIGIN}/api/feeds`, {
          method: 'POST',
          headers: { origin: ORIGIN,
            'content-type': 'application/json',
            cookie: alice.cookieHeader, },
          body: JSON.stringify({
            name: 'Rendering Tools',
            description: 'Shaders and post-processing',
            query: {
              q: 'shader',
              categories: ['Rendering'],
              minRating: 4,
            },
          }),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
        outbound,
      );
      expect(createRes.status).toBe(201);
      const created = (await createRes.json()) as {
        ok: boolean;
        atUri: string;
        feed: { name: string; description: string | null; query: Record<string, unknown> };
      };
      expect(created.ok).toBe(true);
      expect(created.atUri).toBe(`at://did:plc:alice/${LEXICON_NSIDS.feed}/3kcreated1`);
      expect(created.feed.name).toBe('Rendering Tools');
      expect(created.feed.query).toEqual({
        q: 'shader',
        categories: ['Rendering'],
        minRating: 4,
      });

      expect(pdsCalls).toHaveLength(1);
      expect(pdsCalls[0].url).toBe(`${TEST_PDS}/xrpc/com.atproto.repo.createRecord`);
      expect(pdsCalls[0].body.collection).toBe(LEXICON_NSIDS.feed);
    });

    it('enforces staff RBAC on DELETE (staff owner deletes PDS + D1, other staff deletes D1 only, regular member 403)', async () => {
      const alice = await seedUser({ did: 'did:plc:alice' });
      const bob = await seedUser({ did: 'did:plc:bob', handle: 'bob.bsky.social' });
      const mod = await seedUser({ did: 'did:plc:mod', handle: 'mod.bsky.social', role: 'mod' });
      const editor = await seedUser({
        did: 'did:plc:editor',
        handle: 'editor.bsky.social',
        role: 'editor',
      });

      const feed1 = `at://did:plc:editor/${LEXICON_NSIDS.feed}/3kdel1`;
      const feed2 = `at://did:plc:alice/${LEXICON_NSIDS.feed}/3kdel2`;
      for (const [atUri, authorDid] of [
        [feed1, 'did:plc:editor'],
        [feed2, 'did:plc:alice'],
      ]) {
        await baseEnv.DB.prepare(
          `INSERT INTO feeds (at_uri, author_did, name, description, query_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
          .bind(atUri, authorDid, 'Feed', null, '{}', new Date().toISOString())
          .run();
      }

      const unauth = await handle(
        new Request(`${ORIGIN}/api/feeds?atUri=${encodeURIComponent(feed1)}`, { method: 'DELETE' }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(unauth.status).toBe(401);

      const missing = await handle(
        new Request(
          `${ORIGIN}/api/feeds?atUri=${encodeURIComponent('at://did:plc:editor/org.awesomeunreal.feed/missing')}`,
          { method: 'DELETE', headers: { origin: ORIGIN, cookie: editor.cookieHeader } },
        ),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(missing.status).toBe(404);

      // Even if a regular member owns a seeded feed, they get 403 without staff authority.
      const memberOwnForbidden = await handle(
        new Request(`${ORIGIN}/api/feeds?atUri=${encodeURIComponent(feed2)}`, {
          method: 'DELETE',
          headers: { origin: ORIGIN, cookie: alice.cookieHeader },
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(memberOwnForbidden.status).toBe(403);

      const forbidden = await handle(
        new Request(`${ORIGIN}/api/feeds?atUri=${encodeURIComponent(feed1)}`, {
          method: 'DELETE',
          headers: { origin: ORIGIN, cookie: bob.cookieHeader },
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(forbidden.status).toBe(403);

      const pdsDeleteCalls: string[] = [];
      const outbound: Outbound = async (url) => {
        pdsDeleteCalls.push(url);
        return new Response(JSON.stringify({}), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      };

      // Mod deletes feed2 -> D1 only, no PDS call
      const modDel = await handle(
        new Request(`${ORIGIN}/api/feeds?atUri=${encodeURIComponent(feed2)}`, {
          method: 'DELETE',
          headers: { origin: ORIGIN, cookie: mod.cookieHeader },
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
        outbound,
      );
      expect(modDel.status).toBe(200);
      expect(pdsDeleteCalls).toHaveLength(0);

      // Staff owner (editor) deletes feed1 -> calls PDS deleteRecord + deletes D1
      const ownerDel = await handle(
        new Request(`${ORIGIN}/api/feeds?atUri=${encodeURIComponent(feed1)}`, {
          method: 'DELETE',
          headers: { origin: ORIGIN, cookie: editor.cookieHeader },
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
        outbound,
      );
      expect(ownerDel.status).toBe(200);
      expect(pdsDeleteCalls).toEqual([`${TEST_PDS}/xrpc/com.atproto.repo.deleteRecord`]);

      const remaining = await baseEnv.DB.prepare(`SELECT at_uri FROM feeds`).all();
      expect(remaining.results).toHaveLength(0);
    });
  });

  describe('/api/webhooks/discord', () => {
    it('requires auth and staff role on GET, masks webhook URLs, and isolates by owner', async () => {
      const unauth = await handle(
        new Request(`${ORIGIN}/api/webhooks/discord`),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(unauth.status).toBe(401);

      const alice = await seedUser({ did: 'did:plc:alice', role: 'editor' });
      const bob = await seedUser({ did: 'did:plc:bob', handle: 'bob.bsky.social' });

      const memberGet = await handle(
        new Request(`${ORIGIN}/api/webhooks/discord`, {
          headers: { origin: ORIGIN, cookie: bob.cookieHeader },
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(memberGet.status).toBe(403);
      expect(((await memberGet.json()) as { error: string }).error).toBe('forbidden');

      await baseEnv.DB.prepare(
        `INSERT INTO discord_webhooks (id, author_did, feed_at_uri, webhook_url, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
        .bind(
          'wh-alice-1',
          'did:plc:alice',
          null,
          'https://discord.com/api/webhooks/123456789012345678/superSecretTokenABCD',
          '2026-01-02T00:00:00.000Z',
        )
        .run();

      await baseEnv.DB.prepare(
        `INSERT INTO discord_webhooks (id, author_did, feed_at_uri, webhook_url, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
        .bind(
          'wh-bob-1',
          'did:plc:bob',
          null,
          'https://discord.com/api/webhooks/999999999999999999/bobSecretWXYZ',
          '2026-01-03T00:00:00.000Z',
        )
        .run();

      const res = await handle(
        new Request(`${ORIGIN}/api/webhooks/discord`, {
          headers: { origin: ORIGIN, cookie: alice.cookieHeader },
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      const rawText = await res.text();
      expect(rawText).not.toContain('superSecretTokenABCD');
      expect(rawText).not.toContain('123456789012345678');
      expect(rawText).not.toContain('bobSecretWXYZ');

      const body = JSON.parse(rawText) as {
        ok: boolean;
        webhooks: Array<{ id: string; feedAtUri: string | null; maskedUrl: string; createdAt: string }>;
      };
      expect(body.ok).toBe(true);
      expect(body.webhooks).toEqual([
        {
          id: 'wh-alice-1',
          feedAtUri: null,
          maskedUrl: 'https://discord.com/api/webhooks/…ABCD',
          createdAt: '2026-01-02T00:00:00.000Z',
        },
      ]);
    });

    it('enforces staff role, validates webhook URL, feedAtUri, suspended status, and per-user cap on POST without touching PDS', async () => {
      const unauth = await handle(
        new Request(`${ORIGIN}/api/webhooks/discord`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            webhookUrl: 'https://discord.com/api/webhooks/123456789/token1234',
          }),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(unauth.status).toBe(401);

      const suspended = await seedUser({ did: 'did:plc:suspended', suspended: true });
      const suspRes = await handle(
        new Request(`${ORIGIN}/api/webhooks/discord`, {
          method: 'POST',
          headers: { origin: ORIGIN,
            'content-type': 'application/json',
            cookie: suspended.cookieHeader, },
          body: JSON.stringify({
            webhookUrl: 'https://discord.com/api/webhooks/123456789/token1234',
          }),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(suspRes.status).toBe(403);
      expect(((await suspRes.json()) as { error: string }).error).toBe('account_suspended');

      const member = await seedUser({ did: 'did:plc:member', handle: 'member.bsky.social' });
      const memberRes = await handle(
        new Request(`${ORIGIN}/api/webhooks/discord`, {
          method: 'POST',
          headers: { origin: ORIGIN,
            'content-type': 'application/json',
            cookie: member.cookieHeader, },
          body: JSON.stringify({
            webhookUrl: 'https://discord.com/api/webhooks/123456789/token1234',
          }),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(memberRes.status).toBe(403);
      expect(((await memberRes.json()) as { error: string }).error).toBe('forbidden');

      const alice = await seedUser({ did: 'did:plc:alice', role: 'mod' });

      const invalidUrls = [
        'http://discord.com/api/webhooks/123456789/token1234',
        'https://evil.example.com/api/webhooks/123456789/token1234',
        'https://discord.com/api/webhooks/not-numeric/token1234',
        'https://discord.com/api/webhooks/123456789',
        'not-a-url',
      ];
      for (const badUrl of invalidUrls) {
        const res = await handle(
          new Request(`${ORIGIN}/api/webhooks/discord`, {
            method: 'POST',
            headers: { origin: ORIGIN,
              'content-type': 'application/json',
              cookie: alice.cookieHeader, },
            body: JSON.stringify({ webhookUrl: badUrl }),
          }),
          baseEnv,
          makeCtx(),
          dummyCache,
        );
        expect(res.status).toBe(400);
        expect(((await res.json()) as { error: string }).error).toBe('invalid_parameter');
      }

      const missingFeedRes = await handle(
        new Request(`${ORIGIN}/api/webhooks/discord`, {
          method: 'POST',
          headers: { origin: ORIGIN,
            'content-type': 'application/json',
            cookie: alice.cookieHeader, },
          body: JSON.stringify({
            webhookUrl: 'https://discord.com/api/webhooks/123456789/token1234',
            feedAtUri: 'at://did:plc:alice/org.awesomeunreal.feed/nonexistent',
          }),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(missingFeedRes.status).toBe(404);

      const feedUri = `at://did:plc:alice/${LEXICON_NSIDS.feed}/3kfeed99`;
      await baseEnv.DB.prepare(
        `INSERT INTO feeds (at_uri, author_did, name, description, query_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
        .bind(feedUri, 'did:plc:alice', 'My Feed', null, '{}', new Date().toISOString())
        .run();

      const outboundShouldNotBeCalled: Outbound = async () => {
        throw new Error('PDS outbound fetch should never be called for Discord webhooks');
      };

      const createRes = await handle(
        new Request(`${ORIGIN}/api/webhooks/discord`, {
          method: 'POST',
          headers: { origin: ORIGIN,
            'content-type': 'application/json',
            cookie: alice.cookieHeader, },
          body: JSON.stringify({
            webhookUrl: 'https://discordapp.com/api/webhooks/123456789/mySecretToken9876',
            feedAtUri: feedUri,
          }),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
        outboundShouldNotBeCalled,
      );
      expect(createRes.status).toBe(201);
      const createBody = (await createRes.json()) as {
        ok: boolean;
        webhook: { id: string; feedAtUri: string | null; maskedUrl: string; createdAt: string };
      };
      expect(createBody.ok).toBe(true);
      expect(createBody.webhook.feedAtUri).toBe(feedUri);
      expect(createBody.webhook.maskedUrl).toBe('https://discordapp.com/api/webhooks/…9876');

      // Fill up to 10 webhooks total, then 11th returns 400 limit_reached
      for (let i = 1; i < 10; i++) {
        const res = await handle(
          new Request(`${ORIGIN}/api/webhooks/discord`, {
            method: 'POST',
            headers: { origin: ORIGIN,
              'content-type': 'application/json',
              cookie: alice.cookieHeader, },
            body: JSON.stringify({
              webhookUrl: `https://discord.com/api/webhooks/12345678${i}/token${i}xyz`,
            }),
          }),
          baseEnv,
          makeCtx(),
          dummyCache,
        );
        expect(res.status).toBe(201);
      }

      const overLimit = await handle(
        new Request(`${ORIGIN}/api/webhooks/discord`, {
          method: 'POST',
          headers: { origin: ORIGIN,
            'content-type': 'application/json',
            cookie: alice.cookieHeader, },
          body: JSON.stringify({
            webhookUrl: 'https://discord.com/api/webhooks/999999999/overlimit',
          }),
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(overLimit.status).toBe(400);
      expect(((await overLimit.json()) as { error: string }).error).toBe('limit_reached');
    });

    it('enforces staff + owner-only DELETE (even admin gets 403)', async () => {
      const alice = await seedUser({ did: 'did:plc:alice', role: 'editor' });
      const bob = await seedUser({ did: 'did:plc:bob', handle: 'bob.bsky.social' });
      const admin = await seedUser({
        did: 'did:plc:admin',
        handle: 'admin.bsky.social',
        role: 'admin',
      });

      await baseEnv.DB.prepare(
        `INSERT INTO discord_webhooks (id, author_did, feed_at_uri, webhook_url, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
        .bind(
          'wh-owned-1',
          'did:plc:alice',
          null,
          'https://discord.com/api/webhooks/123456789/secretToken1234',
          new Date().toISOString(),
        )
        .run();

      const unauth = await handle(
        new Request(`${ORIGIN}/api/webhooks/discord?id=wh-owned-1`, { method: 'DELETE' }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(unauth.status).toBe(401);

      const missing = await handle(
        new Request(`${ORIGIN}/api/webhooks/discord?id=does-not-exist`, {
          method: 'DELETE',
          headers: { origin: ORIGIN, cookie: alice.cookieHeader },
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(missing.status).toBe(404);

      const otherUser = await handle(
        new Request(`${ORIGIN}/api/webhooks/discord?id=wh-owned-1`, {
          method: 'DELETE',
          headers: { origin: ORIGIN, cookie: bob.cookieHeader },
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(otherUser.status).toBe(403);

      const adminAttempt = await handle(
        new Request(`${ORIGIN}/api/webhooks/discord?id=wh-owned-1`, {
          method: 'DELETE',
          headers: { origin: ORIGIN, cookie: admin.cookieHeader },
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(adminAttempt.status).toBe(403);

      const ownerDel = await handle(
        new Request(`${ORIGIN}/api/webhooks/discord?id=wh-owned-1`, {
          method: 'DELETE',
          headers: { origin: ORIGIN, cookie: alice.cookieHeader },
        }),
        baseEnv,
        makeCtx(),
        dummyCache,
      );
      expect(ownerDel.status).toBe(200);

      const remaining = await baseEnv.DB.prepare(`SELECT id FROM discord_webhooks`).all();
      expect(remaining.results).toHaveLength(0);
    });
  });
});
