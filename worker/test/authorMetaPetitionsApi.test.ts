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
import type { OpsScope, Role } from '../src/permissions.js';
import type { Outbound } from '../src/submissions.js';
import { copyWorkerProject } from './workerProject.js';

const ORIGIN = 'https://awesomeunreal.scottkirvan.com';
const SESSION_SECRET = 'test-session-secret-for-author-meta-petitions';
const PDS_URL = 'https://pds.example.com';

const OWNER_DID = 'did:plc:owner1';
const ADMIN_DID = 'did:plc:admin1';
const OPS_PETITIONS_DID = 'did:plc:opspetitions1';
const OPS_MOD_DID = 'did:plc:opsmod1';
const EDITOR_DID = 'did:plc:editor1';
const MEMBER_DID = 'did:plc:member1';
const REPO_OWNER_DID = 'did:plc:repoowner1';
const CO_MAINTAINER_DID = 'did:plc:comaintainer1';
const ORG_CLAIMANT_DID = 'did:plc:orgclaimant1';

const ITEM_ID = 'ue-test-plugin';
const SUBJECT_URL = 'https://github.com/ue-owner/ue-test-plugin';

function context(): ExecutionContext {
  return { waitUntil: () => {}, passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext;
}

async function generateTestClientJwkJson(): Promise<string> {
  const pair = (await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  return JSON.stringify({ ...jwk, kid: 'test-client-key', use: 'sig', alg: 'ES256' });
}

interface SeedAccount {
  did: string;
  handle?: string;
  roles?: Role[];
  opsScopes?: OpsScope[];
  displayName?: string;
  githubLogin?: string;
  suspended?: boolean;
}

describe('Maintainer AuthorMeta & Petitions APIs', () => {
  let root: string;
  let server: TestHarness;
  let env: AdminEnv;
  let db: D1Database;
  let clientJwkJson: string;

  async function signIn(account: SeedAccount): Promise<string> {
    const now = new Date().toISOString();
    const handleName = account.handle ?? null;
    await upsertAccount(env.DB, account.did, now, handleName);
    if (account.suspended) {
      await db.prepare("UPDATE accounts SET status = 'suspended' WHERE did = ?").bind(account.did).run();
    }
    for (const role of account.roles ?? []) {
      await db
        .prepare('INSERT INTO role_grants (did, role, granted_by_did, granted_at) VALUES (?, ?, ?, ?)')
        .bind(account.did, role, OWNER_DID, now)
        .run();
    }
    for (const scope of account.opsScopes ?? []) {
      await db
        .prepare('INSERT INTO ops_scopes (did, scope, granted_by_did, granted_at) VALUES (?, ?, ?, ?)')
        .bind(account.did, scope, OWNER_DID, now)
        .run();
    }
    if (account.displayName) {
      await db
        .prepare('INSERT INTO profiles (author_did, profile_json, updated_at) VALUES (?, ?, ?)')
        .bind(account.did, JSON.stringify({ displayName: account.displayName }), now)
        .run();
    }
    if (account.githubLogin) {
      await db
        .prepare('INSERT INTO github_links (author_did, github_user_id, github_login, verified_at) VALUES (?, ?, ?, ?)')
        .bind(account.did, `gh-${account.did}`, account.githubLogin, now)
        .run();
    }
    const sessionId = crypto.randomUUID();
    await createOAuthSession(env.DB, {
      sessionId,
      did: account.did,
      handle: handleName,
      pdsUrl: PDS_URL,
      issuer: 'https://auth.example.com',
      accessToken: 'access-token',
      refreshToken: 'refresh-token',
      dpopJwkJson: (await generateDpopKeyPair()).privateJwkJson,
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    });
    return buildSessionCookie(await signSessionToken(sessionId, SESSION_SECRET), ORIGIN).split(';')[0];
  }

  async function seedListing(itemId = ITEM_ID, subjectUrl = SUBJECT_URL, githubOwner = 'UE-Owner') {
    const record = {
      id: itemId,
      name: 'UE Test Plugin',
      subjectUrl,
      category: 'Plugins',
      categorySlug: 'plugins',
      sourceType: 'github',
      githubOwner,
      ueVersions: ['5.4'],
      moduleType: 'runtime',
      isArchived: false,
      githubStars: 10,
      updatedAt: new Date().toISOString(),
    };
    await db
      .prepare('INSERT INTO resources (id, record_json) VALUES (?, ?)')
      .bind(itemId, JSON.stringify(record))
      .run();
  }

  function makePdsOutbound(captured: Array<{ url: string; body: Record<string, unknown> }>): Outbound {
    return async (url, init) => {
      if (url === `${PDS_URL}/xrpc/com.atproto.repo.putRecord`) {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        captured.push({ url, body: parsed });
        return new Response(
          JSON.stringify({
            uri: `at://${parsed.repo}/${parsed.collection}/${parsed.rkey}`,
            cid: 'bafyreitestcid',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected outbound fetch in test: ${url}`);
    };
  }

  async function call(
    method: string,
    path: string,
    options: {
      body?: unknown;
      cookie?: string | null;
      origin?: string | null;
      outbound?: Outbound;
    } = {},
  ) {
    const headers = new Headers();
    if (options.cookie) headers.set('cookie', options.cookie);
    if (options.body !== undefined) headers.set('content-type', 'application/json');
    const origin = options.origin === undefined ? ORIGIN : options.origin;
    if (origin !== null && method !== 'GET') headers.set('origin', origin);
    const request = new Request(`${ORIGIN}${path}`, {
      method,
      headers,
      ...(options.body !== undefined && {
        body: typeof options.body === 'string' ? options.body : JSON.stringify(options.body),
      }),
    });
    const testEnv = { ...env, SESSION_SECRET, ATPROTO_OAUTH_JWK: clientJwkJson } as AdminEnv;
    const response = await handle(
      request,
      testEnv as unknown as Env,
      context(),
      {} as Cache,
      options.outbound,
    );
    const text = await response.text();
    return { response, body: (text ? JSON.parse(text) : null) as Record<string, unknown> };
  }

  beforeAll(async () => {
    const copy = copyWorkerProject('worker-author-meta-petitions-');
    root = copy.root;
    server = createTestHarness({ root: copy.workerRoot, workers: [{ configPath: './wrangler.jsonc' }] });
    await server.listen();
    clientJwkJson = await generateTestClientJwkJson();
  });

  beforeEach(async () => {
    await server.reset();
    const worker = server.getWorker<AdminEnv>();
    await worker.applyD1Migrations('DB');
    env = await worker.getEnv();
    db = env.DB as unknown as D1Database;
    await seedListing();
  });

  afterAll(async () => {
    await server?.close();
    rmSync(root, { recursive: true, force: true });
  });

  describe('/api/author-meta', () => {
    it('returns 401 when unauthenticated on PUT and 403 for non-maintainer member', async () => {
      const unauth = await call('PUT', '/api/author-meta', {
        body: { subjectUrl: SUBJECT_URL, tagline: 'Hello' },
      });
      expect(unauth.response.status).toBe(401);

      const memberCookie = await signIn({ did: MEMBER_DID, handle: 'member.example.com' });
      const forbidden = await call('PUT', '/api/author-meta', {
        cookie: memberCookie,
        body: { subjectUrl: SUBJECT_URL, tagline: 'Not allowed' },
      });
      expect(forbidden.response.status).toBe(403);
    });

    it('allows GitHub-verified repo owner to PUT (writes PDS + D1) and GET returns it while excluding suspended', async () => {
      const pdsCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
      const ownerCookie = await signIn({
        did: REPO_OWNER_DID,
        handle: 'repoowner.example.com',
        roles: ['maintainer'],
        githubLogin: 'ue-owner',
      });

      const putRes = await call('PUT', '/api/author-meta', {
        cookie: ownerCookie,
        body: {
          subjectUrl: 'https://www.github.com/UE-Owner/UE-Test-Plugin/',
          tagline: 'Fast Unreal plugin',
          docsUrl: 'https://docs.example.com/plugin',
          ueVersions: ['5.4', '5.5'],
        },
        outbound: makePdsOutbound(pdsCalls),
      });
      expect(putRes.response.status).toBe(200);
      expect(putRes.body.ok).toBe(true);
      expect(putRes.body.atUri).toBe(
        `at://${REPO_OWNER_DID}/org.awesomeunreal.authorMeta/${ITEM_ID}`,
      );
      expect(pdsCalls).toHaveLength(1);
      expect(pdsCalls[0].body.collection).toBe('org.awesomeunreal.authorMeta');

      const getRes = await call(
        'GET',
        `/api/author-meta?subjectUrl=${encodeURIComponent('https://github.com/UE-Owner/UE-Test-Plugin.git')}`,
      );
      expect(getRes.response.status).toBe(200);
      expect(getRes.body.ok).toBe(true);
      expect(getRes.body.authorMeta).toMatchObject({
        subjectUrl: SUBJECT_URL,
        authorDid: REPO_OWNER_DID,
        tagline: 'Fast Unreal plugin',
        docsUrl: 'https://docs.example.com/plugin',
        ueVersions: ['5.4', '5.5'],
      });

      // Suspending the author hides their override on public GET
      await db.prepare("UPDATE accounts SET status = 'suspended' WHERE did = ?").bind(REPO_OWNER_DID).run();
      const afterSuspend = await call(
        'GET',
        `/api/author-meta?subjectUrl=${encodeURIComponent(SUBJECT_URL)}`,
      );
      expect(afterSuspend.response.status).toBe(200);
      expect(afterSuspend.body).toEqual({ ok: true, authorMeta: null });
    });

    it('allows accepted item_maintainers co-maintainer to PUT /api/author-meta', async () => {
      const pdsCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
      const coCookie = await signIn({
        did: CO_MAINTAINER_DID,
        handle: 'comaintainer.example.com',
        roles: ['maintainer'],
        githubLogin: 'co-dev',
      });

      await db
        .prepare(
          'INSERT INTO item_maintainers (item_id, did, role, invited_by_did, accepted_at) VALUES (?, ?, ?, ?, ?)',
        )
        .bind(ITEM_ID, CO_MAINTAINER_DID, 'co_maintainer', REPO_OWNER_DID, new Date().toISOString())
        .run();

      const putRes = await call('PUT', '/api/author-meta', {
        cookie: coCookie,
        body: {
          subjectUrl: SUBJECT_URL,
          tagline: 'Updated by co-maintainer',
        },
        outbound: makePdsOutbound(pdsCalls),
      });
      expect(putRes.response.status).toBe(200);
      expect(putRes.body.ok).toBe(true);
      expect(pdsCalls).toHaveLength(1);
    });
  });

  describe('/api/petitions & /api/admin/petitions', () => {
    it('enforces 401, 400 validation, 201 create, and 409 duplicate pending on POST /api/petitions', async () => {
      const unauth = await call('POST', '/api/petitions', {
        body: { itemId: ITEM_ID, type: 'org_claim', githubOrgId: 'ue-org' },
      });
      expect(unauth.response.status).toBe(401);

      const memberCookie = await signIn({ did: MEMBER_DID, handle: 'member.example.com' });

      const invalidType = await call('POST', '/api/petitions', {
        cookie: memberCookie,
        body: { itemId: ITEM_ID, type: 'invalid_type' },
      });
      expect(invalidType.response.status).toBe(400);

      const missingOrg = await call('POST', '/api/petitions', {
        cookie: memberCookie,
        body: { itemId: ITEM_ID, type: 'org_claim' },
      });
      expect(missingOrg.response.status).toBe(400);

      const invalidRepoUrl = await call('POST', '/api/petitions', {
        cookie: memberCookie,
        body: { itemId: ITEM_ID, type: 'replacement_repo', replacementRepoUrl: 'not-a-url' },
      });
      expect(invalidRepoUrl.response.status).toBe(400);

      const created = await call('POST', '/api/petitions', {
        cookie: memberCookie,
        body: { itemId: ITEM_ID, type: 'org_claim', githubOrgId: 'ue-org' },
      });
      expect(created.response.status).toBe(201);
      expect(created.body.ok).toBe(true);
      expect(created.body.petition).toMatchObject({
        itemId: ITEM_ID,
        type: 'org_claim',
        githubOrgId: 'ue-org',
        requesterDid: MEMBER_DID,
        status: 'pending',
      });

      const dup = await call('POST', '/api/petitions', {
        cookie: memberCookie,
        body: { itemId: ITEM_ID, type: 'org_claim', githubOrgId: 'ue-org' },
      });
      expect(dup.response.status).toBe(409);

      const listOwn = await call('GET', '/api/petitions', { cookie: memberCookie });
      expect(listOwn.response.status).toBe(200);
      expect((listOwn.body.petitions as unknown[]).length).toBe(1);
    });

    it('enforces ops:petitions RBAC and approving org_claim grants item_maintainers + maintainer role for PUT /api/author-meta', async () => {
      const claimantCookie = await signIn({
        did: ORG_CLAIMANT_DID,
        handle: 'claimant.example.com',
        displayName: 'Org Claimant',
        githubLogin: 'org-claimant',
      });
      const memberCookie = await signIn({ did: MEMBER_DID, handle: 'member.example.com' });
      const editorCookie = await signIn({ did: EDITOR_DID, handle: 'editor.example.com', roles: ['editor'] });
      const opsModCookie = await signIn({
        did: OPS_MOD_DID,
        handle: 'opsmod.example.com',
        roles: ['ops'],
        opsScopes: ['mod'],
      });
      const opsPetitionsCookie = await signIn({
        did: OPS_PETITIONS_DID,
        handle: 'opspetitions.example.com',
        roles: ['ops'],
        opsScopes: ['petitions'],
      });
      const adminCookie = await signIn({ did: ADMIN_DID, handle: 'admin.example.com', roles: ['admin'] });

      const createRes = await call('POST', '/api/petitions', {
        cookie: claimantCookie,
        body: { itemId: ITEM_ID, type: 'org_claim', githubOrgId: 'ue-org' },
      });
      expect(createRes.response.status).toBe(201);
      const petitionId = (createRes.body.petition as { id: string }).id;

      // Non-ops/non-admin callers get 403
      for (const badCookie of [memberCookie, editorCookie, opsModCookie]) {
        const listDenied = await call('GET', '/api/admin/petitions', { cookie: badCookie });
        expect(listDenied.response.status).toBe(403);
        const resolveDenied = await call('POST', `/api/admin/petitions/${petitionId}/resolve`, {
          cookie: badCookie,
          body: { decision: 'approved' },
        });
        expect(resolveDenied.response.status).toBe(403);
      }

      // ops(petitions) and admin can list
      const opsList = await call('GET', '/api/admin/petitions', { cookie: opsPetitionsCookie });
      expect(opsList.response.status).toBe(200);
      expect((opsList.body.petitions as Array<Record<string, unknown>>)[0]).toMatchObject({
        id: petitionId,
        requesterHandle: 'claimant.example.com',
        requesterDisplayName: 'Org Claimant',
        requesterGitHubLogin: 'org-claimant',
      });

      const adminList = await call('GET', '/api/admin/petitions?status=pending', { cookie: adminCookie });
      expect(adminList.response.status).toBe(200);
      expect((adminList.body.petitions as unknown[]).length).toBe(1);

      // ops(petitions) approves org_claim
      const approveRes = await call('POST', `/api/admin/petitions/${petitionId}/resolve`, {
        cookie: opsPetitionsCookie,
        body: { decision: 'approved' },
      });
      expect(approveRes.response.status).toBe(200);
      expect(approveRes.body).toEqual({ ok: true, id: petitionId, status: 'approved' });

      // Audit log recorded
      const auditRow = await db
        .prepare("SELECT * FROM admin_actions WHERE target_id = ? AND action = 'resolve_petition'")
        .bind(petitionId)
        .first<Record<string, unknown>>();
      expect(auditRow).not.toBeNull();
      expect(auditRow?.actor_did).toBe(OPS_PETITIONS_DID);

      // Requester can now PUT /api/author-meta!
      const pdsCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
      const putAfterApproval = await call('PUT', '/api/author-meta', {
        cookie: claimantCookie,
        body: { subjectUrl: SUBJECT_URL, tagline: 'Claimed by org owner' },
        outbound: makePdsOutbound(pdsCalls),
      });
      expect(putAfterApproval.response.status).toBe(200);
      expect(putAfterApproval.body.ok).toBe(true);
      expect(pdsCalls).toHaveLength(1);
    });
  });
});
