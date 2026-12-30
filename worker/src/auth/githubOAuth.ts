import { siteAddress } from '../../../site-address.mjs';
import { apiError, isReadMethod, json, methodNotAllowed } from '../http.js';
import type { FetchLike } from './atprotoOAuth.js';
import {
  type AuthEnv,
  randomStateToken,
  redirectResponse,
  validateReturnTo,
} from './routes.js';
import {
  consumeOAuthState,
  pruneExpiredAuthRows,
  resolveSessionFromRequest,
  saveOAuthState,
} from './session.js';

export const OAUTH_GITHUB_LOGIN_ROUTE = '/oauth/github/login';
export const OAUTH_GITHUB_CALLBACK_ROUTE = '/oauth/github/callback';
export const API_GITHUB_LINK_ROUTE = '/api/github-link';

const DEFAULT_RETURN_TO = '/profile/edit/';
const GITHUB_ISSUER = 'github';
const GITHUB_SCOPE = 'read:user read:org';
const STATE_TTL_MS = 10 * 60 * 1000;
const SYSTEM_GITHUB_GRANTOR = 'system:github_oauth';

function appendGitHubQuery(returnTo: string, key: string, value: string): string {
  const url = new URL(returnTo, 'https://example.com');
  url.searchParams.set(key, value);
  return `${url.pathname}${url.search}${url.hash}`;
}

function wantsJson(request: Request): boolean {
  const accept = request.headers.get('accept') ?? '';
  return accept.toLowerCase().includes('application/json');
}

async function fetchGitHubOrgLogins(
  headers: HeadersInit,
  fetchFn: FetchLike,
): Promise<string[]> {
  try {
    const res = await fetchFn('https://api.github.com/user/orgs', { headers });
    if (!res.ok) return [];
    const data = (await res.json().catch(() => null)) as unknown;
    if (!Array.isArray(data)) return [];
    const logins: string[] = [];
    for (const item of data) {
      if (item && typeof item === 'object' && typeof (item as { login?: unknown }).login === 'string') {
        const login = (item as { login: string }).login.trim();
        if (login) logins.push(login);
      }
    }
    return logins;
  } catch {
    return [];
  }
}

async function ownsAnyCatalogResource(db: D1Database, owners: string[]): Promise<boolean> {
  const seen = new Set<string>();
  for (const owner of owners) {
    const normalized = owner.trim().toLowerCase();
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    const match = await db
      .prepare(`SELECT 1 FROM resources WHERE LOWER(record_json ->> '$.githubOwner') = LOWER(?) LIMIT 1`)
      .bind(normalized)
      .first();
    if (match) return true;
  }
  return false;
}

/**
 * Handles `GET /oauth/github/login` to initiate read-only GitHub OAuth account linking.
 */
