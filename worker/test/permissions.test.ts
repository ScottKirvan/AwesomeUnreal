import { describe, expect, it } from 'vitest';
import {
  can,
  evaluatePermission,
  type Action,
  type OpsScope,
  type Subject,
} from '../src/permissions.js';

const MEMBER_DID = 'did:plc:member123';
const OTHER_DID = 'did:plc:other456';

function member(overrides: Partial<Subject> = {}): Subject {
  return {
    did: MEMBER_DID,
    status: 'active',
    ...overrides,
  };
}

function maintainer(overrides: Partial<Subject> = {}): Subject {
  return member({
    roles: ['maintainer'],
    githubLink: { githubUserId: '1001', githubLogin: 'ue-dev' },
    ...overrides,
  });
}

describe('Permissions engine — 6-step evaluation order', () => {
  it('Step 1: allows public_read and anon_suggestion even for anonymous or suspended subjects', () => {
    const suspendedAdmin = member({
      status: 'suspended',
      roles: ['admin', 'owner'],
    });

    for (const subject of [null, undefined, {}, suspendedAdmin]) {
      expect(evaluatePermission(subject, 'public:read')).toEqual({
        allowed: true,
        step: 1,
        reason: 'public_action',
      });
      expect(evaluatePermission(subject, 'anon:suggestion')).toEqual({
        allowed: true,
        step: 1,
        reason: 'public_action',
      });
    }
  });

  it('Step 2: denies anonymous and suspended subjects before checking cohorts, githubLink, roles, or tiers', () => {
    expect(evaluatePermission(null, 'member:atproto_write')).toEqual({
      allowed: false,
      step: 2,
      reason: 'anonymous_subject',
    });

    expect(evaluatePermission({ did: '   ' }, 'cohort:alpha')).toEqual({
      allowed: false,
      step: 2,
      reason: 'anonymous_subject',
    });

    const suspendedFullPower = member({
      status: 'suspended',
      cohorts: ['alpha', 'beta', 'staff'],
      githubLink: { githubUserId: '1001' },
      roles: ['owner', 'admin', 'maintainer'],
      entitlement: { tierId: 'tier_2', status: 'active' },
    });

    expect(evaluatePermission(suspendedFullPower, 'member:atproto_write')).toEqual({
      allowed: false,
      step: 2,
      reason: 'account_suspended',
    });
    expect(evaluatePermission(suspendedFullPower, 'cohort:alpha')).toEqual({
      allowed: false,
      step: 2,
      reason: 'account_suspended',
    });
    expect(evaluatePermission(suspendedFullPower, 'maintainer:create_item')).toEqual({
      allowed: false,
      step: 2,
      reason: 'account_suspended',
    });
    expect(evaluatePermission(suspendedFullPower, 'owner:billing_org')).toEqual({
      allowed: false,
      step: 2,
      reason: 'account_suspended',
    });
    expect(evaluatePermission(suspendedFullPower, 'member:tier_2_cosmetics')).toEqual({
      allowed: false,
      step: 2,
      reason: 'account_suspended',
    });
  });

  it('Step 3: denies missing cohort before checking later steps', () => {
    expect(evaluatePermission(member(), 'cohort:alpha')).toEqual({
      allowed: false,
      step: 3,
      reason: 'missing_cohort:alpha',
    });
    expect(evaluatePermission(member({ cohorts: ['alpha'] }), 'cohort:beta')).toEqual({
      allowed: false,
      step: 3,
      reason: 'missing_cohort:beta',
    });
  });

  it('Step 4: denies missing or empty githubLink before checking maintainer role or tier', () => {
    const unlinkedMaintainer = member({
      roles: ['maintainer'],
      entitlement: { tierId: 'tier_2', status: 'active' },
    });
    expect(evaluatePermission(unlinkedMaintainer, 'maintainer:tier_1_tooling')).toEqual({
      allowed: false,
      step: 4,
      reason: 'missing_github_link',
    });

    const blankLinkMaintainer = member({
      roles: ['maintainer'],
      githubLink: { githubUserId: '   ' },
    });
    expect(evaluatePermission(blankLinkMaintainer, 'maintainer:create_item')).toEqual({
      allowed: false,
      step: 4,
      reason: 'missing_github_link',
    });
  });

  it('Step 5: denies missing role/scope/ownership before checking tier', () => {
    const linkedMemberNoMaintainerRole = member({
      githubLink: { githubUserId: '1001' },
      entitlement: { tierId: 'free', status: 'active' },
    });
    expect(evaluatePermission(linkedMemberNoMaintainerRole, 'maintainer:tier_1_tooling')).toEqual({
      allowed: false,
      step: 5,
      reason: 'insufficient_authority',
    });
  });

  it('Step 6: denies missing or inactive tier entitlement when steps 1-5 pass', () => {
    expect(evaluatePermission(maintainer(), 'maintainer:tier_1_tooling')).toEqual({
      allowed: false,
      step: 6,
      reason: 'missing_tier:tier_1',
    });
    expect(
      evaluatePermission(
        member({ entitlement: { tierId: 'tier_1', status: 'past_due' } }),
        'member:tier_1_conveniences',
      ),
    ).toEqual({
      allowed: false,
      step: 6,
      reason: 'missing_tier:tier_1',
    });
  });
});

