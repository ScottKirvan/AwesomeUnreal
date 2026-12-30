import type { FetchLike } from '../auth/atprotoOAuth.js';
import { backfillMissingAccountHandles, resolveSessionFromRequest } from '../auth/session.js';
import { loadSubject } from '../auth/subject.js';
import { apiError, json, readBody } from '../http.js';
import {
  type AccountStatus,
  can,
  evaluatePermission,
  type OpsScope,
  type Role,
  type Subject,
} from '../permissions.js';
import type { AdminEnv } from './routes.js';

export const ADMIN_USERS_ROUTE = '/api/admin/users';
export const ADMIN_ROLES_ROUTE = '/api/admin/roles';
export const ADMIN_OPS_SCOPES_ROUTE = '/api/admin/ops-scopes';
export const ADMIN_MODERATION_ROUTE = '/api/admin/moderation';

const BODY_BYTES = 8 * 1024;
const DEFAULT_USERS_LIMIT = 50;
const MAX_USERS_LIMIT = 200;
const MAX_REASON_LENGTH = 500;
const NO_STORE = { 'cache-control': 'no-store' };

const ALL_ROLES: readonly Role[] = ['member', 'maintainer', 'mod', 'editor', 'ops', 'admin', 'owner'];
const PROTECTED_ROLES = new Set<Role>(['owner', 'member']);
const ALL_OPS_SCOPES: readonly OpsScope[] = [
  'petitions',
  'backend',
  'reports',
  'mod',
  'edit',
  'user_edit',
  'data_mgmt',
];

interface AdminActor {
  did: string;
  handle: string | null;
  subject: Subject;
}

interface RawUserRow {
  did: string;
  handle: string | null;
  status: AccountStatus;
  created_at: string;
  display_name: string | null;
  github_login: string | null;
  moderation_reason: string | null;
  roles_json: string | null;
  ops_scopes_json: string | null;
}

export interface AdminUserEntry {
  did: string;
  handle: string | null;
  displayName: string | null;
  status: AccountStatus;
  createdAt: string;
  githubLogin: string | null;
  roles: Role[];
  opsScopes: OpsScope[];
  moderationReason: string | null;
}

export function isAdminPermissionsRoute(pathname: string): boolean {
  return (
    pathname === ADMIN_USERS_ROUTE ||
    pathname === ADMIN_ROLES_ROUTE ||
    pathname === ADMIN_OPS_SCOPES_ROUTE ||
    pathname === ADMIN_MODERATION_ROUTE
  );
}

function methodNotAllowed(allow: string): Response {
  const response = apiError(405, 'method_not_allowed');
  response.headers.set('allow', allow);
  return response;
}

async function resolveActor(request: Request, env: AdminEnv): Promise<AdminActor | Response> {
  const session = await resolveSessionFromRequest(request, env.DB, env.SESSION_SECRET, {
    allowSuspended: true,
  });
  if (!session) {
    return apiError(401, 'unauthenticated', { message: 'Sign in to use the admin API.' });
  }
  const subject = await loadSubject(env.DB, session.did);
  if (!subject) {
    return apiError(401, 'unauthenticated', { message: 'Sign in to use the admin API.' });
  }
  if (subject.status === 'suspended') {
    return apiError(403, 'account_suspended', { message: 'This account is suspended.' });
  }
  return { did: session.did, handle: session.handle, subject };
}

async function readJsonObject(request: Request): Promise<Record<string, unknown> | Response> {
  const mediaType = (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (mediaType !== 'application/json') {
    return apiError(415, 'unsupported_media_type', { message: 'Send application/json.' });
  }
  const text = await readBody(request, BODY_BYTES);
  if (text === null) {
    return apiError(413, 'too_large', { message: `The body is over ${BODY_BYTES} bytes.` });
  }
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Handled below.
  }
  return apiError(400, 'invalid_json', { message: 'The body must be a JSON object.' });
}

function parseDid(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed.startsWith('did:') || trimmed.length > 256) return null;
  return trimmed;
}

function parseGrantAction(value: unknown): 'grant' | 'revoke' | null {
  return value === 'grant' || value === 'revoke' ? value : null;
}

function parseJsonStringArray<T extends string>(raw: string | null): T[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is T => typeof item === 'string').sort();
  } catch {
    return [];
  }
}

