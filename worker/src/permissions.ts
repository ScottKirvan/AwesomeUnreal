export type AccountStatus = 'active' | 'suspended';

export type CohortFlag = 'alpha' | 'beta' | 'staff';

export type Role = 'member' | 'maintainer' | 'mod' | 'editor' | 'ops' | 'admin' | 'owner';

export type OpsScope =
  | 'petitions'
  | 'backend'
  | 'reports'
  | 'mod'
  | 'edit'
  | 'user_edit'
  | 'data_mgmt';

export type TierId = 'free' | 'tier_1' | 'tier_2';

export type EntitlementStatus = 'active' | 'past_due' | 'canceled';

export type ItemMaintainerRole = 'owner' | 'co_maintainer';

export interface GitHubLink {
  githubUserId: string;
  githubLogin?: string;
  verifiedAt?: string;
}

export interface Entitlement {
  tierId: TierId;
  status: EntitlementStatus;
  expiresAt?: string | null;
  source?: string;
}

export interface Subject {
  did?: string | null;
  status?: AccountStatus;
  cohorts?: readonly CohortFlag[];
  githubLink?: GitHubLink | null;
  roles?: readonly Role[];
  opsScopes?: readonly OpsScope[];
  entitlement?: Entitlement | null;
}

export interface ItemMaintainer {
  did: string;
  role: ItemMaintainerRole;
  acceptedAt?: string | null;
}

export interface Resource {
  itemId?: string;
  authorDid?: string;
  maintainers?: readonly ItemMaintainer[];
  isGitHubOrgAdmin?: boolean;
}

export type Action =
  | 'public:read'
  | 'anon:suggestion'
  | 'member:atproto_write'
  | 'cohort:alpha'
  | 'cohort:beta'
  | 'member:tier_1_conveniences'
  | 'member:tier_2_cosmetics'
  | 'maintainer:create_item'
  | 'maintainer:edit_item'
  | 'maintainer:invite_co_maintainer'
  | 'maintainer:claim_org_item'
  | 'maintainer:tier_1_tooling'
  | 'mod:appview'
  | 'review:delete'
  | 'stack:delete'
  | 'feed:create'
  | 'feed:delete'
  | 'watch:delete'
  | 'webhook:manage'
  | 'webhook:delete'
  | 'editor:curate'
  | 'ops:petitions'
  | 'ops:backend'
  | 'ops:reports'
  | 'ops:user_edit'
  | 'ops:data_mgmt'
  | 'ops:manage_scopes'
  | 'mod:suspend_did'
  | 'admin:manage_roles'
  | 'owner:manage_admins'
  | 'owner:billing_org'
  | 'owner:break_glass_transfer';

export type EvaluationStep = 1 | 2 | 3 | 4 | 5 | 6;

export interface PermissionDecision {
  allowed: boolean;
  step: EvaluationStep;
  reason: string;
}

interface AuthorityRule {
  roles?: readonly Role[];
  opsScope?: OpsScope;
  opsScopes?: readonly OpsScope[];
  maintainerRoles?: readonly ItemMaintainerRole[];
  requiresMaintainerIfResourcePresent?: boolean;
  requiresGitHubOrgAdmin?: boolean;
  allowAuthorOwner?: boolean;
  adminBypass?: boolean;
}

interface ActionPolicy {
  public?: boolean;
  requiredCohort?: Exclude<CohortFlag, 'staff'>;
  requiresGitHubLink?: boolean;
  authority?: AuthorityRule;
  requiredTier?: TierId;
}

