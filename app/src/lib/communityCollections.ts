import { normalizeBase } from './authLoginUi.js';

export interface WatchItem {
  atUri: string;
  subjectUrl: string;
  createdAt: string;
  authorDid?: string;
}

export interface WatchNotificationItem {
  id: string;
  kind: 'release' | 'update' | 'review';
  subjectUrl: string;
  resourceId?: string;
  resourceName: string;
  title: string;
  detail?: string;
  timestamp: string;
  url?: string;
}

export interface WatchStatusResponse {
  ok: boolean;
  watching: boolean;
  watch: WatchItem | null;
  watchCount: number;
}

export interface StackItem {
  subjectUrl: string;
  note?: string;
}

export interface CommunityStackItem {
  atUri: string;
  authorDid: string;
  authorHandle: string | null;
  authorDisplayName: string | null;
  authorAvatarUrl: string | null;
  authorGithubLogin: string | null;
  name: string;
  description: string | null;
  targetUeVersion: string | null;
  items: StackItem[];
  isPublic?: boolean;
  createdAt: string;
}

export interface CreateStackPayload {
  name: string;
  description?: string;
  targetUeVersion?: string;
  items: StackItem[];
  isPublic?: boolean;
}

export type FeedModuleType = 'runtime' | 'editor' | 'all';

export interface FeedQuery {
  q?: string;
  categories?: string[];
  ueVersions?: string[];
  licenses?: string[];
  moduleType?: FeedModuleType;
  minRating?: number;
}

export interface CommunityFeedItem {
  atUri: string;
  authorDid: string;
  authorHandle: string | null;
  authorDisplayName: string | null;
  authorAvatarUrl: string | null;
  authorGithubLogin: string | null;
  name: string;
  description: string | null;
  query: FeedQuery;
  createdAt: string;
}

export interface CreateFeedPayload {
  name: string;
  description?: string;
  query: FeedQuery;
}

export interface DiscordWebhookItem {
  id: string;
  feedAtUri: string | null;
  maskedUrl: string;
  createdAt: string;
}

export interface CreateDiscordWebhookPayload {
  webhookUrl: string;
  feedAtUri?: string | null;
}

export interface CollectionErrorResult {
  ok: false;
  status: number;
  error: string;
  message?: string;
}

export type WatchMutationResult =
  | { ok: true; atUri?: string; watch?: WatchItem }
  | CollectionErrorResult;

export type StackMutationResult =
  | { ok: true; atUri?: string; stack?: CommunityStackItem }
  | CollectionErrorResult;

export type FeedMutationResult =
  | { ok: true; atUri?: string; feed?: CommunityFeedItem }
  | CollectionErrorResult;

export type DiscordWebhookMutationResult =
  | { ok: true; webhook?: DiscordWebhookItem }
  | CollectionErrorResult;

async function parseErrorResponse(
  res: Response,
  fallbackMessage: string,
): Promise<{ status: number; error: string; message?: string }> {
  try {
    const data = (await res.json()) as {
      error?: unknown;
      message?: unknown;
      issues?: Array<{ path?: unknown; message?: unknown }>;
    } | null;
    const error = typeof data?.error === 'string' ? data.error : `http_${res.status}`;
    if (typeof data?.message === 'string' && data.message.trim()) {
      return { status: res.status, error, message: data.message };
    }
    if (Array.isArray(data?.issues) && data.issues.length > 0) {
      const first = data.issues[0];
      const msg = typeof first?.message === 'string' ? first.message : fallbackMessage;
      return { status: res.status, error, message: msg };
    }
    return { status: res.status, error, message: fallbackMessage };
  } catch {
    return { status: res.status, error: `http_${res.status}`, message: fallbackMessage };
  }
}

/**
 * Fetches watch status and active watch count for a resource from `GET /api/watch?subjectUrl=...`.
 */