function parseUsersLimit(params: URLSearchParams): number | Response {
  const values = params.getAll('limit');
  if (values.length === 0) return DEFAULT_USERS_LIMIT;
  const raw = values[0];
  const value = Number(raw);
  if (values.length > 1 || !/^\d+$/.test(raw) || value < 1 || value > MAX_USERS_LIMIT) {
    return apiError(400, 'invalid_parameter', {
      parameter: 'limit',
      message: `limit must be a whole number from 1 to ${MAX_USERS_LIMIT}`,
    });
  }
  return value;
}

function auditStatement(
  db: D1Database,
  actor: AdminActor,
  action: string,
  targetId: string,
  detail: Record<string, unknown>,
  now: string,
): D1PreparedStatement {
  return db
    .prepare(
      'INSERT INTO admin_actions (id, actor_did, actor_handle, action, target_id, detail_json, created_at) ' +
        'VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)',
    )
    .bind(
      crypto.randomUUID(),
      actor.did,
      actor.handle,
      action,
      targetId,
      JSON.stringify(detail),
      now,
    );
}

async function handleListUsers(
  request: Request,
  env: AdminEnv,
  actor: AdminActor,
  outbound: FetchLike = fetch,
): Promise<Response> {
  const allowed =
    can(actor.subject, 'admin:manage_roles') ||
    can(actor.subject, 'owner:manage_admins') ||
    can(actor.subject, 'ops:manage_scopes') ||
    can(actor.subject, 'mod:suspend_did');
  if (!allowed) {
    return apiError(403, 'forbidden', { message: "This account isn't allowed to list users." });
  }

  const params = new URL(request.url).searchParams;
  const limit = parseUsersLimit(params);
  if (limit instanceof Response) return limit;
  const q = params.get('q')?.trim() ?? '';

  if (q !== '') {
    const { results: missingAccounts } = await env.DB.prepare(
      'SELECT did, handle FROM accounts WHERE handle IS NULL LIMIT 10',
    ).all<{ did: string; handle: string | null }>();
    await backfillMissingAccountHandles(env.DB, missingAccounts, outbound);
  }

  const { results } = await env.DB.prepare(
    `SELECT
       a.did,
       a.handle,
       a.status,
       a.created_at,
       p.profile_json ->> '$.displayName' AS display_name,
       g.github_login,
       dm.notes AS moderation_reason,
       (SELECT json_group_array(rg.role) FROM role_grants rg WHERE rg.did = a.did) AS roles_json,
       (SELECT json_group_array(os.scope) FROM ops_scopes os WHERE os.did = a.did) AS ops_scopes_json
     FROM accounts a
     LEFT JOIN profiles p ON p.author_did = a.did
     LEFT JOIN github_links g ON g.author_did = a.did
     LEFT JOIN did_moderation dm ON dm.did = a.did AND dm.role = 'blocked'
     WHERE (?1 = ''
       OR instr(lower(a.did), lower(?1)) > 0
       OR instr(lower(COALESCE(a.handle, '')), lower(?1)) > 0
       OR instr(lower(COALESCE(g.github_login, '')), lower(?1)) > 0
       OR instr(lower(COALESCE(p.profile_json ->> '$.displayName', '')), lower(?1)) > 0
     )
     ORDER BY a.created_at DESC, a.did ASC
     LIMIT ?2`,
  )
    .bind(q, limit)
    .all<RawUserRow>();

  const users: AdminUserEntry[] = results.map((row) => ({
    did: row.did,
    handle: row.handle,
    displayName: row.display_name,
    status: row.status,
    createdAt: row.created_at,
    githubLogin: row.github_login,
    roles: parseJsonStringArray<Role>(row.roles_json),
    opsScopes: parseJsonStringArray<OpsScope>(row.ops_scopes_json),
    moderationReason: row.moderation_reason,
  }));

  if (q === '') {
    await backfillMissingAccountHandles(env.DB, users, outbound);
  }

  return json({ ok: true, users }, { headers: NO_STORE });
}