const ACTION_POLICIES: Record<Action, ActionPolicy> = {
  'public:read': { public: true },
  'anon:suggestion': { public: true },
  'member:atproto_write': {},
  'cohort:alpha': { requiredCohort: 'alpha' },
  'cohort:beta': { requiredCohort: 'beta' },
  'member:tier_1_conveniences': { requiredTier: 'tier_1' },
  'member:tier_2_cosmetics': { requiredTier: 'tier_2' },
  'maintainer:create_item': {
    requiresGitHubLink: true,
    authority: { roles: ['maintainer'], adminBypass: true },
  },
  'maintainer:edit_item': {
    requiresGitHubLink: true,
    authority: {
      roles: ['maintainer'],
      maintainerRoles: ['owner', 'co_maintainer'],
      adminBypass: true,
    },
  },
  'maintainer:invite_co_maintainer': {
    requiresGitHubLink: true,
    authority: {
      roles: ['maintainer'],
      maintainerRoles: ['owner'],
      adminBypass: true,
    },
  },
  'maintainer:claim_org_item': {
    requiresGitHubLink: true,
    authority: {
      roles: ['maintainer'],
      requiresGitHubOrgAdmin: true,
      adminBypass: true,
    },
  },
  'maintainer:tier_1_tooling': {
    requiresGitHubLink: true,
    authority: {
      roles: ['maintainer'],
      maintainerRoles: ['owner', 'co_maintainer'],
      requiresMaintainerIfResourcePresent: true,
      adminBypass: true,
    },
    requiredTier: 'tier_1',
  },
  'mod:appview': {
    authority: { roles: ['mod'], opsScope: 'mod', adminBypass: true },
  },
  'review:delete': {
    authority: { roles: ['mod'], opsScope: 'mod', allowAuthorOwner: true, adminBypass: true },
  },
  'stack:delete': {
    authority: { roles: ['mod'], opsScope: 'mod', allowAuthorOwner: true, adminBypass: true },
  },
  'feed:create': {
    authority: { roles: ['mod', 'editor'], opsScopes: ['mod', 'edit'], adminBypass: true },
  },
  'feed:delete': {
    authority: { roles: ['mod', 'editor'], opsScopes: ['mod', 'edit'], adminBypass: true },
  },
  'watch:delete': {
    authority: { allowAuthorOwner: true, adminBypass: false },
  },
  'webhook:manage': {
    authority: { roles: ['mod', 'editor'], opsScopes: ['mod', 'edit'], adminBypass: true },
  },
  'webhook:delete': {
    authority: { allowAuthorOwner: true, adminBypass: false },
  },
  'editor:curate': {
    authority: { roles: ['editor'], opsScope: 'edit', adminBypass: true },
  },
  'ops:petitions': {
    authority: { opsScope: 'petitions', adminBypass: true },
  },
  'ops:backend': {
    authority: { opsScope: 'backend', adminBypass: true },
  },
  'ops:reports': {
    authority: { opsScope: 'reports', adminBypass: true },
  },
  'ops:user_edit': {
    authority: { opsScope: 'user_edit', adminBypass: true },
  },
  'ops:data_mgmt': {
    authority: { opsScope: 'data_mgmt', adminBypass: true },
  },
  'ops:manage_scopes': {
    authority: { adminBypass: true },
  },
  'mod:suspend_did': {
    authority: { roles: ['mod'], opsScope: 'mod', adminBypass: true },
  },
  'admin:manage_roles': {
    authority: { adminBypass: true },
  },
  'owner:manage_admins': {
    authority: { roles: ['owner'], adminBypass: false },
  },
  'owner:billing_org': {
    authority: { roles: ['owner'], adminBypass: false },
  },
  'owner:break_glass_transfer': {
    authority: { roles: ['owner'], adminBypass: false },
  },
};

const TIER_RANK: Record<TierId, number> = {
  free: 0,
  tier_1: 1,
  tier_2: 2,
};

function hasRole(subject: Subject, role: Role): boolean {
  return subject.roles?.includes(role) ?? false;
}

function hasValidGitHubLink(subject: Subject): boolean {
  return Boolean(subject.githubLink && subject.githubLink.githubUserId.trim().length > 0);
}

function hasActiveMaintainerRole(
  did: string,
  allowedRoles: readonly ItemMaintainerRole[],
  maintainers: readonly ItemMaintainer[] | undefined,
): boolean {
  if (!maintainers) return false;
  return maintainers.some(
    (entry) =>
      entry.did === did &&
      // Pending co-maintainer invites have acceptedAt === null until accepted.
      entry.acceptedAt !== null &&
      allowedRoles.includes(entry.role),
  );
}

