import type { MeUser } from './authLoginUi.js';

function rolesOf(user?: MeUser | null): string[] {
  if (!user || user.authenticated === false) return [];
  return Array.isArray(user.roles) ? user.roles : [];
}

function opsScopesOf(user?: MeUser | null): string[] {
  if (!user || user.authenticated === false) return [];
  return Array.isArray(user.opsScopes) ? user.opsScopes : [];
}

/** Return true when the signed-in user holds an `admin` or `owner` role. */
export function hasAdminAccess(user?: MeUser | null): boolean {
  const roles = rolesOf(user);
  return roles.includes('admin') || roles.includes('owner');
}

/** Return true when the signed-in user has admin, editor, or `ops` + `edit` scope access. */
export function hasEditorAccess(user?: MeUser | null): boolean {
  if (hasAdminAccess(user)) return true;
  const roles = rolesOf(user);
  return roles.includes('editor') || (roles.includes('ops') && opsScopesOf(user).includes('edit'));
}

/** Return true when the signed-in user has admin, mod, or `ops` + `mod` scope access. */
export function hasModAccess(user?: MeUser | null): boolean {
  if (hasAdminAccess(user)) return true;
  const roles = rolesOf(user);
  return roles.includes('mod') || (roles.includes('ops') && opsScopesOf(user).includes('mod'));
}

/** Return true when the signed-in user has admin or `ops` + `petitions` scope access. */
export function hasPetitionsAccess(user?: MeUser | null): boolean {
  if (hasAdminAccess(user)) return true;
  const roles = rolesOf(user);
  return roles.includes('ops') && opsScopesOf(user).includes('petitions');
}

/** Return true when the signed-in user has any staff capability (editor, mod, or petitions). */
export function hasStaffAccess(user?: MeUser | null): boolean {
  return hasEditorAccess(user) || hasModAccess(user) || hasPetitionsAccess(user);
}

/** Return true when admin/editor UI actions should be enabled for the given user. */
export function adminActionsEnabled(user?: MeUser | null): boolean {
  if (!user) return false;
  return hasEditorAccess(user);
}