export async function handleGitHubLogin(request: Request, env: AuthEnv): Promise<Response> {
  if (!isReadMethod(request)) return methodNotAllowed();

  const url = new URL(request.url);
  const returnTo = validateReturnTo(url.searchParams.get('returnTo'), DEFAULT_RETURN_TO);
  if (returnTo === null) {
    return apiError(400, 'invalid_parameter', {
      parameter: 'returnTo',
      message: 'returnTo must be a safe relative path starting with /',
    });
  }

  const session = await resolveSessionFromRequest(request, env.DB, env.SESSION_SECRET);
  if (!session) {
    if (wantsJson(request)) {
      return apiError(401, 'unauthenticated', { message: 'Authentication required' });
    }
    return redirectResponse(appendGitHubQuery(returnTo, 'githubError', 'unauthenticated'));
  }

  if (!env.GITHUB_OAUTH_CLIENT_ID || !env.GITHUB_OAUTH_CLIENT_SECRET) {
    if (wantsJson(request)) {
      return apiError(503, 'not_configured', {
        message: 'GitHub account linking is not configured on this site yet.',
      });
    }
    return redirectResponse(appendGitHubQuery(returnTo, 'githubError', 'not_configured'));
  }

  const ip = request.headers.get('cf-connecting-ip');
  if (!(await env.OAUTH_RATE_LIMITER.limit({ key: `oauth:${ip ?? 'unknown'}` })).success) {
    const response = apiError(429, 'rate_limited', {
      message: 'Too many sign-in attempts. Try again in a minute.',
    });
    response.headers.set('retry-after', '60');
    return response;
  }

  const state = randomStateToken();
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  await pruneExpiredAuthRows(env.DB, nowIso);
  await saveOAuthState(env.DB, {
    state,
    pkceVerifier: '',
    did: session.did,
    issuer: GITHUB_ISSUER,
    dpopJwkJson: '',
    returnTo,
    expiresAt: new Date(nowMs + STATE_TTL_MS).toISOString(),
    createdAt: nowIso,
  });

  const redirectUri = `${siteAddress(env.SITE_ENV).origin}${OAUTH_GITHUB_CALLBACK_ROUTE}`;
  const authUrl = new URL('https://github.com/login/oauth/authorize');
  authUrl.searchParams.set('client_id', env.GITHUB_OAUTH_CLIENT_ID);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('scope', GITHUB_SCOPE);
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('allow_signup', 'false');
  return redirectResponse(authUrl.toString());
}

/**
 * Handles `GET /oauth/github/callback` to verify GitHub identity and link it to the current DID.
 */