function checkAuthority(
  subject: Subject,
  did: string,
  rule: AuthorityRule,
  resource?: Resource,
): boolean {
  if (rule.adminBypass !== false && (hasRole(subject, 'admin') || hasRole(subject, 'owner'))) {
    return true;
  }

  if (rule.allowAuthorOwner && resource?.authorDid && resource.authorDid === did) {
    return true;
  }

  const matchesRole = rule.roles?.some((role) => hasRole(subject, role)) ?? false;
  const matchesOpsScope =
    hasRole(subject, 'ops') &&
    ((rule.opsScope !== undefined && (subject.opsScopes?.includes(rule.opsScope) ?? false)) ||
      (rule.opsScopes?.some((scope) => subject.opsScopes?.includes(scope) ?? false) ?? false));

  if (!matchesRole && !matchesOpsScope) {
    return false;
  }

  if (rule.maintainerRoles) {
    const mustCheckMaintainer =
      !rule.requiresMaintainerIfResourcePresent || resource?.maintainers !== undefined;
    if (mustCheckMaintainer && !hasActiveMaintainerRole(did, rule.maintainerRoles, resource?.maintainers)) {
      return false;
    }
  }

  if (rule.requiresGitHubOrgAdmin && resource?.isGitHubOrgAdmin !== true) {
    return false;
  }

  return true;
}

function hasRequiredTier(subject: Subject, requiredTier: TierId): boolean {
  if (requiredTier === 'free') return true;
  const entitlement = subject.entitlement;
  if (!entitlement || entitlement.status !== 'active') return false;
  return TIER_RANK[entitlement.tierId] >= TIER_RANK[requiredTier];
}

/**
 * Evaluates whether `subject` may perform `action` on `resource` using the
 * 6-step evaluation order from `notes/dev/permissions.md` §7.
 */
export function evaluatePermission(
  subject: Subject | null | undefined,
  action: Action,
  resource?: Resource,
): PermissionDecision {
  const policy = ACTION_POLICIES[action];

  // Step 1: Public read or anonymous suggestion
  if (policy.public) {
    return { allowed: true, step: 1, reason: 'public_action' };
  }

  // Step 2: Authenticated DID and non-suspended status
  const did = subject?.did?.trim();
  if (!subject || !did) {
    return { allowed: false, step: 2, reason: 'anonymous_subject' };
  }
  if (subject.status === 'suspended') {
    return { allowed: false, step: 2, reason: 'account_suspended' };
  }

  // Step 3: Feature-flag cohort check (staff badge carries zero permissions)
  if (policy.requiredCohort && !(subject.cohorts?.includes(policy.requiredCohort) ?? false)) {
    return { allowed: false, step: 3, reason: `missing_cohort:${policy.requiredCohort}` };
  }

  // Step 4: Linked GitHub account check
  if (policy.requiresGitHubLink && !hasValidGitHubLink(subject)) {
    return { allowed: false, step: 4, reason: 'missing_github_link' };
  }

  // Step 5: Role, ops_scope, or item_maintainers ownership check
  if (policy.authority && !checkAuthority(subject, did, policy.authority, resource)) {
    return { allowed: false, step: 5, reason: 'insufficient_authority' };
  }

  // Step 6: Active paid tier entitlement check
  if (policy.requiredTier && !hasRequiredTier(subject, policy.requiredTier)) {
    return { allowed: false, step: 6, reason: `missing_tier:${policy.requiredTier}` };
  }

  return { allowed: true, step: 6, reason: 'allowed' };
}

/**
 * Returns true if `subject` is permitted to perform `action` on `resource`.
 */
export function can(
  subject: Subject | null | undefined,
  action: Action,
  resource?: Resource,
): boolean {
  return evaluatePermission(subject, action, resource).allowed;
}
