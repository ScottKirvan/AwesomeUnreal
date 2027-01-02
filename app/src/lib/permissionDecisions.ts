/**
 * The Worker's permission decisions that `GET /api/me` reports in `user.can`, one per
 * Worker action the app gates on, named after that action. `staff` has no single
 * action; the Worker defines it (worker/src/auth/meDecisions.ts).
 */
export const PERMISSION_DECISIONS = [
  'editor:curate',
  'mod:suspend_did',
  'ops:petitions',
  'admin:manage_roles',
  'owner:manage_admins',
  'feed:create',
  'webhook:manage',
  'staff',
] as const;

export type PermissionDecision = (typeof PERMISSION_DECISIONS)[number];

export type PermissionDecisions = Record<PermissionDecision, boolean>;

/** Reads one of the Worker's decisions; signed out, or missing from the answer, is a refusal. */
export function allows(
  me: { authenticated: boolean; can?: Partial<PermissionDecisions> } | null | undefined,
  decision: PermissionDecision,
): boolean {
  return me?.authenticated === true && me.can?.[decision] === true;
}

/** Keeps the known decisions that are booleans from an untrusted `/api/me` body. */
export function parsePermissionDecisions(raw: unknown): Partial<PermissionDecisions> {
  if (!raw || typeof raw !== 'object') return {};
  const decisions: Partial<PermissionDecisions> = {};
  for (const name of PERMISSION_DECISIONS) {
    const value = (raw as Record<string, unknown>)[name];
    if (typeof value === 'boolean') decisions[name] = value;
  }
  return decisions;
}
