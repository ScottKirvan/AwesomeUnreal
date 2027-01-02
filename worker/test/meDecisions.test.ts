import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { D1Database } from '@cloudflare/workers-types';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestHarness, type TestHarness } from 'wrangler';
import { PERMISSION_DECISIONS, type PermissionDecisions } from '../../app/src/lib/permissionDecisions.js';
import { generateDpopKeyPair } from '../src/auth/atprotoOAuth.js';
import { permissionDecisions } from '../src/auth/meDecisions.js';
import type { AuthEnv } from '../src/auth/routes.js';
import {
  buildSessionCookie,
  createOAuthSession,
  signSessionToken,
  upsertAccount,
} from '../src/auth/session.js';
import { handle } from '../src/index.js';
import type { OpsScope, Role } from '../src/permissions.js';
import { d1Baseline } from './freshState.js';
import { copyWorkerProject } from './workerProject.js';

const ORIGIN = 'https://awesomeunreal.scottkirvan.com';
const SESSION_SECRET = 'test-session-secret-for-me-decisions';
const GRANTER_DID = 'did:plc:me-granter';

// The app's tests and e2e mocks read these answers, so the app is only ever tested against
// what the Worker really says. Rewrite with UPDATE_ME_FIXTURES=1 after a deliberate change.
const FIXTURE_FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/me-responses.json');

interface Account {
  roles?: Role[];
  opsScopes?: OpsScope[];
  suspended?: boolean;
}

const NONE: PermissionDecisions = {
  'editor:curate': false,
  'mod:suspend_did': false,
  'ops:petitions': false,
  'admin:manage_roles': false,
  'owner:manage_admins': false,
  'feed:create': false,
  'webhook:manage': false,
  staff: false,
};
const CURATES = { 'editor:curate': true, 'feed:create': true, 'webhook:manage': true, staff: true };
const MODERATES = { 'mod:suspend_did': true, 'feed:create': true, 'webhook:manage': true, staff: true };
const ALL = Object.fromEntries(PERMISSION_DECISIONS.map((name) => [name, true])) as PermissionDecisions;

const ACCOUNTS: Record<string, { account: Account; can: PermissionDecisions }> = {
  member: { account: {}, can: NONE },
  maintainer: { account: { roles: ['maintainer'] }, can: NONE },
  editor: { account: { roles: ['editor'] }, can: { ...NONE, ...CURATES } },
  mod: { account: { roles: ['mod'] }, can: { ...NONE, ...MODERATES } },
  'ops-petitions': { account: { roles: ['ops'], opsScopes: ['petitions'] }, can: { ...NONE, 'ops:petitions': true, staff: true } },
  'ops-backend': { account: { roles: ['ops'], opsScopes: ['backend'] }, can: NONE },
  'ops-reports': { account: { roles: ['ops'], opsScopes: ['reports'] }, can: NONE },
  'ops-mod': { account: { roles: ['ops'], opsScopes: ['mod'] }, can: { ...NONE, ...MODERATES } },
  'ops-edit': { account: { roles: ['ops'], opsScopes: ['edit'] }, can: { ...NONE, ...CURATES } },
  'ops-user_edit': { account: { roles: ['ops'], opsScopes: ['user_edit'] }, can: NONE },
  'ops-data_mgmt': { account: { roles: ['ops'], opsScopes: ['data_mgmt'] }, can: NONE },
  admin: { account: { roles: ['admin'] }, can: { ...ALL, 'owner:manage_admins': false } },
  owner: { account: { roles: ['owner'] }, can: ALL },
};