async function handleRolesMutation(
  request: Request,
  env: AdminEnv,
  actor: AdminActor,
  now: string,
): Promise<Response> {
  const body = await readJsonObject(request);
  if (body instanceof Response) return body;

  const did = parseDid(body.did);
  if (!did) {
    return apiError(400, 'invalid_field', { field: 'did', message: 'did must be a valid DID.' });
  }
  if (typeof body.role !== 'string' || !ALL_ROLES.includes(body.role as Role)) {
    return apiError(400, 'invalid_field', { field: 'role', message: 'role must be a valid role.' });
  }
  const role = body.role as Role;
  const action = parseGrantAction(body.action);
  if (!action) {
    return apiError(400, 'invalid_field', {
      field: 'action',
      message: "action must be 'grant' or 'revoke'.",
    });
  }

  if (PROTECTED_ROLES.has(role)) {
    return apiError(403, 'forbidden', {
      message: `The '${role}' role cannot be granted or revoked via this endpoint.`,
    });
  }

  const requiredAction = role === 'admin' ? 'owner:manage_admins' : 'admin:manage_roles';
  const decision = evaluatePermission(actor.subject, requiredAction);
  if (!decision.allowed) {
    return apiError(403, 'forbidden', {
      message:
        role === 'admin'
          ? 'Only an owner can grant or revoke the admin role.'
          : "This account isn't allowed to manage roles.",
    });
  }

  const target = await loadSubject(env.DB, did);
  if (!target) {
    return apiError(404, 'not_found', { message: 'Target account was not found.' });
  }

  const mutateStmt =
    action === 'grant'
      ? env.DB.prepare(
          'INSERT INTO role_grants (did, role, granted_by_did, granted_at) VALUES (?1, ?2, ?3, ?4) ' +
            'ON CONFLICT(did, role) DO NOTHING',
        ).bind(did, role, actor.did, now)
      : env.DB.prepare('DELETE FROM role_grants WHERE did = ?1 AND role = ?2').bind(did, role);

  await env.DB.batch([
    mutateStmt,
    auditStatement(
      env.DB,
      actor,
      action === 'grant' ? 'grant_role' : 'revoke_role',
      did,
      { targetType: 'account', role, action },
      now,
    ),
  ]);

  const updated = await loadSubject(env.DB, did);
  return json(
    {
      ok: true,
      did,
      roles: updated?.roles ?? [],
      opsScopes: updated?.opsScopes ?? [],
    },
    { headers: NO_STORE },
  );
}

async function handleOpsScopesMutation(
  request: Request,
  env: AdminEnv,
  actor: AdminActor,
  now: string,
): Promise<Response> {
  const decision = evaluatePermission(actor.subject, 'ops:manage_scopes');
  if (!decision.allowed) {
    return apiError(403, 'forbidden', { message: "This account isn't allowed to manage ops scopes." });
  }

  const body = await readJsonObject(request);
  if (body instanceof Response) return body;

  const did = parseDid(body.did);
  if (!did) {
    return apiError(400, 'invalid_field', { field: 'did', message: 'did must be a valid DID.' });
  }
  if (typeof body.scope !== 'string' || !ALL_OPS_SCOPES.includes(body.scope as OpsScope)) {
    return apiError(400, 'invalid_field', { field: 'scope', message: 'scope must be a valid ops scope.' });
  }
  const scope = body.scope as OpsScope;
  const action = parseGrantAction(body.action);
  if (!action) {
    return apiError(400, 'invalid_field', {
      field: 'action',
      message: "action must be 'grant' or 'revoke'.",
    });
  }

  const target = await loadSubject(env.DB, did);
  if (!target) {
    return apiError(404, 'not_found', { message: 'Target account was not found.' });
  }

  const mutateStmt =
    action === 'grant'
      ? env.DB.prepare(
          'INSERT INTO ops_scopes (did, scope, granted_by_did, granted_at) VALUES (?1, ?2, ?3, ?4) ' +
            'ON CONFLICT(did, scope) DO NOTHING',
        ).bind(did, scope, actor.did, now)
      : env.DB.prepare('DELETE FROM ops_scopes WHERE did = ?1 AND scope = ?2').bind(did, scope);

  await env.DB.batch([
    mutateStmt,
    auditStatement(
      env.DB,
      actor,
      action === 'grant' ? 'grant_ops_scope' : 'revoke_ops_scope',
      did,
      { targetType: 'account', scope, action },
      now,
    ),
  ]);

  const updated = await loadSubject(env.DB, did);
  return json(
    {
      ok: true,
      did,
      roles: updated?.roles ?? [],
      opsScopes: updated?.opsScopes ?? [],
    },
    { headers: NO_STORE },
  );
}

