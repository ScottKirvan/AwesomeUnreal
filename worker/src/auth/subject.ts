import type {
  AccountStatus,
  CohortFlag,
  EntitlementStatus,
  ItemMaintainer,
  ItemMaintainerRole,
  OpsScope,
  Role,
  Subject,
  TierId,
} from '../permissions.js';

interface RawAccountRow {
  did: string;
  status: AccountStatus;
}

interface RawCohortRow {
  flag: CohortFlag;
}

interface RawGitHubLinkRow {
  github_user_id: string;
  github_login: string;
  verified_at: string;
}

interface RawRoleGrantRow {
  role: Role;
}

interface RawOpsScopeRow {
  scope: OpsScope;
}

interface RawEntitlementRow {
  tier_id: TierId;
  status: EntitlementStatus;
  expires_at: string | null;
  source: string;
}

interface RawItemMaintainerRow {
  did: string;
  role: ItemMaintainerRole;
  accepted_at: string | null;
}

/**
 * Loads the RBAC/entitlement/cohort Subject for `did` from D1, or null if no
 * `accounts` row exists.
 */
export async function loadSubject(db: D1Database, did: string): Promise<Subject | null> {
  const normalizedDid = did.trim();
  if (!normalizedDid) return null;

  const [accountRes, cohortsRes, githubRes, rolesRes, scopesRes, entitlementRes] = await db.batch([
    db.prepare(`SELECT did, status FROM accounts WHERE did = ?`).bind(normalizedDid),
    db.prepare(`SELECT flag FROM cohorts WHERE did = ? ORDER BY flag`).bind(normalizedDid),
    db
      .prepare(`SELECT github_user_id, github_login, verified_at FROM github_links WHERE author_did = ?`)
      .bind(normalizedDid),
    db.prepare(`SELECT role FROM role_grants WHERE did = ? ORDER BY role`).bind(normalizedDid),
    db.prepare(`SELECT scope FROM ops_scopes WHERE did = ? ORDER BY scope`).bind(normalizedDid),
    db
      .prepare(`SELECT tier_id, status, expires_at, source FROM entitlements WHERE did = ?`)
      .bind(normalizedDid),
  ]);

  const account = (accountRes.results as RawAccountRow[])[0];
  if (!account) return null;

  const cohorts = (cohortsRes.results as RawCohortRow[]).map((row) => row.flag);
  const githubRow = (githubRes.results as RawGitHubLinkRow[])[0];
  const roles = (rolesRes.results as RawRoleGrantRow[]).map((row) => row.role);
  const opsScopes = (scopesRes.results as RawOpsScopeRow[]).map((row) => row.scope);
  const entitlementRow = (entitlementRes.results as RawEntitlementRow[])[0];

  return {
    did: account.did,
    status: account.status,
    cohorts,
    githubLink: githubRow
      ? {
          githubUserId: githubRow.github_user_id,
          githubLogin: githubRow.github_login,
          verifiedAt: githubRow.verified_at,
        }
      : null,
    roles,
    opsScopes,
    entitlement: entitlementRow
      ? {
          tierId: entitlementRow.tier_id,
          status: entitlementRow.status,
          expiresAt: entitlementRow.expires_at,
          source: entitlementRow.source,
        }
      : null,
  };
}

/**
 * Loads `item_maintainers` entries for `itemId` to pass as `Resource.maintainers`.
 */
export async function loadItemMaintainers(db: D1Database, itemId: string): Promise<ItemMaintainer[]> {
  const normalizedItemId = itemId.trim();
  if (!normalizedItemId) return [];

  const result = await db
    .prepare(`SELECT did, role, accepted_at FROM item_maintainers WHERE item_id = ? ORDER BY did`)
    .bind(normalizedItemId)
    .all<RawItemMaintainerRow>();

  return result.results.map((row) => ({
    did: row.did,
    role: row.role,
    acceptedAt: row.accepted_at,
  }));
}
