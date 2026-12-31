import { rmSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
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
import { d1Baseline } from './freshState.js';
import { copyWorkerProject } from './workerProject.js';

const SESSION_SECRET = 'test-session-secret-for-engagement-api';
const ORIGIN = 'https://awesomeunreal.scottkirvan.com';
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

async function createAuthedCookie(env: AuthEnv, did: string, handleName: string): Promise<string> {
  await upsertAccount(env.DB, did, new Date().toISOString(), handleName);
  const dpop = await generateDpopKeyPair();
  const sessionId = `sess-${did}-${Date.now()}`;
  await createOAuthSession(env.DB, {
    sessionId,
    did,
    handle: handleName,
    pdsUrl: TEST_PDS,
    issuer: TEST_ISSUER,
    dpopJwkJson: dpop.privateJwkJson,
    accessToken: `access-${did}`,
    refreshToken: `refresh-${did}`,
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  });
  const token = await signSessionToken(sessionId, env.SESSION_SECRET);
  return buildSessionCookie(token, ORIGIN).split(';')[0];
}

describe('Feed engagement API (/api/votes, /api/impressions)', () => {
  let root: string;
  let workerRoot: string;
  let server: TestHarness;
  let baseEnv: AuthEnv;
  let restoreDb: () => Promise<void>;

  beforeAll(async () => {
    ({ root, workerRoot } = copyWorkerProject('worker-engagement-api-'));
    server = createTestHarness({ root: workerRoot, workers: [{ configPath: './wrangler.jsonc' }] });
    await server.listen();
    const worker = server.getWorker<Env>();
    await worker.applyD1Migrations('DB');
    const env = await worker.getEnv();
    baseEnv = {
      ...env,
      SESSION_SECRET,
    };
    restoreDb = await d1Baseline(baseEnv.DB);
  });

  afterEach(async () => {
    await restoreDb();
  });

  afterAll(async () => {
    await server?.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('rejects unauthenticated POST /api/votes with 401', async () => {
    const req = new Request(`${ORIGIN}/api/votes`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ subjectKey: 'https://github.com/a/one', vote: 1 }),
    });
    const res = await handle(req, baseEnv, makeCtx(), dummyCache);
    expect(res.status).toBe(401);
  });

  it('supports upvote, flip to downvote, multi-user counts, toggle off, and batch GET with myVotes', async () => {
    const cookie1 = await createAuthedCookie(baseEnv, 'did:plc:user1', 'user1.bsky.social');
    const cookie2 = await createAuthedCookie(baseEnv, 'did:plc:user2', 'user2.bsky.social');
    const rawUrl = 'https://github.com/Owner/Repo/';
    const normalizedUrl = 'https://github.com/Owner/Repo';

    // User 1 upvotes (with trailing slash to verify normalization)
    const upRes = await handle(
      new Request(`${ORIGIN}/api/votes`, {
        method: 'POST',
        headers: { origin: ORIGIN, 'content-type': 'application/json', cookie: cookie1 },
        body: JSON.stringify({ subjectKey: rawUrl, vote: 1 }),
      }),
      baseEnv,
      makeCtx(),
      dummyCache,
    );
    expect(upRes.status).toBe(200);
    expect(await upRes.json()).toEqual({
      ok: true,
      subjectKey: normalizedUrl,
      upvotes: 1,
      downvotes: 0,
      myVote: 1,
    });

    // User 1 flips to downvote
    const flipRes = await handle(
      new Request(`${ORIGIN}/api/votes`, {
        method: 'POST',
        headers: { origin: ORIGIN, 'content-type': 'application/json', cookie: cookie1 },
        body: JSON.stringify({ subjectKey: normalizedUrl, vote: -1 }),
      }),
      baseEnv,
      makeCtx(),
      dummyCache,
    );
    expect(flipRes.status).toBe(200);
    expect(await flipRes.json()).toEqual({
      ok: true,
      subjectKey: normalizedUrl,
      upvotes: 0,
      downvotes: 1,
      myVote: -1,
    });

    // User 2 upvotes same subject
    const user2UpRes = await handle(
      new Request(`${ORIGIN}/api/votes`, {
        method: 'POST',
        headers: { origin: ORIGIN, 'content-type': 'application/json', cookie: cookie2 },
        body: JSON.stringify({ subjectKey: normalizedUrl, vote: 1 }),
      }),
      baseEnv,
      makeCtx(),
      dummyCache,
    );
    expect(user2UpRes.status).toBe(200);
    expect(await user2UpRes.json()).toEqual({
      ok: true,
      subjectKey: normalizedUrl,
      upvotes: 1,
      downvotes: 1,
      myVote: 1,
    });

    // Anonymous batch GET returns counts and empty myVotes
    const anonGet = await handle(
      new Request(`${ORIGIN}/api/votes?subjectKeys=${encodeURIComponent(`${rawUrl},card-other`)}`),
      baseEnv,
      makeCtx(),
      dummyCache,
    );
    expect(anonGet.status).toBe(200);
    expect(await anonGet.json()).toEqual({
      ok: true,
      counts: {
        [normalizedUrl]: { upvotes: 1, downvotes: 1 },
        'card-other': { upvotes: 0, downvotes: 0 },
      },
      myVotes: {},
    });

    // Authenticated batch GET as User 1 returns myVotes
    const authedGet = await handle(
      new Request(`${ORIGIN}/api/votes?subjectKeys=${encodeURIComponent(`${normalizedUrl},card-other`)}`, {
        headers: { origin: ORIGIN, cookie: cookie1 },
      }),
      baseEnv,
      makeCtx(),
      dummyCache,
    );
    expect(authedGet.status).toBe(200);
    expect(await authedGet.json()).toEqual({
      ok: true,
      counts: {
        [normalizedUrl]: { upvotes: 1, downvotes: 1 },
        'card-other': { upvotes: 0, downvotes: 0 },
      },
      myVotes: {
        [normalizedUrl]: -1,
      },
    });

    // User 1 toggles off (vote: 0)
    const toggleOffRes = await handle(
      new Request(`${ORIGIN}/api/votes`, {
        method: 'POST',
        headers: { origin: ORIGIN, 'content-type': 'application/json', cookie: cookie1 },
        body: JSON.stringify({ subjectKey: normalizedUrl, vote: 0 }),
      }),
      baseEnv,
      makeCtx(),
      dummyCache,
    );
    expect(toggleOffRes.status).toBe(200);
    expect(await toggleOffRes.json()).toEqual({
      ok: true,
      subjectKey: normalizedUrl,
      upvotes: 1,
      downvotes: 0,
      myVote: 0,
    });
  });

  it('validates /api/votes parameters and limits', async () => {
    const cookie = await createAuthedCookie(baseEnv, 'did:plc:user3', 'user3.bsky.social');

    const badVote = await handle(
      new Request(`${ORIGIN}/api/votes`, {
        method: 'POST',
        headers: { origin: ORIGIN, 'content-type': 'application/json', cookie },
        body: JSON.stringify({ subjectKey: 'card-1', vote: 2 }),
      }),
      baseEnv,
      makeCtx(),
      dummyCache,
    );
    expect(badVote.status).toBe(400);

    const tooMany = Array.from({ length: 51 }, (_, i) => `k-${i}`).join(',');
    const tooManyRes = await handle(
      new Request(`${ORIGIN}/api/votes?subjectKeys=${tooMany}`),
      baseEnv,
      makeCtx(),
      dummyCache,
    );
    expect(tooManyRes.status).toBe(400);
  });

  it('supports public batch POST increment and batch GET on /api/impressions', async () => {
    const post1 = await handle(
      new Request(`${ORIGIN}/api/impressions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          subjectKeys: ['https://github.com/a/one/', 'https://github.com/a/one', 'card-ug-1'],
        }),
      }),
      baseEnv,
      makeCtx(),
      dummyCache,
    );
    expect(post1.status).toBe(200);
    expect(await post1.json()).toEqual({
      ok: true,
      impressions: {
        'https://github.com/a/one': 1,
        'card-ug-1': 1,
      },
    });

    const post2 = await handle(
      new Request(`${ORIGIN}/api/impressions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ subjectKeys: ['https://github.com/a/one'] }),
      }),
      baseEnv,
      makeCtx(),
      dummyCache,
    );
    expect(post2.status).toBe(200);
    expect(await post2.json()).toEqual({
      ok: true,
      impressions: {
        'https://github.com/a/one': 2,
      },
    });

    const getRes = await handle(
      new Request(`${ORIGIN}/api/impressions?subjectKeys=${encodeURIComponent('https://github.com/a/one,card-ug-1,unseen-key')}`),
      baseEnv,
      makeCtx(),
      dummyCache,
    );
    expect(getRes.status).toBe(200);
    expect(await getRes.json()).toEqual({
      ok: true,
      impressions: {
        'https://github.com/a/one': 2,
        'card-ug-1': 1,
        'unseen-key': 0,
      },
    });
  });
});