async function handleModerationMutation(
  request: Request,
  env: AdminEnv,
  actor: AdminActor,
  now: string,
): Promise<Response> {
  const decision = evaluatePermission(actor.subject, 'mod:suspend_did');
  if (!decision.allowed) {
    return apiError(403, 'forbidden', { message: "This account isn't allowed to moderate accounts." });
  }

  const body = await readJsonObject(request);
  if (body instanceof Response) return body;

  const did = parseDid(body.did);
  if (!did) {
    return apiError(400, 'invalid_field', { field: 'did', message: 'did must be a valid DID.' });
  }
  const action = body.action === 'suspend' || body.action === 'unsuspend' ? body.action : null;
  if (!action) {
    return apiError(400, 'invalid_field', {
      field: 'action',
      message: "action must be 'suspend' or 'unsuspend'.",
    });
  }

  if (action === 'suspend' && did === actor.did) {
    return apiError(400, 'invalid_field', {
      field: 'did',
      message: 'You cannot suspend your own account.',
    });
  }

  const target = await loadSubject(env.DB, did);
  if (!target) {
    return apiError(404, 'not_found', { message: 'Target account was not found.' });
  }

  const targetRoles = target.roles ?? [];
  const actorRoles = actor.subject.roles ?? [];
  if (targetRoles.includes('owner')) {
    return apiError(403, 'forbidden', { message: 'An owner account cannot be suspended.' });
  }
  if (targetRoles.includes('admin') && !actorRoles.includes('owner')) {
    return apiError(403, 'forbidden', { message: 'Only an owner can moderate an admin account.' });
  }

  if (action === 'suspend') {
    const rawReason = typeof body.reason === 'string' ? body.reason.trim() : '';
    if (!rawReason || rawReason.length > MAX_REASON_LENGTH) {
      return apiError(400, 'invalid_field', {
        field: 'reason',
        message: `reason must be 1 to ${MAX_REASON_LENGTH} characters.`,
      });
    }

    await env.DB.batch([
      env.DB.prepare("UPDATE accounts SET status = 'suspended' WHERE did = ?1").bind(did),
      env.DB.prepare(
        "INSERT INTO did_moderation (did, role, notes, updated_at) VALUES (?1, 'blocked', ?2, ?3) " +
          "ON CONFLICT(did) DO UPDATE SET role = 'blocked', notes = excluded.notes, updated_at = excluded.updated_at",
      ).bind(did, rawReason, now),
      env.DB.prepare('DELETE FROM oauth_sessions WHERE did = ?1').bind(did),
      auditStatement(
        env.DB,
        actor,
        'suspend_did',
        did,
        { targetType: 'account', reason: rawReason },
        now,
      ),
    ]);

    return json({ ok: true, did, status: 'suspended' as const }, { headers: NO_STORE });
  }

  const optionalReason =
    typeof body.reason === 'string' && body.reason.trim().length > 0
      ? body.reason.trim().slice(0, MAX_REASON_LENGTH)
      : undefined;

  await env.DB.batch([
    env.DB.prepare("UPDATE accounts SET status = 'active' WHERE did = ?1").bind(did),
    env.DB.prepare("DELETE FROM did_moderation WHERE did = ?1 AND role = 'blocked'").bind(did),
    auditStatement(
      env.DB,
      actor,
      'unsuspend_did',
      did,
      { targetType: 'account', ...(optionalReason ? { reason: optionalReason } : {}) },
      now,
    ),
  ]);

  return json({ ok: true, did, status: 'active' as const }, { headers: NO_STORE });
}

/**
 * Handles `/api/admin/users`, `/api/admin/roles`, `/api/admin/ops-scopes`, and
 * `/api/admin/moderation` with session authentication, Origin CSRF checks on mutations,
 * and fine-grained RBAC checks.
 */
export async function handleAdminPermissionsRoute(
  request: Request,
  env: AdminEnv,
  outbound: FetchLike = fetch,
  nowMs: number = Date.now(),
): Promise<Response> {
  const actor = await resolveActor(request, env);
  if (actor instanceof Response) return actor;

  const url = new URL(request.url);
  if (url.pathname === ADMIN_USERS_ROUTE) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return methodNotAllowed('GET, HEAD');
    }
    return handleListUsers(request, env, actor, outbound);
  }

  if (request.method !== 'POST') {
    return methodNotAllowed('POST');
  }
  if (request.headers.get('origin') !== url.origin) {
    return apiError(403, 'cross_origin', { message: 'Send changes from the dashboard itself.' });
  }

  const now = new Date(nowMs).toISOString();
  switch (url.pathname) {
    case ADMIN_ROLES_ROUTE:
      return handleRolesMutation(request, env, actor, now);
    case ADMIN_OPS_SCOPES_ROUTE:
      return handleOpsScopesMutation(request, env, actor, now);
    case ADMIN_MODERATION_ROUTE:
      return handleModerationMutation(request, env, actor, now);
    default:
      return apiError(404, 'not_found');
  }
}
