import { normalizeBase } from './authLoginUi.js';

export const ASSIGNABLE_ROLES = ['editor', 'mod', 'ops', 'maintainer', 'admin'] as const;
export type AssignableRole = (typeof ASSIGNABLE_ROLES)[number];

export const OPS_SCOPES = [
  'petitions',
  'backend',
  'reports',
  'mod',
  'edit',
  'user_edit',
  'data_mgmt',
] as const;
export type OpsScope = (typeof OPS_SCOPES)[number];

export interface AdminUserRecord {
  did: string;
  handle: string | null;
  displayName?: string | null;
  avatarUrl?: string | null;
  status: string;
  suspendedReason?: string | null;
  roles: string[];
  opsScopes: string[];
  createdAt?: string;
  updatedAt?: string;
}

export interface AdminUsersResponse {
  users: AdminUserRecord[];
  total?: number;
}

export interface AdminMutationResult {
  ok: boolean;
  user?: AdminUserRecord;
  roles?: string[];
  opsScopes?: string[];
  status?: string;
  error?: string;
  message?: string;
}

export type AdminApiResult<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; error: string; message: string };

async function readJsonSafe(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

function formatApiError(status: number, body: unknown): { error: string; message: string } {
  const rec = body && typeof body === 'object' ? (body as Record<string, unknown>) : null;
  const error = typeof rec?.error === 'string' ? rec.error : status === 0 ? 'network_error' : 'request_failed';
  const message =
    typeof rec?.message === 'string'
      ? rec.message
      : status === 0
        ? 'Network error while contacting admin API.'
        : status === 401
          ? 'Sign in required.'
          : status === 403
            ? 'You do not have permission to perform this action.'
            : `Admin API returned status ${status}.`;
  return { error, message };
}

async function adminRequest<T>(
  url: string,
  init: RequestInit,
  fetchFn: typeof fetch = fetch,
): Promise<AdminApiResult<T>> {
  try {
    const res = await fetchFn(url, {
      ...init,
      credentials: 'same-origin',
      headers: {
        accept: 'application/json',
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...(init.headers ?? {}),
      },
    });
    const body = await readJsonSafe(res);
    if (!res.ok) {
      const { error, message } = formatApiError(res.status, body);
      return { ok: false, status: res.status, error, message };
    }
    return { ok: true, status: res.status, data: body as T };
  } catch {
    const { error, message } = formatApiError(0, null);
    return { ok: false, status: 0, error, message };
  }
}

/** Fetch users for the admin permissions & moderation panels, optionally filtered by `query`. */
export async function fetchAdminUsers(
  base: string,
  query = '',
  fetchFn: typeof fetch = fetch,
): Promise<AdminApiResult<AdminUsersResponse>> {
  const prefix = normalizeBase(base);
  const trimmed = query.trim();
  const qs = trimmed ? `?q=${encodeURIComponent(trimmed)}` : '';
  return adminRequest<AdminUsersResponse>(`${prefix}/api/admin/users${qs}`, { method: 'GET' }, fetchFn);
}

/** Grant or revoke a role for a user via `POST /api/admin/roles`. */
export async function mutateAdminRole(
  base: string,
  payload: { did: string; role: string; grant: boolean },
  fetchFn: typeof fetch = fetch,
): Promise<AdminApiResult<AdminMutationResult>> {
  const prefix = normalizeBase(base);
  return adminRequest<AdminMutationResult>(
    `${prefix}/api/admin/roles`,
    { method: 'POST', body: JSON.stringify(payload) },
    fetchFn,
  );
}

/** Grant or revoke an `ops_scopes` entry for a user via `POST /api/admin/ops-scopes`. */
export async function mutateAdminOpsScope(
  base: string,
  payload: { did: string; scope: string; grant: boolean },
  fetchFn: typeof fetch = fetch,
): Promise<AdminApiResult<AdminMutationResult>> {
  const prefix = normalizeBase(base);
  return adminRequest<AdminMutationResult>(
    `${prefix}/api/admin/ops-scopes`,
    { method: 'POST', body: JSON.stringify(payload) },
    fetchFn,
  );
}

/** Suspend or unsuspend a user via `POST /api/admin/moderation`. */
export async function mutateAdminModeration(
  base: string,
  payload: { did: string; action: 'suspend' | 'unsuspend'; reason?: string },
  fetchFn: typeof fetch = fetch,
): Promise<AdminApiResult<AdminMutationResult>> {
  const prefix = normalizeBase(base);
  return adminRequest<AdminMutationResult>(
    `${prefix}/api/admin/moderation`,
    { method: 'POST', body: JSON.stringify(payload) },
    fetchFn,
  );
}