describe('Permissions engine — Roles, ops_scopes, and item_maintainers', () => {
  it('supports every ops_scope strictly under deny-by-default', () => {
    const bareOps = member({ roles: ['ops'] });
    const scopedActions: Array<[OpsScope, Action]> = [
      ['petitions', 'ops:petitions'],
      ['backend', 'ops:backend'],
      ['reports', 'ops:reports'],
      ['mod', 'mod:appview'],
      ['edit', 'editor:curate'],
      ['user_edit', 'ops:user_edit'],
      ['data_mgmt', 'ops:data_mgmt'],
    ];

    for (const [, action] of scopedActions) {
      expect(can(bareOps, action)).toBe(false);
    }

    for (const [scope, allowedAction] of scopedActions) {
      const scopedOps = member({ roles: ['ops'], opsScopes: [scope] });
      for (const [, action] of scopedActions) {
        expect(can(scopedOps, action)).toBe(action === allowedAction);
      }
    }

    // Having opsScopes without the 'ops' role grants nothing.
    const scopesWithoutOpsRole = member({ opsScopes: ['mod', 'edit', 'petitions'] });
    expect(can(scopesWithoutOpsRole, 'mod:appview')).toBe(false);
    expect(can(scopesWithoutOpsRole, 'editor:curate')).toBe(false);
    expect(can(scopesWithoutOpsRole, 'ops:petitions')).toBe(false);
  });

  it('keeps mod and editor roles strictly separated', () => {
    const modUser = member({ roles: ['mod'] });
    const editorUser = member({ roles: ['editor'] });

    expect(can(modUser, 'mod:appview')).toBe(true);
    expect(can(modUser, 'editor:curate')).toBe(false);
    expect(can(modUser, 'ops:petitions')).toBe(false);

    expect(can(editorUser, 'editor:curate')).toBe(true);
    expect(can(editorUser, 'mod:appview')).toBe(false);
    expect(can(editorUser, 'ops:backend')).toBe(false);
  });

  it('enforces admin vs owner boundaries', () => {
    const adminUser = member({ roles: ['admin'] });
    const ownerUser = member({ roles: ['owner'] });

    expect(can(adminUser, 'admin:manage_roles')).toBe(true);
    expect(can(adminUser, 'mod:appview')).toBe(true);
    expect(can(adminUser, 'editor:curate')).toBe(true);
    expect(can(adminUser, 'ops:petitions')).toBe(true);
    expect(can(adminUser, 'ops:data_mgmt')).toBe(true);
    expect(can(adminUser, 'owner:manage_admins')).toBe(false);
    expect(can(adminUser, 'owner:billing_org')).toBe(false);
    expect(can(adminUser, 'owner:break_glass_transfer')).toBe(false);

    expect(can(ownerUser, 'admin:manage_roles')).toBe(true);
    expect(can(ownerUser, 'owner:manage_admins')).toBe(true);
    expect(can(ownerUser, 'owner:billing_org')).toBe(true);
    expect(can(ownerUser, 'owner:break_glass_transfer')).toBe(true);
  });

  it('enforces item_maintainers owner vs co_maintainer and acceptedAt', () => {
    const itemOwner = maintainer();
    const resource = {
      itemId: 'item-1',
      maintainers: [
        { did: MEMBER_DID, role: 'owner' as const },
        { did: OTHER_DID, role: 'co_maintainer' as const, acceptedAt: '2026-01-01T00:00:00Z' },
        { did: 'did:plc:pending', role: 'co_maintainer' as const, acceptedAt: null },
      ],
    };

    expect(can(itemOwner, 'maintainer:edit_item', resource)).toBe(true);
    expect(can(itemOwner, 'maintainer:invite_co_maintainer', resource)).toBe(true);

    const coMaintainer = maintainer({ did: OTHER_DID });
    expect(can(coMaintainer, 'maintainer:edit_item', resource)).toBe(true);
    expect(can(coMaintainer, 'maintainer:invite_co_maintainer', resource)).toBe(false);

    const pendingCoMaintainer = maintainer({ did: 'did:plc:pending' });
    expect(can(pendingCoMaintainer, 'maintainer:edit_item', resource)).toBe(false);

    const outsider = maintainer({ did: 'did:plc:outsider' });
    expect(can(outsider, 'maintainer:edit_item', resource)).toBe(false);
  });
});

