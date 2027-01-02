import {
  PERMISSION_DECISIONS,
  type PermissionDecision,
  type PermissionDecisions,
} from '../../../app/src/lib/permissionDecisions.js';
import { can, type Action, type Subject } from '../permissions.js';

const STAFF_ACTIONS = ['editor:curate', 'mod:suspend_did', 'ops:petitions'] as const satisfies readonly Action[];

/** The decisions `GET /api/me` reports in `user.can`, from the same check the routes make. */
export function permissionDecisions(subject: Subject | null): PermissionDecisions {
  const decide = (name: PermissionDecision): boolean =>
    name === 'staff' ? STAFF_ACTIONS.some((action) => can(subject, action)) : can(subject, name);
  return Object.fromEntries(PERMISSION_DECISIONS.map((name) => [name, decide(name)])) as PermissionDecisions;
}
