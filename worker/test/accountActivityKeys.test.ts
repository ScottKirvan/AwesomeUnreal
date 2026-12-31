import { rmSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestHarness, type TestHarness } from 'wrangler';
import { computeStreaks, recordApiActivity } from '../src/account/routes.js';
import { generateDpopKeyPair } from '../src/auth/atprotoOAuth.js';
import type { AuthEnv } from '../src/auth/routes.js';
import {
  buildSessionCookie,
  createOAuthSession,
  signSessionToken,
  upsertAccount,
} from '../src/auth/session.js';
import { handle } from '../src/index.js';
import { d1Baseline } from './freshState.js';
import { copyWorkerProject } from './workerProject.js';

const SESSION_SECRET = 'test-session-secret-for-account-activity-keys';
const ORIGIN = 'https://awesomeunreal.scottkirvan.com';
const TEST_PDS = 'https://pds.example.com';
const TEST_ISSUER = 'https://auth.example.com';

async function generateTestClientJwkJson(kid = 'account-test-key'): Promise<string> {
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

describe('computeStreaks', () => {
  it('computes current and longest streaks across active UTC days', () => {
    expect(computeStreaks([], '2026-12-30')).toEqual({ currentStreak: 0, longestStreak: 0 });
    expect(computeStreaks(['2026-12-30'], '2026-12-30')).toEqual({ currentStreak: 1, longestStreak: 1 });
    expect(
      computeStreaks(
        ['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-28', '2026-12-29'],
        '2026-12-30',
      ),
    ).toEqual({ currentStreak: 2, longestStreak: 4 });
    expect(computeStreaks(['2026-12-27', '2026-12-28'], '2026-12-30')).toEqual({
      currentStreak: 0,
      longestStreak: 2,
    });
  });
});

describe('Account Activity, API Keys & Watchlist Notifications', () => {
  let root: string;
  let workerRoot: string;
  let server: TestHarness;
  let baseEnv: AuthEnv;
  let restoreDb: () => Promise<void>;
  let clientJwkJson: string;

  beforeAll(async () => {
    ({ root, workerRoot } = copyWorkerProject('worker-account-activity-keys-'));
    server = createTestHarness({ root: workerRoot, workers: [{ configPath: './wrangler.jsonc' }] });
    await server.listen();
    clientJwkJson = await generateTestClientJwkJson();

    const worker = server.getWorker<Env>();
    await worker.applyD1Migrations('DB');
    const env = await worker.getEnv();
    baseEnv = {
      ...env,
      SESSION_SECRET,
      ATPROTO_OAUTH_JWK: clientJwkJson,
    };
    restoreDb = await d1Baseline(baseEnv.DB);
  });

  beforeEach(async () => {
    await restoreDb();
  });

  afterAll(async () => {
    await server?.close();
    rmSync(root, { recursive: true, force: true });
  });

  async function seedUser(did: string, handleName = 'alice.bsky.social'): Promise<string> {
    await upsertAccount(baseEnv.DB, did, 'active');
    const dpop = await generateDpopKeyPair();
    const sessionId = `sess-${did}-${Math.random().toString(36).slice(2, 8)}`;
    const expiresAt = new Date(Date.now() + 3600 * 1000).toISOString();
    await createOAuthSession(baseEnv.DB, {
      sessionId,
      did,
      handle: handleName,
      pdsUrl: TEST_PDS,
      issuer: TEST_ISSUER,
      accessToken: 'at-token',
      refreshToken: 'rt-token',
      dpopJwkJson: dpop.privateJwkJson,
      expiresAt,
    });
    const token = await signSessionToken(sessionId, SESSION_SECRET);
    const cookiePair = buildSessionCookie(token, ORIGIN).split(';')[0];
    return cookiePair;
  }

  it('requires authentication for /api/activity, /api/activity/ping, and /api/keys', async () => {
    const res1 = await handle(new Request(`${ORIGIN}/api/activity`), baseEnv, makeCtx(), dummyCache);
    expect(res1.status).toBe(401);

    const res2 = await handle(
      new Request(`${ORIGIN}/api/activity/ping`, { method: 'POST' }),
      baseEnv,
      makeCtx(),
      dummyCache,
    );
    expect(res2.status).toBe(401);

    const res3 = await handle(new Request(`${ORIGIN}/api/keys`), baseEnv, makeCtx(), dummyCache);
    expect(res3.status).toBe(401);
  });

  it('tracks visits via POST /api/activity/ping, API activity via recordApiActivity, and aggregates personal feed', async () => {
    const did = 'did:plc:activityuser1';
    const cookie = await seedUser(did);

    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    await baseEnv.DB.prepare(
      `INSERT INTO user_activity_days (author_did, activity_date, visit_count, api_count, updated_at)
       VALUES (?, ?, 2, 1, ?)`,
    )
      .bind(did, yesterday, new Date().toISOString())
      .run();

    await baseEnv.DB.prepare(
      `INSERT INTO reviews (at_uri, author_did, subject_url, rating, title, created_at)
       VALUES (?, ?, ?, 5, ?, ?)`,
    )
      .bind(
        `at://${did}/com.awesomeunreal.review/r1`,
        did,
        'https://github.com/org/plugin-one',
        'Solid plugin',
        '2026-12-29T10:00:00Z',
      )
      .run();

    await baseEnv.DB.prepare(
      `INSERT INTO watches (at_uri, author_did, subject_url, created_at)
       VALUES (?, ?, ?, ?)`,
    )
      .bind(
        `at://${did}/com.awesomeunreal.watch/w1`,
        did,
        'https://github.com/org/plugin-two',
        '2026-12-29T11:00:00Z',
      )
      .run();

    await baseEnv.DB.prepare(
      `INSERT INTO stacks (at_uri, author_did, name, items_json, is_public, created_at)
       VALUES (?, ?, ?, ?, 1, ?)`,
    )
      .bind(
        `at://${did}/com.awesomeunreal.stack/s1`,
        did,
        'Starter Stack',
        JSON.stringify([{ subjectUrl: 'https://github.com/org/plugin-one' }]),
        '2026-12-29T12:00:00Z',
      )
      .run();

    await baseEnv.DB.prepare(
      `INSERT INTO submissions (id, submitter_did, name, name_source, description, submitted_url, subject_url, category, status, created_at, updated_at)
       VALUES (?, ?, ?, 'submitter', ?, ?, ?, ?, 'received', ?, ?)`,
    )
      .bind(
        'sub-1',
        did,
        'Submitted Tool',
        'Desc',
        'https://github.com/org/tool',
        'https://github.com/org/tool',
        'Tools',
        '2026-12-29T13:00:00Z',
        '2026-12-29T13:00:00Z',
      )
      .run();

    const pingRes = await handle(
      new Request(`${ORIGIN}/api/activity/ping`, {
        method: 'POST',
        headers: { origin: ORIGIN, cookie },
      }),
      baseEnv,
      makeCtx(),
      dummyCache,
    );
    expect(pingRes.status).toBe(200);
    const pingJson = (await pingRes.json()) as { ok: boolean; visitCount: number; apiCount: number; total: number };
    expect(pingJson.ok).toBe(true);
    expect(pingJson.visitCount).toBe(1);
    expect(pingJson.apiCount).toBe(0);
    expect(pingJson.total).toBe(1);

    await recordApiActivity(baseEnv.DB, did);

    const getRes = await handle(
      new Request(`${ORIGIN}/api/activity`, { headers: { origin: ORIGIN, cookie } }),
      baseEnv,
      makeCtx(),
      dummyCache,
    );
    expect(getRes.status).toBe(200);
    const getJson = (await getRes.json()) as {
      ok: boolean;
      days: Array<{ date: string; visitCount: number; apiCount: number; total: number }>;
      currentStreak: number;
      longestStreak: number;
      feed: Array<{ kind: string; title: string }>;
    };
    expect(getJson.ok).toBe(true);
    expect(getJson.currentStreak).toBe(2);
    expect(getJson.longestStreak).toBe(2);
    expect(getJson.days.length).toBe(2);
    expect(getJson.feed.map((f) => f.kind)).toEqual(['submission', 'stack', 'watch', 'review']);
  });

  it('creates, lists, uses, reissues, and revokes self-serve API keys without leaking secrets', async () => {
    const did = 'did:plc:keyuser1';
    const otherDid = 'did:plc:keyuser2';
    const cookie = await seedUser(did);
    const otherCookie = await seedUser(otherDid, 'bob.bsky.social');

    const createRes = await handle(
      new Request(`${ORIGIN}/api/keys`, {
        method: 'POST',
        headers: { origin: ORIGIN, cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ label: 'Local MCP' }),
      }),
      baseEnv,
      makeCtx(),
      dummyCache,
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      ok: boolean;
      key: { id: string; label: string; keyPrefix: string; revokedAt: string | null };
      secret: string;
    };
    expect(created.ok).toBe(true);
    expect(created.key.label).toBe('Local MCP');
    expect(created.secret.startsWith('au_live_')).toBe(true);
    expect(created.key.keyPrefix).toBe(created.secret.slice(0, 16));

    // Using the API key on /api/health records API activity and updates last_used_at
    const healthRes = await handle(
      new Request(`${ORIGIN}/api/health`, {
        headers: { authorization: `Bearer ${created.secret}` },
      }),
      baseEnv,
      makeCtx(),
      dummyCache,
    );
    expect(healthRes.status).toBe(200);

    const listRes = await handle(
      new Request(`${ORIGIN}/api/keys`, { headers: { origin: ORIGIN, cookie } }),
      baseEnv,
      makeCtx(),
      dummyCache,
    );
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as {
      ok: boolean;
      keys: Array<Record<string, unknown>>;
    };
    expect(listJson.keys).toHaveLength(1);
    expect(listJson.keys[0].lastUsedAt).not.toBeNull();
    expect(listJson.keys[0]).not.toHaveProperty('keyHash');
    expect(listJson.keys[0]).not.toHaveProperty('secret');

    // Other user cannot revoke first user's key
    const forbiddenDel = await handle(
      new Request(`${ORIGIN}/api/keys?id=${encodeURIComponent(created.key.id)}`, {
        method: 'DELETE',
        headers: { origin: ORIGIN, cookie: otherCookie },
      }),
      baseEnv,
      makeCtx(),
      dummyCache,
    );
    expect(forbiddenDel.status).toBe(404);

    // Reissue revokes old key and creates a replacement
    const reissueRes = await handle(
      new Request(`${ORIGIN}/api/keys`, {
        method: 'POST',
        headers: { origin: ORIGIN, cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ label: 'Local MCP', reissueId: created.key.id }),
      }),
      baseEnv,
      makeCtx(),
      dummyCache,
    );
    expect(reissueRes.status).toBe(201);
    const reissued = (await reissueRes.json()) as { key: { id: string }; secret: string };
    expect(reissued.key.id).not.toBe(created.key.id);
    expect(reissued.secret).not.toBe(created.secret);

    // Revoke the new key
    const delRes = await handle(
      new Request(`${ORIGIN}/api/keys?id=${encodeURIComponent(reissued.key.id)}`, {
        method: 'DELETE',
        headers: { origin: ORIGIN, cookie },
      }),
      baseEnv,
      makeCtx(),
      dummyCache,
    );
    expect(delRes.status).toBe(200);
    const delJson = (await delRes.json()) as { ok: boolean; revokedAt: string };
    expect(delJson.ok).toBe(true);
    expect(delJson.revokedAt).toBeTruthy();
  });

  it('returns watchlist notifications for watched resources in GET /api/watch?notifications=1', async () => {
    const did = 'did:plc:watchuser1';
    const otherDid = 'did:plc:reviewer1';
    const cookie = await seedUser(did);

    const subjectUrl = 'https://github.com/org/watched-plugin';
    const recordJson = JSON.stringify({
      id: 'res-watched-1',
      subjectUrl,
      name: 'Watched Plugin',
      category: 'Networking',
      categorySlug: 'networking',
      sourceType: 'github',
      ueVersions: ['5.5'],
      moduleType: 'runtime',
      isArchived: false,
      githubStars: 42,
      lastPushedAt: '2026-12-28T10:00:00Z',
      updatedAt: '2026-12-28T10:00:00Z',
      latestRelease: {
        tagName: 'v2.1.0',
        name: 'Replication Fix',
        publishedAt: '2026-12-29T12:00:00Z',
        url: 'https://github.com/org/watched-plugin/releases/tag/v2.1.0',
      },
    });

    await baseEnv.DB.prepare(
      `INSERT INTO resources (id, record_json, catalog_order, search_json) VALUES (?, ?, 1, '{}')`,
    )
      .bind('res-watched-1', recordJson)
      .run();

    await baseEnv.DB.prepare(
      `INSERT INTO watches (at_uri, author_did, subject_url, created_at) VALUES (?, ?, ?, ?)`,
    )
      .bind(`at://${did}/com.awesomeunreal.watch/w1`, did, subjectUrl, '2026-12-20T00:00:00Z')
      .run();

    await baseEnv.DB.prepare(
      `INSERT INTO reviews (at_uri, author_did, subject_url, rating, title, created_at)
       VALUES (?, ?, ?, 5, ?, ?)`,
    )
      .bind(
        `at://${otherDid}/com.awesomeunreal.review/r1`,
        otherDid,
        subjectUrl,
        'Works great on 5.5',
        '2026-12-30T08:00:00Z',
      )
      .run();

    const res = await handle(
      new Request(`${ORIGIN}/api/watch?notifications=1`, { headers: { origin: ORIGIN, cookie } }),
      baseEnv,
      makeCtx(),
      dummyCache,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      watches: Array<{ subjectUrl: string }>;
      notifications: Array<{ kind: string; title: string }>;
    };
    expect(body.ok).toBe(true);
    expect(body.watches).toHaveLength(1);
    expect(body.notifications.map((n) => n.kind)).toEqual(['review', 'release', 'update']);
  });
});