describe('Permissions engine — Acceptance (given/when/then)', () => {
  it('given a member with only the staff cohort flag, when checking privileged actions, then staff carries zero permissions', () => {
    const staffOnly = member({
      cohorts: ['staff'],
      githubLink: { githubUserId: '1001' },
    });

    expect(can(staffOnly, 'member:atproto_write')).toBe(true);
    expect(can(staffOnly, 'cohort:alpha')).toBe(false);
    expect(can(staffOnly, 'cohort:beta')).toBe(false);
    expect(can(staffOnly, 'maintainer:create_item')).toBe(false);
    expect(can(staffOnly, 'mod:appview')).toBe(false);
    expect(can(staffOnly, 'editor:curate')).toBe(false);
    expect(can(staffOnly, 'ops:petitions')).toBe(false);
    expect(can(staffOnly, 'admin:manage_roles')).toBe(false);
    expect(can(staffOnly, 'owner:billing_org')).toBe(false);
    expect(can(staffOnly, 'member:tier_1_conveniences')).toBe(false);
  });

  it('given a maintainer who unlinks GitHub, when attempting maintainer actions, then maintainer capabilities are denied while member atproto writes remain allowed', () => {
    const unlinked = maintainer({ githubLink: null });

    expect(can(unlinked, 'member:atproto_write')).toBe(true);
    expect(can(unlinked, 'maintainer:create_item')).toBe(false);
    expect(can(unlinked, 'maintainer:edit_item', {
      itemId: 'item-1',
      maintainers: [{ did: MEMBER_DID, role: 'owner' }],
    })).toBe(false);
    expect(can(unlinked, 'maintainer:claim_org_item', { isGitHubOrgAdmin: true })).toBe(false);
  });

  it('given a maintainer claiming a GitHub Org item, when they are an org admin vs non-admin, then automated claim is allowed only for org admins', () => {
    const m = maintainer();

    expect(can(m, 'maintainer:claim_org_item', { isGitHubOrgAdmin: true })).toBe(true);
    expect(can(m, 'maintainer:claim_org_item', { isGitHubOrgAdmin: false })).toBe(false);
    expect(can(m, 'maintainer:claim_org_item')).toBe(false);
  });

  it('given a member with active tier_2 entitlement, when checking tier_1 and tier_2 features, then tier_2 inherits all tier_1 capabilities', () => {
    const tier1Member = member({
      entitlement: { tierId: 'tier_1', status: 'active' },
    });
    const tier2Member = member({
      entitlement: { tierId: 'tier_2', status: 'active' },
    });
    const canceledTier2 = member({
      entitlement: { tierId: 'tier_2', status: 'canceled' },
    });

    expect(can(tier1Member, 'member:tier_1_conveniences')).toBe(true);
    expect(can(tier1Member, 'member:tier_2_cosmetics')).toBe(false);

    expect(can(tier2Member, 'member:tier_1_conveniences')).toBe(true);
    expect(can(tier2Member, 'member:tier_2_cosmetics')).toBe(true);

    expect(can(canceledTier2, 'member:tier_1_conveniences')).toBe(false);
    expect(can(canceledTier2, 'member:tier_2_cosmetics')).toBe(false);
  });

  it('given a user with stacked editor and maintainer roles plus tier_1, when curating or managing their own listing, then both orthogonal capabilities succeed', () => {
    const stacked = maintainer({
      roles: ['editor', 'maintainer'],
      entitlement: { tierId: 'tier_1', status: 'active' },
    });
    const ownedItem = {
      itemId: 'item-42',
      maintainers: [{ did: MEMBER_DID, role: 'owner' as const }],
    };

    expect(can(stacked, 'editor:curate')).toBe(true);
    expect(can(stacked, 'maintainer:edit_item', ownedItem)).toBe(true);
    expect(can(stacked, 'maintainer:tier_1_tooling', ownedItem)).toBe(true);
    expect(can(stacked, 'mod:appview')).toBe(false);
  });

  it('given a did:web member in alpha cohort, when accessing alpha vs beta features, then only alpha is allowed', () => {
    const alphaWebMember = member({
      did: 'did:web:example.com',
      cohorts: ['alpha'],
    });

    expect(can(alphaWebMember, 'member:atproto_write')).toBe(true);
    expect(can(alphaWebMember, 'cohort:alpha')).toBe(true);
    expect(can(alphaWebMember, 'cohort:beta')).toBe(false);
  });
});