function context(): ExecutionContext {
  return { waitUntil: () => {}, passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext;
}

describe('given GET /api/me, then it reports the Worker’s own permission decisions', () => {
  let root: string;
  let server: TestHarness;
  let env: AuthEnv;
  let db: D1Database;
  let restoreDb: () => Promise<void>;

  async function signIn(name: string, account: Account): Promise<string> {
    const did = `did:plc:me-${name}`;
    const now = '2026-12-01T00:00:00.000Z';
    await upsertAccount(env.DB, did, now, `${name}.example.com`);
    for (const role of account.roles ?? []) {
      await db
        .prepare('INSERT INTO role_grants (did, role, granted_by_did, granted_at) VALUES (?, ?, ?, ?)')
        .bind(did, role, GRANTER_DID, now)
        .run();
    }
    for (const scope of account.opsScopes ?? []) {
      await db
        .prepare('INSERT INTO ops_scopes (did, scope, granted_by_did, granted_at) VALUES (?, ?, ?, ?)')
        .bind(did, scope, GRANTER_DID, now)
        .run();
    }
    if (account.suspended) {
      await db.prepare("UPDATE accounts SET status = 'suspended' WHERE did = ?").bind(did).run();
    }
    const sessionId = crypto.randomUUID();
    await createOAuthSession(env.DB, {
      sessionId,
      did,
      handle: `${name}.example.com`,
      pdsUrl: 'https://pds.example.com',
      issuer: 'https://auth.example.com',
      accessToken: 'access-token',
      refreshToken: 'refresh-token',
      dpopJwkJson: (await generateDpopKeyPair()).privateJwkJson,
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    });
    return buildSessionCookie(await signSessionToken(sessionId, SESSION_SECRET), ORIGIN).split(';')[0];
  }

  async function me(cookie?: string): Promise<Record<string, unknown>> {
    const headers = new Headers();
    if (cookie) headers.set('cookie', cookie);
    const response = await handle(
      new Request(`${ORIGIN}/api/me`, { headers }),
      { ...env, SESSION_SECRET } as unknown as Env,
      context(),
      {} as Cache,
    );
    expect(response.status).toBe(200);
    return (await response.json()) as Record<string, unknown>;
  }

  beforeAll(async () => {
    const copy = copyWorkerProject('worker-me-decisions-');
    root = copy.root;
    server = createTestHarness({ root: copy.workerRoot, workers: [{ configPath: './wrangler.jsonc' }] });
    await server.listen();
    const worker = server.getWorker<AuthEnv>();
    await worker.applyD1Migrations('DB');
    env = await worker.getEnv();
    db = env.DB as unknown as D1Database;
    restoreDb = await d1Baseline(db);
  });

  beforeEach(async () => {
    await restoreDb();
  });

  afterAll(async () => {
    await server?.close();
    if (root) rmSync(root, { recursive: true, force: true });
  });

  for (const [name, { account, can }] of Object.entries(ACCOUNTS)) {
    it(`when signed in as ${name}, then user.can holds exactly the expected decisions and roles stay for display`, async () => {
      const body = await me(await signIn(name, account));
      expect(body.authenticated).toBe(true);
      const user = body.user as Record<string, unknown>;
      expect(user.can).toEqual(can);
      expect(Object.keys(user.can as object)).toEqual([...PERMISSION_DECISIONS]);
      expect(user.roles).toEqual(account.roles ?? []);
      expect(user).not.toHaveProperty('opsScopes');
    });
  }

  for (const role of ['editor', 'admin'] as const) {
    it(`when the account is a suspended ${role}, then the answer is the signed-out one, with no decisions`, async () => {
      expect(await me(await signIn(`suspended-${role}`, { roles: [role], suspended: true }))).toEqual({
        authenticated: false,
        user: null,
      });
    });
  }

  it('when signed out, then the answer stays { authenticated: false, user: null }', async () => {
    expect(await me()).toEqual({ authenticated: false, user: null });
  });

  it('when the app’s fixture is compared with every account’s real answer, then they match', async () => {
    const answers: Record<string, unknown> = { 'signed-out': await me() };
    for (const [name, { account }] of Object.entries(ACCOUNTS)) answers[name] = await me(await signIn(name, account));
    const rendered = `${JSON.stringify(answers, null, 2)}\n`;
    if (process.env.UPDATE_ME_FIXTURES === '1') writeFileSync(FIXTURE_FILE, rendered);
    expect(readFileSync(FIXTURE_FILE, 'utf8').replace(/\r\n/g, '\n')).toBe(rendered);
  });
});

describe('given a suspended subject, then every decision is false', () => {
  for (const role of ['editor', 'mod', 'admin', 'owner'] as const) {
    it(`when the subject is a suspended ${role}`, () => {
      expect(permissionDecisions({ did: `did:plc:s-${role}`, status: 'suspended', roles: [role] })).toEqual(NONE);
    });
  }

  it('when there is no subject (no accounts row), then every decision is false', () => {
    expect(permissionDecisions(null)).toEqual(NONE);
  });
});