export async function fetchWatchStatus(
  base: string,
  subjectUrl: string,
  fetchFn: typeof fetch = fetch,
): Promise<WatchStatusResponse> {
  try {
    const url = `${normalizeBase(base)}/api/watch?subjectUrl=${encodeURIComponent(subjectUrl)}`;
    const res = await fetchFn(url, {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      return { ok: false, watching: false, watch: null, watchCount: 0 };
    }
    const data = (await res.json()) as {
      ok?: unknown;
      watching?: unknown;
      watch?: WatchItem | null;
      watchCount?: unknown;
    } | null;
    return {
      ok: Boolean(data?.ok),
      watching: Boolean(data?.watching),
      watch: data?.watch ?? null,
      watchCount: typeof data?.watchCount === 'number' ? data.watchCount : 0,
    };
  } catch {
    return { ok: false, watching: false, watch: null, watchCount: 0 };
  }
}

/**
 * Fetches the authenticated user's watched resources from `GET /api/watch`.
 */
export async function fetchMyWatches(
  base: string,
  fetchFn: typeof fetch = fetch,
): Promise<WatchItem[]> {
  try {
    const url = `${normalizeBase(base)}/api/watch`;
    const res = await fetchFn(url, {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { watches?: unknown } | null;
    return Array.isArray(data?.watches) ? (data.watches as WatchItem[]) : [];
  } catch {
    return [];
  }
}

/**
 * Fetches the authenticated user's watched resources and matching notifications from `GET /api/watch?notifications=1`.
 */
export async function fetchWatchlistWithNotifications(
  base: string,
  fetchFn: typeof fetch = fetch,
): Promise<{ watches: WatchItem[]; notifications: WatchNotificationItem[] }> {
  try {
    const url = `${normalizeBase(base)}/api/watch?notifications=1`;
    const res = await fetchFn(url, {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return { watches: [], notifications: [] };
    const data = (await res.json()) as {
      watches?: unknown;
      notifications?: unknown;
    } | null;
    return {
      watches: Array.isArray(data?.watches) ? (data.watches as WatchItem[]) : [],
      notifications: Array.isArray(data?.notifications)
        ? (data.notifications as WatchNotificationItem[])
        : [],
    };
  } catch {
    return { watches: [], notifications: [] };
  }
}

/**
 * Watches a resource via `POST /api/watch`.
 */
export async function watchResource(
  base: string,
  subjectUrl: string,
  fetchFn: typeof fetch = fetch,
): Promise<WatchMutationResult> {
  try {
    const res = await fetchFn(`${normalizeBase(base)}/api/watch`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ subjectUrl }),
    });
    if (!res.ok) {
      const err = await parseErrorResponse(res, 'Failed to watch resource.');
      return { ok: false, ...err };
    }
    const data = (await res.json()) as { atUri?: string; watch?: WatchItem } | null;
    return { ok: true, atUri: data?.atUri, watch: data?.watch };
  } catch {
    return {
      ok: false,
      status: 0,
      error: 'network_error',
      message: 'Network error while watching resource.',
    };
  }
}

/**
 * Unwatches a resource via `DELETE /api/watch?subjectUrl=...`.
 */
export async function unwatchResource(
  base: string,
  subjectUrl: string,
  fetchFn: typeof fetch = fetch,
): Promise<WatchMutationResult> {
  try {
    const url = `${normalizeBase(base)}/api/watch?subjectUrl=${encodeURIComponent(subjectUrl)}`;
    const res = await fetchFn(url, {
      method: 'DELETE',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      const err = await parseErrorResponse(res, 'Failed to unwatch resource.');
      return { ok: false, ...err };
    }
    return { ok: true };
  } catch {
    return {
      ok: false,
      status: 0,
      error: 'network_error',
      message: 'Network error while unwatching resource.',
    };
  }
}

/**
 * Fetches project stacks from `GET /api/stacks` (optionally filtered by `authorDid`).
 */
export async function fetchStacks(
  base: string,
  authorDid?: string,
  fetchFn: typeof fetch = fetch,
  options?: { includePrivate?: boolean },
): Promise<CommunityStackItem[]> {
  try {
    const prefix = normalizeBase(base);
    const params = new URLSearchParams();
    if (authorDid?.trim()) params.set('authorDid', authorDid.trim());
    if (options?.includePrivate) params.set('includePrivate', '1');
    const qs = params.toString() ? `?${params.toString()}` : '';
    const res = await fetchFn(`${prefix}/api/stacks${qs}`, {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { stacks?: unknown } | null;
    return Array.isArray(data?.stacks) ? (data.stacks as CommunityStackItem[]) : [];
  } catch {
    return [];
  }
}

/**
 * Creates a project stack via `POST /api/stacks`.
 */
export async function createStack(
  base: string,
  payload: CreateStackPayload,
  fetchFn: typeof fetch = fetch,
): Promise<StackMutationResult> {
  try {
    const res = await fetchFn(`${normalizeBase(base)}/api/stacks`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await parseErrorResponse(res, 'Failed to create project stack.');
      return { ok: false, ...err };
    }
    const data = (await res.json()) as { atUri?: string; stack?: CommunityStackItem } | null;
    return { ok: true, atUri: data?.atUri, stack: data?.stack };
  } catch {
    return {
      ok: false,
      status: 0,
      error: 'network_error',
      message: 'Network error while creating project stack.',
    };
  }
}

/**
 * Updates stack visibility (`isPublic`) via `PATCH /api/stacks`.
 */
export async function updateStackVisibility(
  base: string,
  atUri: string,
  isPublic: boolean,
  fetchFn: typeof fetch = fetch,
): Promise<StackMutationResult> {
  try {
    const res = await fetchFn(`${normalizeBase(base)}/api/stacks`, {
      method: 'PATCH',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ atUri, isPublic }),
    });
    if (!res.ok) {
      const err = await parseErrorResponse(res, 'Failed to update stack visibility.');
      return { ok: false, ...err };
    }
    return { ok: true, atUri };
  } catch {
    return {
      ok: false,
      status: 0,
      error: 'network_error',
      message: 'Network error while updating stack visibility.',
    };
  }
}

/**
 * Updates stack items (`items`) via `PATCH /api/stacks`.
 */
export async function updateStackItems(
  base: string,
  atUri: string,
  items: StackItem[],
  fetchFn: typeof fetch = fetch,
): Promise<StackMutationResult> {
  try {
    const res = await fetchFn(`${normalizeBase(base)}/api/stacks`, {
      method: 'PATCH',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ atUri, items }),
    });
    if (!res.ok) {
      const err = await parseErrorResponse(res, 'Failed to update stack items.');
      return { ok: false, ...err };
    }
    return { ok: true, atUri };
  } catch {
    return {
      ok: false,
      status: 0,
      error: 'network_error',
      message: 'Network error while updating stack items.',
    };
  }
}

/**
 * Deletes a project stack via `DELETE /api/stacks?atUri=...`.
 */
export async function deleteStack(
  base: string,
  atUri: string,
  fetchFn: typeof fetch = fetch,
): Promise<StackMutationResult> {
  try {
    const url = `${normalizeBase(base)}/api/stacks?atUri=${encodeURIComponent(atUri)}`;
    const res = await fetchFn(url, {
      method: 'DELETE',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      const err = await parseErrorResponse(res, 'Failed to delete project stack.');
      return { ok: false, ...err };
    }
    return { ok: true };
  } catch {
    return {
      ok: false,
      status: 0,
      error: 'network_error',
      message: 'Network error while deleting project stack.',
    };
  }
}

/**
 * Fetches saved feeds from `GET /api/feeds` (optionally filtered by `authorDid`).
 */
export async function fetchFeeds(
  base: string,
  authorDid?: string,
  fetchFn: typeof fetch = fetch,
): Promise<CommunityFeedItem[]> {
  try {
    const prefix = normalizeBase(base);
    const qs = authorDid?.trim() ? `?authorDid=${encodeURIComponent(authorDid.trim())}` : '';
    const res = await fetchFn(`${prefix}/api/feeds${qs}`, {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { feeds?: unknown } | null;
    return Array.isArray(data?.feeds) ? (data.feeds as CommunityFeedItem[]) : [];
  } catch {
    return [];
  }
}

/**
 * Creates a saved feed via `POST /api/feeds`.
 */
export async function createFeed(
  base: string,
  payload: CreateFeedPayload,
  fetchFn: typeof fetch = fetch,
): Promise<FeedMutationResult> {
  try {
    const res = await fetchFn(`${normalizeBase(base)}/api/feeds`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await parseErrorResponse(res, 'Failed to create saved feed.');
      return { ok: false, ...err };
    }
    const data = (await res.json()) as { atUri?: string; feed?: CommunityFeedItem } | null;
    return { ok: true, atUri: data?.atUri, feed: data?.feed };
  } catch {
    return {
      ok: false,
      status: 0,
      error: 'network_error',
      message: 'Network error while creating saved feed.',
    };
  }
}

/**
 * Deletes a saved feed via `DELETE /api/feeds?atUri=...`.
 */
export async function deleteFeed(
  base: string,
  atUri: string,
  fetchFn: typeof fetch = fetch,
): Promise<FeedMutationResult> {
  try {
    const url = `${normalizeBase(base)}/api/feeds?atUri=${encodeURIComponent(atUri)}`;
    const res = await fetchFn(url, {
      method: 'DELETE',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      const err = await parseErrorResponse(res, 'Failed to delete saved feed.');
      return { ok: false, ...err };
    }
    return { ok: true };
  } catch {
    return {
      ok: false,
      status: 0,
      error: 'network_error',
      message: 'Network error while deleting saved feed.',
    };
  }
}

/**
 * Fetches masked Discord webhooks for the signed-in user from `GET /api/webhooks/discord`.
 */
export async function fetchDiscordWebhooks(
  base: string,
  fetchFn: typeof fetch = fetch,
): Promise<DiscordWebhookItem[]> {
  try {
    const res = await fetchFn(`${normalizeBase(base)}/api/webhooks/discord`, {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { webhooks?: unknown } | null;
    return Array.isArray(data?.webhooks) ? (data.webhooks as DiscordWebhookItem[]) : [];
  } catch {
    return [];
  }
}

/**
 * Creates a Discord webhook via `POST /api/webhooks/discord`.
 */
export async function createDiscordWebhook(
  base: string,
  payload: CreateDiscordWebhookPayload,
  fetchFn: typeof fetch = fetch,
): Promise<DiscordWebhookMutationResult> {
  try {
    const res = await fetchFn(`${normalizeBase(base)}/api/webhooks/discord`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await parseErrorResponse(res, 'Failed to add Discord webhook.');
      return { ok: false, ...err };
    }
    const data = (await res.json()) as { webhook?: DiscordWebhookItem } | null;
    return { ok: true, webhook: data?.webhook };
  } catch {
    return {
      ok: false,
      status: 0,
      error: 'network_error',
      message: 'Network error while adding Discord webhook.',
    };
  }
}

/**
 * Deletes a Discord webhook via `DELETE /api/webhooks/discord?id=...`.
 */
export async function deleteDiscordWebhook(
  base: string,
  id: string,
  fetchFn: typeof fetch = fetch,
): Promise<DiscordWebhookMutationResult> {
  try {
    const url = `${normalizeBase(base)}/api/webhooks/discord?id=${encodeURIComponent(id)}`;
    const res = await fetchFn(url, {
      method: 'DELETE',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      const err = await parseErrorResponse(res, 'Failed to delete Discord webhook.');
      return { ok: false, ...err };
    }
    return { ok: true };
  } catch {
    return {
      ok: false,
      status: 0,
      error: 'network_error',
      message: 'Network error while deleting Discord webhook.',
    };
  }
}

export interface MaintainedPluginSummary {
  id: string;
  name: string;
  description: string;
  category: string;
  categorySlug: string;
  githubStars: number;
  githubForks: number;
  ueVersions: string[];
  topics: string[];
  subjectUrl: string;
  imageUrl?: string | null;
  latestReleaseTag?: string | null;
  lastPushedAt?: string | null;
  isArchived?: boolean;
  sourceType?: string;
  moduleType?: string;
  license?: string | null;
}

/**
 * Fetches catalog plugins maintained by a linked GitHub owner from `${base}/catalog.json`.
 */
export async function fetchMaintainedPlugins(
  base: string,
  githubLogin: string | null | undefined,
  fetchFn: typeof fetch = fetch,
): Promise<MaintainedPluginSummary[]> {
  const target = githubLogin?.trim().toLowerCase() ?? '';
  if (!target) return [];
  try {
    const res = await fetchFn(`${normalizeBase(base)}/catalog.json`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { resources?: unknown } | null;
    if (!Array.isArray(data?.resources)) return [];

    const matched: MaintainedPluginSummary[] = [];
    for (const raw of data.resources) {
      if (!raw || typeof raw !== 'object') continue;
      const r = raw as Record<string, unknown>;
      const owner = typeof r.githubOwner === 'string' ? r.githubOwner.trim().toLowerCase() : '';
      if (owner !== target) continue;
      const id = typeof r.id === 'string' ? r.id : '';
      const name = typeof r.name === 'string' ? r.name : '';
      if (!id || !name) continue;
      const latestRelease =
        r.latestRelease && typeof r.latestRelease === 'object'
          ? (r.latestRelease as Record<string, unknown>)
          : null;
      const latestReleaseTag =
        typeof latestRelease?.tagName === 'string' && latestRelease.tagName.trim()
          ? latestRelease.tagName.trim()
          : null;
      const committedAt =
        typeof r.defaultBranchCommittedAt === 'string' && r.defaultBranchCommittedAt.trim()
          ? r.defaultBranchCommittedAt.trim()
          : null;
      const pushedAt =
        typeof r.lastPushedAt === 'string' && r.lastPushedAt.trim() ? r.lastPushedAt.trim() : null;
      matched.push({
        id,
        name,
        description: typeof r.description === 'string' ? r.description : '',
        category: typeof r.category === 'string' ? r.category : '',
        categorySlug: typeof r.categorySlug === 'string' ? r.categorySlug : '',
        githubStars: typeof r.githubStars === 'number' ? r.githubStars : 0,
        githubForks: typeof r.githubForks === 'number' ? r.githubForks : 0,
        ueVersions: Array.isArray(r.ueVersions)
          ? r.ueVersions.filter((v): v is string => typeof v === 'string')
          : [],
        topics: Array.isArray(r.topics)
          ? r.topics.filter((t): t is string => typeof t === 'string')
          : [],
        subjectUrl: typeof r.subjectUrl === 'string' ? r.subjectUrl : '',
        imageUrl: typeof r.imageUrl === 'string' && r.imageUrl.trim() ? r.imageUrl.trim() : null,
        latestReleaseTag,
        lastPushedAt: committedAt ?? pushedAt,
        isArchived: Boolean(r.isArchived),
        sourceType: typeof r.sourceType === 'string' ? r.sourceType : undefined,
        moduleType: typeof r.moduleType === 'string' ? r.moduleType : undefined,
        license: typeof r.license === 'string' && r.license.trim() ? r.license.trim() : null,
      });
    }
    return matched.sort((a, b) => b.githubStars - a.githubStars);
  } catch {
    return [];
  }
}
