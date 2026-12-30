import { rmSync } from 'node:fs';
import type { D1Database } from '@cloudflare/workers-types';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestHarness, type TestHarness } from 'wrangler';
import type { AdminEnv } from '../src/admin/routes.js';
import { generateDpopKeyPair } from '../src/auth/atprotoOAuth.js';
import {
  buildSessionCookie,
  createOAuthSession,
  signSessionToken,
  upsertAccount,
} from '../src/auth/session.js';
import { handle } from '../src/index.js';
import type { Role } from '../src/permissions.js';
import type { Outbound } from '../src/submissions.js';
import { d1Baseline } from './freshState.js';
import { copyWorkerProject } from './workerProject.js';

const ORIGIN = 'https://awesomeunreal.scottkirvan.com';
const SESSION_SECRET = 'test-session-secret-for-maintainer-workspace';
const PDS_URL = 'https://pds.example.com';

const OWNER_DID = 'did:plc:mw-owner1';
const ADMIN_DID = 'did:plc:mw-admin1';
const MAINTAINER_DID = 'did:plc:mw-maintainer1';
const OTHER_MEMBER_DID = 'did:plc:mw-other1';

const ITEM_ID = 'ue-mw-plugin';
const SUBJECT_URL = 'https://github.com/mw-owner/ue-mw-plugin';

function context(): ExecutionContext {
  return {
    waitUntil: () => {},
    passThroughOnException: () => {},
    props: {},
  } as unknown as ExecutionContext;
}