export async function handleGitHubCallback(
  request: Request,
  env: AuthEnv,
  fetchFn: FetchLike = fetch,
): Promise<Response> {
  if (!isReadMethod(request)) return methodNotAllowed();
  if (!env.GITHUB_OAUTH_CLIENT_ID || !env.GITHUB_OAUTH_CLIENT_SECRET) {
    return apiError(503, 'not_configured', {
      message: 'GitHub account linking is not configured on this site yet.',
    });
  }

  const url = new URL(request.url);
  const oauthError = url.searchParams.get('error')?.trim() ?? '';
  const rawState = url.searchParams.get('state')?.trim() ?? '';
  if (oauthError) {
    const cancelledState = rawState ? await consumeOAuthState(env.DB, rawState) : null;
    const returnTo =
      cancelledState?.issuer === GITHUB_ISSUER
        ? (validateReturnTo(cancelledState.returnTo, DEFAULT_RETURN_TO) ?? DEFAULT_RETURN_TO)
        : DEFAULT_RETURN_TO;
    const code = oauthError === 'access_denied' ? 'access_denied' : 'oauth_failed';
    return redirectResponse(appendGitHubQuery(returnTo, 'githubError', code));
  }

  const code = url.searchParams.get('code')?.trim() ?? '';
  const state = rawState;
  if (!code || !state) {
    const missing = !code ? 'code' : 'state';
    return apiError(400, 'invalid_parameter', {
      parameter: missing,
      message: `${missing} query parameter is required`,
    });
  }

  const oauthState = await consumeOAuthState(env.DB, state);
  if (!oauthState || oauthState.issuer !== GITHUB_ISSUER) {
    return redirectResponse(appendGitHubQuery(DEFAULT_RETURN_TO, 'githubError', 'expired'));
  }

  const returnTo = validateReturnTo(oauthState.returnTo, DEFAULT_RETURN_TO) ?? DEFAULT_RETURN_TO;
  const session = await resolveSessionFromRequest(request, env.DB, env.SESSION_SECRET);
  if (!session || !oauthState.did || session.did !== oauthState.did) {
    return redirectResponse(appendGitHubQuery(returnTo, 'githubError', 'session_mismatch'));
  }

  const redirectUri = `${siteAddress(env.SITE_ENV).origin}${OAUTH_GITHUB_CALLBACK_ROUTE}`;
  const tokenRes = await fetchFn('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      client_id: env.GITHUB_OAUTH_CLIENT_ID,
      client_secret: env.GITHUB_OAUTH_CLIENT_SECRET,
      code,
      redirect_uri: redirectUri,
    }),
  });
  if (!tokenRes.ok) {
    return redirectResponse(appendGitHubQuery(returnTo, 'githubError', 'token_exchange_failed'));
  }

  const tokenData = (await tokenRes.json().catch(() => null)) as {
    access_token?: unknown;
  } | null;
  const accessToken = typeof tokenData?.access_token === 'string' ? tokenData.access_token.trim() : '';
  if (!accessToken) {
    return redirectResponse(appendGitHubQuery(returnTo, 'githubError', 'token_exchange_failed'));
  }

  const githubHeaders = {
    authorization: `Bearer ${accessToken}`,
    'user-agent': 'AwesomeUnreal-Worker',
    accept: 'application/vnd.github+json',
  };
  const userRes = await fetchFn('https://api.github.com/user', { headers: githubHeaders });
  if (!userRes.ok) {
    return redirectResponse(appendGitHubQuery(returnTo, 'githubError', 'github_user_failed'));
  }

  const userData = (await userRes.json().catch(() => null)) as {
    id?: unknown;
    login?: unknown;
  } | null;
  const githubUserId =
    typeof userData?.id === 'number' || typeof userData?.id === 'string'
      ? String(userData.id).trim()
      : '';
  const githubLogin = typeof userData?.login === 'string' ? userData.login.trim() : '';
  if (!githubUserId || !githubLogin) {
    return redirectResponse(appendGitHubQuery(returnTo, 'githubError', 'github_user_failed'));
  }

  const existing = await env.DB
    .prepare(`SELECT author_did FROM github_links WHERE github_user_id = ?`)
    .bind(githubUserId)
    .first<{ author_did: string }>();
  if (existing && existing.author_did !== session.did) {
    return redirectResponse(appendGitHubQuery(returnTo, 'githubError', 'already_linked'));
  }

  const nowIso = new Date().toISOString();
  await env.DB
    .prepare(
      `INSERT INTO github_links (author_did, github_user_id, github_login, verified_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(author_did) DO UPDATE SET
         github_user_id = excluded.github_user_id,
         github_login = excluded.github_login,
         verified_at = excluded.verified_at`,
    )
    .bind(session.did, githubUserId, githubLogin, nowIso)
    .run();

  const orgLogins = await fetchGitHubOrgLogins(githubHeaders, fetchFn);
  if (await ownsAnyCatalogResource(env.DB, [githubLogin, ...orgLogins])) {
    await env.DB
      .prepare(
        `INSERT INTO role_grants (did, role, granted_by_did, granted_at)
         VALUES (?, 'maintainer', ?, ?)
         ON CONFLICT(did, role) DO NOTHING`,
      )
      .bind(session.did, SYSTEM_GITHUB_GRANTOR, nowIso)
      .run();
  }

  return redirectResponse(appendGitHubQuery(returnTo, 'githubLinked', '1'));
}

/**
 * Handles `DELETE /api/github-link` to unlink the authenticated user's GitHub account.
 */
export async function handleGitHubLinkRoute(request: Request, env: AuthEnv): Promise<Response> {
  if (request.method !== 'DELETE') {
    const response = apiError(405, 'method_not_allowed');
    response.headers.set('allow', 'DELETE');
    return response;
  }

  const session = await resolveSessionFromRequest(request, env.DB, env.SESSION_SECRET);
  if (!session) {
    return apiError(401, 'unauthenticated', { message: 'Authentication required' });
  }

  await env.DB.batch([
    env.DB.prepare(`DELETE FROM github_links WHERE author_did = ?`).bind(session.did),
    env.DB
      .prepare(
        `DELETE FROM role_grants
         WHERE did = ? AND role = 'maintainer' AND granted_by_did = ?`,
      )
      .bind(session.did, SYSTEM_GITHUB_GRANTOR),
  ]);

  return json({ ok: true }, { headers: { 'cache-control': 'no-store' } });
}
