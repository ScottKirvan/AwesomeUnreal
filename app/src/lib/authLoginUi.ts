export type TokenStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
import {
  AUTH_ERROR_MESSAGES,
  type AuthErrorCode,
  DEFAULT_AUTH_ERROR_MESSAGE,
} from './authErrorCodes.js';

export const SIGNED_IN_COOKIE_NAME = 'au_signed_in';

export interface GitHubLinkSummary {
  githubUserId: string;
  githubLogin: string;
  verifiedAt: string;
}

export interface MeResponse {
  authenticated: boolean;
  did?: string;
  handle?: string;
  pdsUrl?: string;
  displayName?: string;
  avatar?: string;
  avatarUrl?: string;
  githubLink?: GitHubLinkSummary | null;
  roles?: string[];
}

export type MeUser = MeResponse;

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
      pdsUrl?: unknown;
      displayName?: unknown;
      avatar?: unknown;
      avatarUrl?: unknown;
      githubLink?: unknown;
      roles?: unknown;
    } | null;
    if (!data || data.authenticated !== true) {
      return { authenticated: false };
    }
    const user = data.user && typeof data.user === 'object' ? data.user : data;
    const rawGitHub =
      user.githubLink && typeof user.githubLink === 'object'
        ? (user.githubLink as Partial<GitHubLinkSummary>)
        : null;
    const githubLink: GitHubLinkSummary | null | undefined =
      rawGitHub &&
      typeof rawGitHub.githubUserId === 'string' &&
      typeof rawGitHub.githubLogin === 'string' &&
      typeof rawGitHub.verifiedAt === 'string'
        ? {
            githubUserId: rawGitHub.githubUserId,
            githubLogin: rawGitHub.githubLogin,
            verifiedAt: rawGitHub.verifiedAt,
          }
        : user.githubLink === null
          ? null
          : undefined;
    const roles = Array.isArray(user.roles)
      ? user.roles.filter((r: unknown): r is string => typeof r === 'string')
      : undefined;

    return {
      authenticated: true,
      did: typeof user.did === 'string' ? user.did : undefined,
      handle: typeof user.handle === 'string' ? user.handle : undefined,
      pdsUrl: typeof user.pdsUrl === 'string' ? user.pdsUrl : undefined,
      displayName: typeof user.displayName === 'string' ? user.displayName : undefined,
      avatar: typeof user.avatar === 'string' ? user.avatar : undefined,
      avatarUrl: typeof user.avatarUrl === 'string' ? user.avatarUrl : undefined,
      ...(githubLink !== undefined ? { githubLink } : {}),
      ...(roles !== undefined ? { roles } : {}),
    };
  } catch {
    return { authenticated: false };
  }
}

/** Return true when the non-secret `au_signed_in=1` indicator cookie is present. */
export function hasSignedInHint(cookieHeader: string): boolean {
  if (!cookieHeader) return false;
  return cookieHeader
    .split(';')
    .some((part) => part.trim() === `${SIGNED_IN_COOKIE_NAME}=1`);
}

// The retired Stage 1 admin token. Browsers that saved one keep it until it is removed, so
// every page removes it.
export function forgetLegacyAdminPat(storage?: TokenStorage | null): void {
  try {
    storage?.removeItem('awesomeue_gh_pat');
  } catch {
    // Storage can be blocked; there is then nothing stored to remove.
  }
}

/** Clear legacy Stage 1/2 localStorage auth keys so logout leaves the browser signed out. */
export function clearLegacyAuthState(storage?: TokenStorage | null): void {
  if (!storage) return;
  try {
    storage.removeItem('awesomeue_gh_pat');
    storage.removeItem('awesomeue_session');
    storage.removeItem('awesomeue_avatar_url');
  } catch {
    // Ignore storage access errors
  }
}

/** Map `?authError=<code>` to a fixed site message and strip it from the query string. */
export function consumeAuthErrorFromUrl(
  search: string,
): { message: string; cleanedSearch: string } | null {
  const params = new URLSearchParams(search);
  const code = params.get('authError')?.trim();
  if (!code) return null;
  params.delete('authError');
  const rest = params.toString();
  const message = Object.hasOwn(AUTH_ERROR_MESSAGES, code)
    ? AUTH_ERROR_MESSAGES[code as AuthErrorCode]
    : DEFAULT_AUTH_ERROR_MESSAGE;
  return { message, cleanedSearch: rest ? `?${rest}` : '' };
}

/** POST to `/oauth/logout` with same-origin credentials, clear legacy local state, and reload. */
export async function performLogout(
  base: string,
  fetchFn: typeof fetch = fetch,
  reloadFn: () => void = () => window.location.reload(),
  storage?: TokenStorage | null,
): Promise<void> {
  try {
    await fetchFn(`${normalizeBase(base)}/oauth/logout`, {
      method: 'POST',
      credentials: 'same-origin',
    });
  } finally {
    clearLegacyAuthState(storage);
    reloadFn();
  }
}