async function generateTestClientJwkJson(): Promise<string> {
  const pair = (await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  return JSON.stringify({ ...jwk, kid: 'test-mw-key', use: 'sig', alg: 'ES256' });
}

describe('Maintainer Workspace APIs (Help Requests, Code Review Runs, Social Graphic Meta)', () => {
  let root: string;
  let server: TestHarness;
  let env: AdminEnv;
  let db: D1Database;
  let restoreDb: () => Promise<void>;
  let clientJwkJson: string;

  async function signIn(options: {
    did: string;
    roles?: Role[];
    githubLogin?: string;
  }): Promise<string> {
    const now = new Date().toISOString();
    const handleName = `${options.did.split(':').pop()}.bsky.social`;
    await upsertAccount(env.DB, options.did, now, handleName);
    for (const role of options.roles ?? []) {
      await db
        .prepare('INSERT INTO role_grants (did, role, granted_by_did, granted_at) VALUES (?, ?, ?, ?)')
        .bind(options.did, role, OWNER_DID, now)
        .run();
    }
    if (options.githubLogin) {
      await db
        .prepare(
          'INSERT INTO github_links (author_did, github_user_id, github_login, verified_at) VALUES (?, ?, ?, ?)',
        )
        .bind(options.did, `gh-${options.githubLogin}`, options.githubLogin, now)
        .run();
    }
    const dpopKey = await generateDpopKeyPair();
    const sessionId = crypto.randomUUID();
    await createOAuthSession(env.DB, {
      sessionId,
      did: options.did,
      handle: handleName,
      pdsUrl: PDS_URL,
      issuer: 'https://auth.example.com',
      accessToken: `access-${options.did}`,
      refreshToken: `refresh-${options.did}`,
      dpopJwkJson: dpopKey.privateJwkJson,
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    });
    const token = await signSessionToken(sessionId, SESSION_SECRET);
    return buildSessionCookie(token, ORIGIN).split(';')[0];
  }

  async function seedResource() {
    const record = {
      id: ITEM_ID,
      name: 'MW Plugin',
      subjectUrl: SUBJECT_URL,
      category: 'Plugins',
      categorySlug: 'plugins',
      sourceType: 'github',
      githubOwner: 'mw-owner',
      githubRepo: 'ue-mw-plugin',
      ueVersions: ['5.4'],
      moduleType: 'runtime',
      isArchived: false,
      githubStars: 10,
      updatedAt: new Date().toISOString(),
    };
    await db
      .prepare('INSERT INTO resources (id, record_json) VALUES (?, ?)')
      .bind(ITEM_ID, JSON.stringify(record))
      .run();
  }

  async function callApi(
    path: string,
    init: RequestInit = {},
    cookie?: string,
    outbound?: Outbound,
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    const method = init.method ?? 'GET';
    const headers = new Headers(init.headers);
    if (cookie) headers.set('cookie', cookie);
    if (init.body && !headers.has('content-type')) {
      headers.set('content-type', 'application/json');
    }
    if (method !== 'GET' && !headers.has('origin')) {
      headers.set('origin', ORIGIN);
    }
    const req = new Request(`${ORIGIN}${path}`, { ...init, headers });
    const testEnv = {
      ...env,
      SITE_ENV: 'staging',
      SESSION_SECRET,
      ATPROTO_OAUTH_JWK: clientJwkJson,
    } as AdminEnv;
    const res = await handle(req, testEnv as unknown as Env, context(), {} as Cache, outbound);
    const body = (await res.json()) as Record<string, unknown>;
    return { status: res.status, body };
  }

  beforeAll(async () => {
    const project = copyWorkerProject('mw-test-');
    root = project.root;
    server = createTestHarness({
      root: project.workerRoot,
      workers: [{ configPath: './wrangler.jsonc' }],
    });
    await server.listen();
    const worker = server.getWorker<AdminEnv>();
    await worker.applyD1Migrations('DB');
    env = await worker.getEnv();
    db = env.DB as unknown as D1Database;
    restoreDb = await d1Baseline(db);
    clientJwkJson = await generateTestClientJwkJson();
  }, 60_000);

  afterAll(async () => {
    await server?.close();
    if (root) rmSync(root, { recursive: true, force: true });
  });

  beforeEach(async () => {
    await restoreDb();
    await seedResource();
  });

  describe('/api/help-requests', () => {
    it('requires authentication and isolates private requests from other members while allowing staff resolution', async () => {
      const unauth = await callApi(`/api/help-requests?resourceId=${ITEM_ID}`);
      expect(unauth.status).toBe(401);

      const maintainerCookie = await signIn({
        did: MAINTAINER_DID,
        roles: ['maintainer'],
        githubLogin: 'mw-owner',
      });
      const otherCookie = await signIn({ did: OTHER_MEMBER_DID });
      const adminCookie = await signIn({ did: ADMIN_DID, roles: ['admin'] });

      const created = await callApi(
        '/api/help-requests',
        {
          method: 'POST',
          body: JSON.stringify({
            resourceId: ITEM_ID,
            message: 'Can staff review our UE 5.7 build warning?',
          }),
        },
        maintainerCookie,
      );
      expect(created.status).toBe(201);
      const helpRequest = created.body.helpRequest as Record<string, unknown>;
      expect(helpRequest.status).toBe('open');
      expect(helpRequest.resourceId).toBe(ITEM_ID);

      const maintainerList = await callApi(
        `/api/help-requests?resourceId=${ITEM_ID}`,
        {},
        maintainerCookie,
      );
      expect(maintainerList.status).toBe(200);
      expect(maintainerList.body.helpRequests).toHaveLength(1);

      const otherList = await callApi(
        `/api/help-requests?resourceId=${ITEM_ID}`,
        {},
        otherCookie,
      );
      expect(otherList.status).toBe(200);
      expect(otherList.body.helpRequests).toHaveLength(0);

      const forbiddenPatch = await callApi(
        '/api/help-requests',
        {
          method: 'PATCH',
          body: JSON.stringify({
            id: helpRequest.id,
            status: 'dismissed',
            resolution: 'Nope',
          }),
        },
        maintainerCookie,
      );
      expect(forbiddenPatch.status).toBe(403);

      const staffOpen = await callApi('/api/help-requests', {}, adminCookie);
      expect(staffOpen.status).toBe(200);
      expect(staffOpen.body.helpRequests).toHaveLength(1);

      const resolved = await callApi(
        '/api/help-requests',
        {
          method: 'PATCH',
          body: JSON.stringify({
            id: helpRequest.id,
            status: 'resolved',
            resolution: 'Manual review completed; listing updated.',
          }),
        },
        adminCookie,
      );
      expect(resolved.status).toBe(200);
      expect(resolved.body.helpRequest).toMatchObject({
        id: helpRequest.id,
        status: 'resolved',
        resolution: 'Manual review completed; listing updated.',
        responderDid: ADMIN_DID,
      });
    });
  });

  describe('/api/code-review/runs', () => {
    it('queues branch & release runs with selective checks and supports progressive status updates', async () => {
      const maintainerCookie = await signIn({
        did: MAINTAINER_DID,
        roles: ['maintainer'],
        githubLogin: 'mw-owner',
      });
      const otherCookie = await signIn({ did: OTHER_MEMBER_DID });

      const forbidden = await callApi(
        '/api/code-review/runs',
        {
          method: 'POST',
          body: JSON.stringify({
            resourceId: ITEM_ID,
            triggerKind: 'branch',
            ref: 'feat/ue5.7',
          }),
        },
        otherCookie,
      );
      expect(forbidden.status).toBe(403);

      const badChecks = await callApi(
        '/api/code-review/runs',
        {
          method: 'POST',
          body: JSON.stringify({
            resourceId: ITEM_ID,
            triggerKind: 'branch',
            ref: 'feat/ue5.7',
            checks: ['unknown_check'],
          }),
        },
        maintainerCookie,
      );
      expect(badChecks.status).toBe(400);

      const branchRun = await callApi(
        '/api/code-review/runs',
        {
          method: 'POST',
          body: JSON.stringify({
            resourceId: ITEM_ID,
            triggerKind: 'branch',
            ref: 'feat/ue5.7',
            checks: ['safety', 'quality'],
          }),
        },
        maintainerCookie,
      );
      expect(branchRun.status).toBe(201);
      const run1 = branchRun.body.run as Record<string, unknown>;
      expect(run1).toMatchObject({
        resourceId: ITEM_ID,
        triggerKind: 'branch',
        ref: 'feat/ue5.7',
        checks: ['safety', 'quality'],
        status: 'queued',
      });

      const releaseRun = await callApi(
        '/api/code-review/runs',
        {
          method: 'POST',
          body: JSON.stringify({
            resourceId: ITEM_ID,
            triggerKind: 'release',
          }),
        },
        maintainerCookie,
      );
      expect(releaseRun.status).toBe(201);

      const updated = await callApi(
        '/api/code-review/runs',
        {
          method: 'PATCH',
          body: JSON.stringify({
            id: run1.id,
            status: 'completed',
            progressText: 'Scan completed',
            commitSha: '0ccd77a1234567890',
            overallScore: 92,
          }),
        },
        maintainerCookie,
      );
      expect(updated.status).toBe(200);
      expect(updated.body.run).toMatchObject({
        id: run1.id,
        status: 'completed',
        commitSha: '0ccd77a1234567890',
        overallScore: 92,
      });

      const list = await callApi(`/api/code-review/runs?resourceId=${ITEM_ID}`, {}, maintainerCookie);
      expect(list.status).toBe(200);
      const runs = list.body.runs as Array<Record<string, unknown>>;
      expect(runs).toHaveLength(2);
      expect(runs[0].triggerKind).toBe('release');
      expect(runs[1].id).toBe(run1.id);
    });
  });

  describe('/api/author-meta social graphic fields', () => {
    it('persists and returns socialImageUrl, socialGraphicColor, and socialGraphicPattern', async () => {
      const maintainerCookie = await signIn({
        did: MAINTAINER_DID,
        roles: ['maintainer'],
        githubLogin: 'mw-owner',
      });

      const pdsOutbound: Outbound = async (url) => {
        if (url === `${PDS_URL}/xrpc/com.atproto.repo.putRecord`) {
          return new Response(
            JSON.stringify({
              uri: `at://${MAINTAINER_DID}/org.awesomeunreal.authorMeta/${ITEM_ID}`,
              cid: 'bafy',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        throw new Error(`Unexpected outbound fetch in test: ${url}`);
      };

      const saved = await callApi(
        '/api/author-meta',
        {
          method: 'PUT',
          body: JSON.stringify({
            subjectUrl: SUBJECT_URL,
            tagline: 'Fast Unreal helper',
            socialImageUrl: 'https://example.com/banner.png',
            socialGraphicColor: 'indigo',
            socialGraphicPattern: 'circuit',
          }),
        },
        maintainerCookie,
        pdsOutbound,
      );
      expect(saved.status).toBe(200);

      const fetched = await callApi(
        `/api/author-meta?subjectUrl=${encodeURIComponent(SUBJECT_URL)}`,
      );
      expect(fetched.status).toBe(200);
      expect(fetched.body.authorMeta).toMatchObject({
        tagline: 'Fast Unreal helper',
        socialImageUrl: 'https://example.com/banner.png',
        socialGraphicColor: 'indigo',
        socialGraphicPattern: 'circuit',
      });
    });
  });
});
