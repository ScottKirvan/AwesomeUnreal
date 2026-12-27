export interface MeResponse {
  authenticated: boolean;
  did?: string;
  handle?: string;
  displayName?: string;
  avatar?: string;
  avatarUrl?: string;
}

export interface ClickModifiers {
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  button?: number;
}

export function normalizeBase(base: string): string {
  return base.replace(/\/+$/, '');
}

/** Build the OAuth login navigation URL for a handle/DID and return path. */
export function buildOAuthLoginUrl(base: string, handle: string, returnTo: string): string {
  const prefix = normalizeBase(base);
  const trimmed = handle.trim();
  return `${prefix}/oauth/login?handle=${encodeURIComponent(trimmed)}&returnTo=${encodeURIComponent(returnTo)}`;
}

/** Format the tooltip/aria-label for an authenticated user's profile link. */
export function formatAuthTitle(me: Pick<MeResponse, 'handle' | 'did'>): string {
  const handle = me.handle?.trim();
  if (handle) {
    return handle.startsWith('@') ? handle : `@${handle}`;
  }
  const did = me.did?.trim();
  if (did) return did;
  return 'Profile';
}

/** Return true when a link click should use default browser navigation (e.g. new tab). */
export function isModifiedClick(event: ClickModifiers): boolean {
  return Boolean(
    event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey ||
      (typeof event.button === 'number' && event.button !== 0),
  );
}

/** Query `/api/me` with same-origin credentials, falling back to unauthenticated on error. */
export async function fetchCurrentUser(
  base: string,
  fetchFn: typeof fetch = fetch,
): Promise<MeResponse> {
  try {
    const res = await fetchFn(`${normalizeBase(base)}/api/me`, {
      credentials: 'same-origin',
    });
    if (!res.ok) return { authenticated: false };
    const data = (await res.json()) as {
      authenticated?: unknown;
      user?: Partial<MeResponse> | null;
      did?: unknown;
      handle?: unknown;
      displayName?: unknown;
      avatar?: unknown;
      avatarUrl?: unknown;
    } | null;
    if (!data || data.authenticated !== true) {
      return { authenticated: false };
    }
    const user = data.user && typeof data.user === 'object' ? data.user : data;
    return {
      authenticated: true,
      did: typeof user.did === 'string' ? user.did : undefined,
      handle: typeof user.handle === 'string' ? user.handle : undefined,
      displayName: typeof user.displayName === 'string' ? user.displayName : undefined,
      avatar: typeof user.avatar === 'string' ? user.avatar : undefined,
      avatarUrl: typeof user.avatarUrl === 'string' ? user.avatarUrl : undefined,
    };
  } catch {
    return { authenticated: false };
  }
}

/** POST to `/oauth/logout` with same-origin credentials and reload the page. */
export async function performLogout(
  base: string,
  fetchFn: typeof fetch = fetch,
  reloadFn: () => void = () => window.location.reload(),
): Promise<void> {
  try {
    await fetchFn(`${normalizeBase(base)}/oauth/logout`, {
      method: 'POST',
      credentials: 'same-origin',
    });
  } finally {
    reloadFn();
  }
}
