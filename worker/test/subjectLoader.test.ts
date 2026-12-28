import { rmSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestHarness, type TestHarness } from 'wrangler';
import { loadItemMaintainers, loadSubject } from '../src/auth/subject.js';
import { can } from '../src/permissions.js';
import { copyWorkerProject } from './workerProject.js';

const NOW = '2026-12-28T00:00:00Z';

describe('Subject loader and permissions integration against local D1', () => {
  let root: string;
  let workerRoot: string;
  let server: TestHarness;
  let db: D1Database;

  async function run(sql: string, ...params: unknown[]): Promise<void> {
    await db.prepare(sql).bind(...params).run();
  }

  async function insertAccount(did: string, status: 'active' | 'suspended' = 'active'): Promise<void> {
    await run(`INSERT INTO accounts (did, status, created_at) VALUES (?, ?, ?)`, did, status, NOW);
  }

  beforeAll(async () => {
    ({ root, workerRoot } = copyWorkerProject('worker-subject-loader-'));
    server = createTestHarness({ root: workerRoot, workers: [{ configPath: './wrangler.jsonc' }] });
    await server.listen();
  });

  beforeEach(async () => {
    const worker = server.getWorker<{ DB: D1Database }>();
    await worker.applyD1Migrations('DB');
    db = (await worker.getEnv()).DB;
  });

  afterEach(async () => {
    await server.reset();
  });

  afterAll(async () => {
    await server?.close();
    rmSync(root, { recursive: true, force: true });
  });

  describe('unit behavior', () => {
    it('returns null when no accounts row exists or did is blank', async () => {
      expect(await loadSubject(db, 'did:plc:missing')).toBeNull();
      expect(await loadSubject(db, '   ')).toBeNull();
    });

    it('loads a bare active account with empty collections and null link/entitlement', async () => {
      await insertAccount('did:plc:member1');

      expect(await loadSubject(db, 'did:plc:member1')).toEqual({
        did: 'did:plc:member1',
        status: 'active',
        cohorts: [],
        githubLink: null,
        roles: [],
        opsScopes: [],
        entitlement: null,
      });
    });

    it('loads cohorts, github_links, role_grants, ops_scopes, and entitlements for a DID', async () => {
      const did = 'did:plc:full';
      await insertAccount(did, 'active');
      await run(`INSERT INTO cohorts (did, flag, added_at) VALUES (?, 'beta', ?), (?, 'alpha', ?)`, did, NOW, did, NOW);
      await run(
        `INSERT INTO github_links (author_did, github_user_id, github_login, verified_at) VALUES (?, '4242', 'ue-dev', ?)`,
        did,
        NOW,
      );
      await run(
        `INSERT INTO role_grants (did, role, granted_by_did, granted_at) VALUES (?, 'ops', 'did:plc:admin', ?), (?, 'maintainer', 'did:plc:admin', ?)`,
        did,
        NOW,
        did,
        NOW,
      );
      await run(
        `INSERT INTO ops_scopes (did, scope, granted_by_did, granted_at) VALUES (?, 'petitions', 'did:plc:admin', ?), (?, 'backend', 'did:plc:admin', ?)`,
        did,
        NOW,
        did,
        NOW,
      );
      await run(
        `INSERT INTO entitlements (did, tier_id, status, expires_at, source) VALUES (?, 'tier_1', 'active', '2027-01-01T00:00:00Z', 'stripe')`,
        did,
      );

      expect(await loadSubject(db, did)).toEqual({
        did,
        status: 'active',
        cohorts: ['alpha', 'beta'],
        githubLink: {
          githubUserId: '4242',
          githubLogin: 'ue-dev',
          verifiedAt: NOW,
        },
        roles: ['maintainer', 'ops'],
        opsScopes: ['backend', 'petitions'],
        entitlement: {
          tierId: 'tier_1',
          status: 'active',
          expiresAt: '2027-01-01T00:00:00Z',
          source: 'stripe',
        },
      });
    });

    it('loads item_maintainers for an item including accepted and pending entries', async () => {
      expect(await loadItemMaintainers(db, 'item-missing')).toEqual([]);
      expect(await loadItemMaintainers(db, '  ')).toEqual([]);

      await run(
        `INSERT INTO item_maintainers (item_id, did, role, invited_by_did, accepted_at) VALUES
         ('item-1', 'did:plc:owner1', 'owner', NULL, ?),
         ('item-1', 'did:plc:co1', 'co_maintainer', 'did:plc:owner1', ?),
         ('item-1', 'did:plc:pending', 'co_maintainer', 'did:plc:owner1', NULL),
         ('item-2', 'did:plc:other', 'owner', NULL, ?)`,
        NOW,
        NOW,
        NOW,
      );

      expect(await loadItemMaintainers(db, 'item-1')).toEqual([
        { did: 'did:plc:co1', role: 'co_maintainer', acceptedAt: NOW },
        { did: 'did:plc:owner1', role: 'owner', acceptedAt: NOW },
        { did: 'did:plc:pending', role: 'co_maintainer', acceptedAt: null },
      ]);
    });
  });

  describe('acceptance: given D1 state, when evaluated with can()', () => {
    it('given an active account with no grants, then only member and public actions are allowed', async () => {
      await insertAccount('did:plc:member1');
      const subject = await loadSubject(db, 'did:plc:member1');

      expect(can(subject, 'public:read')).toBe(true);
      expect(can(subject, 'member:atproto_write')).toBe(true);
      expect(can(subject, 'cohort:alpha')).toBe(false);
      expect(can(subject, 'maintainer:create_item')).toBe(false);
      expect(can(subject, 'member:tier_1_conveniences')).toBe(false);
    });

    it('given a suspended account with admin/owner, github_links, cohorts, and tier_2, then all authenticated actions are denied', async () => {
      const did = 'did:plc:suspended';
      await insertAccount(did, 'suspended');
      await run(`INSERT INTO cohorts (did, flag, added_at) VALUES (?, 'alpha', ?)`, did, NOW);
      await run(
        `INSERT INTO github_links (author_did, github_user_id, github_login, verified_at) VALUES (?, '999', 'susp', ?)`,
        did,
        NOW,
      );
      await run(
        `INSERT INTO role_grants (did, role, granted_by_did, granted_at) VALUES (?, 'owner', 'did:plc:root', ?)`,
        did,
        NOW,
      );
      await run(
        `INSERT INTO entitlements (did, tier_id, status, expires_at, source) VALUES (?, 'tier_2', 'active', NULL, 'comp')`,
        did,
      );

      const subject = await loadSubject(db, did);
      expect(can(subject, 'public:read')).toBe(true);
      expect(can(subject, 'member:atproto_write')).toBe(false);
      expect(can(subject, 'cohort:alpha')).toBe(false);
      expect(can(subject, 'maintainer:create_item')).toBe(false);
      expect(can(subject, 'admin:manage_roles')).toBe(false);
      expect(can(subject, 'member:tier_2_cosmetics')).toBe(false);
    });

    it('given cohorts alpha and staff, then alpha unlocks cohort:alpha while staff grants zero permissions', async () => {
      await insertAccount('did:plc:alpha');
      await run(`INSERT INTO cohorts (did, flag, added_at) VALUES ('did:plc:alpha', 'alpha', ?)`, NOW);
      await insertAccount('did:plc:staff');
      await run(`INSERT INTO cohorts (did, flag, added_at) VALUES ('did:plc:staff', 'staff', ?)`, NOW);

      const alphaSubject = await loadSubject(db, 'did:plc:alpha');
      const staffSubject = await loadSubject(db, 'did:plc:staff');

      expect(can(alphaSubject, 'cohort:alpha')).toBe(true);
      expect(can(alphaSubject, 'cohort:beta')).toBe(false);

      expect(can(staffSubject, 'cohort:alpha')).toBe(false);
      expect(can(staffSubject, 'mod:appview')).toBe(false);
      expect(can(staffSubject, 'editor:curate')).toBe(false);
    });

    it('given a maintainer role, then github_links is required to create items', async () => {
      await insertAccount('did:plc:unlinked');
      await run(
        `INSERT INTO role_grants (did, role, granted_by_did, granted_at) VALUES ('did:plc:unlinked', 'maintainer', 'did:plc:admin', ?)`,
        NOW,
      );

      const unlinked = await loadSubject(db, 'did:plc:unlinked');
      expect(can(unlinked, 'maintainer:create_item')).toBe(false);

      await run(
        `INSERT INTO github_links (author_did, github_user_id, github_login, verified_at) VALUES ('did:plc:unlinked', '100', 'linked', ?)`,
        NOW,
      );
      const linked = await loadSubject(db, 'did:plc:unlinked');
      expect(can(linked, 'maintainer:create_item')).toBe(true);
    });

    it('given item_maintainers rows, then accepted owner/co_maintainer are allowed while pending invites are denied', async () => {
      for (const did of ['did:plc:owner', 'did:plc:co', 'did:plc:pending']) {
        await insertAccount(did);
        await run(
          `INSERT INTO role_grants (did, role, granted_by_did, granted_at) VALUES (?, 'maintainer', 'did:plc:admin', ?)`,
          did,
          NOW,
        );
        await run(
          `INSERT INTO github_links (author_did, github_user_id, github_login, verified_at) VALUES (?, ?, ?, ?)`,
          did,
          `gh-${did}`,
          did,
          NOW,
        );
      }
      await run(
        `INSERT INTO item_maintainers (item_id, did, role, invited_by_did, accepted_at) VALUES
         ('item-1', 'did:plc:owner', 'owner', NULL, ?),
         ('item-1', 'did:plc:co', 'co_maintainer', 'did:plc:owner', ?),
         ('item-1', 'did:plc:pending', 'co_maintainer', 'did:plc:owner', NULL)`,
        NOW,
        NOW,
      );

      const maintainers = await loadItemMaintainers(db, 'item-1');
      const resource = { itemId: 'item-1', maintainers };

      const owner = await loadSubject(db, 'did:plc:owner');
      const co = await loadSubject(db, 'did:plc:co');
      const pending = await loadSubject(db, 'did:plc:pending');

      expect(can(owner, 'maintainer:edit_item', resource)).toBe(true);
      expect(can(owner, 'maintainer:invite_co_maintainer', resource)).toBe(true);

      expect(can(co, 'maintainer:edit_item', resource)).toBe(true);
      expect(can(co, 'maintainer:invite_co_maintainer', resource)).toBe(false);

      expect(can(pending, 'maintainer:edit_item', resource)).toBe(false);
    });

    it('given ops role with ops_scopes and admin role, then scoped ops and admin bypass behave as specified', async () => {
      await insertAccount('did:plc:ops1');
      await run(`INSERT INTO role_grants (did, role, granted_by_did, granted_at) VALUES ('did:plc:ops1', 'ops', 'did:plc:admin', ?)`, NOW);
      await run(
        `INSERT INTO ops_scopes (did, scope, granted_by_did, granted_at) VALUES
         ('did:plc:ops1', 'petitions', 'did:plc:admin', ?),
         ('did:plc:ops1', 'mod', 'did:plc:admin', ?)`,
        NOW,
        NOW,
      );

      await insertAccount('did:plc:admin1');
      await run(`INSERT INTO role_grants (did, role, granted_by_did, granted_at) VALUES ('did:plc:admin1', 'admin', 'did:plc:owner', ?)`, NOW);

      const opsSubject = await loadSubject(db, 'did:plc:ops1');
      expect(can(opsSubject, 'ops:petitions')).toBe(true);
      expect(can(opsSubject, 'mod:appview')).toBe(true);
      expect(can(opsSubject, 'ops:backend')).toBe(false);
      expect(can(opsSubject, 'editor:curate')).toBe(false);

      const adminSubject = await loadSubject(db, 'did:plc:admin1');
      expect(can(adminSubject, 'admin:manage_roles')).toBe(true);
      expect(can(adminSubject, 'ops:backend')).toBe(true);
      expect(can(adminSubject, 'editor:curate')).toBe(true);
      expect(can(adminSubject, 'owner:manage_admins')).toBe(false);
    });

    it('given entitlements, then active tier_1/tier_2 unlock paid features while past_due/canceled are denied', async () => {
      await insertAccount('did:plc:t1');
      await run(
        `INSERT INTO role_grants (did, role, granted_by_did, granted_at) VALUES ('did:plc:t1', 'maintainer', 'did:plc:admin', ?)`,
        NOW,
      );
      await run(
        `INSERT INTO github_links (author_did, github_user_id, github_login, verified_at) VALUES ('did:plc:t1', '501', 't1', ?)`,
        NOW,
      );
      await run(
        `INSERT INTO item_maintainers (item_id, did, role, invited_by_did, accepted_at) VALUES ('item-9', 'did:plc:t1', 'owner', NULL, ?)`,
        NOW,
      );
      await run(`INSERT INTO entitlements (did, tier_id, status, expires_at, source) VALUES ('did:plc:t1', 'tier_1', 'active', NULL, 'stripe')`);

      await insertAccount('did:plc:t2_past');
      await run(
        `INSERT INTO entitlements (did, tier_id, status, expires_at, source) VALUES ('did:plc:t2_past', 'tier_2', 'past_due', NULL, 'stripe')`,
      );

      await insertAccount('did:plc:t2_active');
      await run(
        `INSERT INTO entitlements (did, tier_id, status, expires_at, source) VALUES ('did:plc:t2_active', 'tier_2', 'active', NULL, 'stripe')`,
      );

      const t1 = await loadSubject(db, 'did:plc:t1');
      const maintainers = await loadItemMaintainers(db, 'item-9');
      expect(can(t1, 'member:tier_1_conveniences')).toBe(true);
      expect(can(t1, 'maintainer:tier_1_tooling', { itemId: 'item-9', maintainers })).toBe(true);
      expect(can(t1, 'member:tier_2_cosmetics')).toBe(false);

      const t2Past = await loadSubject(db, 'did:plc:t2_past');
      expect(can(t2Past, 'member:tier_1_conveniences')).toBe(false);
      expect(can(t2Past, 'member:tier_2_cosmetics')).toBe(false);

      const t2Active = await loadSubject(db, 'did:plc:t2_active');
      expect(can(t2Active, 'member:tier_1_conveniences')).toBe(true);
      expect(can(t2Active, 'member:tier_2_cosmetics')).toBe(true);
    });
  });
});
