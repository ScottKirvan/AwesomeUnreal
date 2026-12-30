import { normalizeBase } from './authLoginUi.js';

export interface ActivityDayItem {
  date: string;
  visitCount: number;
  apiCount: number;
  total: number;
}

export interface ActivityFeedItem {
  id: string;
  kind: 'review' | 'watch' | 'stack' | 'submission';
  title: string;
  subjectUrl?: string;
  detail?: string;
  createdAt: string;
}

export interface ActivityResponse {
  ok: boolean;
  days: ActivityDayItem[];
  currentStreak: number;
  longestStreak: number;
  feed: ActivityFeedItem[];
}

export interface StreakGridCell {
  date: string;
  count: number;
  level: 0 | 1 | 2 | 3 | 4;
}

export interface ApiKeyMetadata {
  id: string;
  label: string;
  keyPrefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export type CreateApiKeyResult =
  | { ok: true; key: ApiKeyMetadata; secret: string }
  | { ok: false; status: number; error: string; message?: string };

export type RevokeApiKeyResult =
  | { ok: true; id: string; revokedAt: string }
  | { ok: false; status: number; error: string; message?: string };

export function activityLevelForCount(count: number): 0 | 1 | 2 | 3 | 4 {
  if (count <= 0) return 0;
  if (count === 1) return 1;
  if (count <= 3) return 2;
  if (count <= 6) return 3;
  return 4;
}

/**
 * Builds a 52-week (364-day) chronological grid ending on todayUtc (YYYY-MM-DD).
 */
export function buildStreakGrid(
  days: readonly ActivityDayItem[],
  todayUtc = new Date().toISOString().slice(0, 10),
  totalDays = 364,
): StreakGridCell[] {
  const counts = new Map<string, number>();
  for (const day of days) {
    counts.set(day.date, (counts.get(day.date) ?? 0) + day.total);
  }
  const endMs = Date.parse(`${todayUtc}T00:00:00Z`);
  const cells: StreakGridCell[] = [];
  for (let offset = totalDays - 1; offset >= 0; offset--) {
    const date = new Date(endMs - offset * 86_400_000).toISOString().slice(0, 10);
    const count = counts.get(date) ?? 0;
    cells.push({
      date,
      count,
      level: activityLevelForCount(count),
    });
  }
  return cells;
}

export async function fetchMyActivity(
  base: string,
  fetchFn: typeof fetch = fetch,
): Promise<ActivityResponse> {
  try {
    const res = await fetchFn(`${normalizeBase(base)}/api/activity`, {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      return { ok: false, days: [], currentStreak: 0, longestStreak: 0, feed: [] };
    }
    const data = (await res.json()) as Partial<ActivityResponse> | null;
    return {
      ok: Boolean(data?.ok),
      days: Array.isArray(data?.days) ? (data.days as ActivityDayItem[]) : [],
      currentStreak: typeof data?.currentStreak === 'number' ? data.currentStreak : 0,
      longestStreak: typeof data?.longestStreak === 'number' ? data.longestStreak : 0,
      feed: Array.isArray(data?.feed) ? (data.feed as ActivityFeedItem[]) : [],
    };
  } catch {
    return { ok: false, days: [], currentStreak: 0, longestStreak: 0, feed: [] };
  }
}

export async function pingVisitActivity(
  base: string,
  fetchFn: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const res = await fetchFn(`${normalizeBase(base)}/api/activity/ping`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function fetchApiKeys(
  base: string,
  fetchFn: typeof fetch = fetch,
): Promise<ApiKeyMetadata[]> {
  try {
    const res = await fetchFn(`${normalizeBase(base)}/api/keys`, {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { keys?: unknown } | null;
    return Array.isArray(data?.keys) ? (data.keys as ApiKeyMetadata[]) : [];
  } catch {
    return [];
  }
}

export async function createApiKey(
  base: string,
  label: string,
  reissueId?: string,
  fetchFn: typeof fetch = fetch,
): Promise<CreateApiKeyResult> {
  try {
    const res = await fetchFn(`${normalizeBase(base)}/api/keys`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        label,
        ...(reissueId ? { reissueId } : {}),
      }),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      key?: ApiKeyMetadata;
      secret?: string;
      error?: string;
      message?: string;
    } | null;
    if (!res.ok || !data?.key || !data?.secret) {
      return {
        ok: false,
        status: res.status,
        error: data?.error ?? `http_${res.status}`,
        message: data?.message ?? 'Failed to create API key.',
      };
    }
    return { ok: true, key: data.key, secret: data.secret };
  } catch {
    return {
      ok: false,
      status: 0,
      error: 'network_error',
      message: 'Network error while creating API key.',
    };
  }
}

export async function revokeApiKey(
  base: string,
  id: string,
  fetchFn: typeof fetch = fetch,
): Promise<RevokeApiKeyResult> {
  try {
    const res = await fetchFn(
      `${normalizeBase(base)}/api/keys?id=${encodeURIComponent(id)}`,
      {
        method: 'DELETE',
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
      },
    );
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      id?: string;
      revokedAt?: string;
      error?: string;
      message?: string;
    } | null;
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: data?.error ?? `http_${res.status}`,
        message: data?.message ?? 'Failed to revoke API key.',
      };
    }
    return {
      ok: true,
      id: data?.id ?? id,
      revokedAt: data?.revokedAt ?? new Date().toISOString(),
    };
  } catch {
    return {
      ok: false,
      status: 0,
      error: 'network_error',
      message: 'Network error while revoking API key.',
    };
  }
}
