import type { AuthErrorCode } from '../../../app/src/lib/authErrorCodes.js';
import { siteAddress } from '../../../site-address.mjs';
import { apiError, isReadMethod, json, methodNotAllowed } from '../http.js';
import {
  discoverAuthServer,
  exchangeAuthorizationCode,
  exportPublicJwks,
  fetchAuthServerMetadata,
  type FetchLike,
  generateDpopKeyPair,
  generatePkcePair,
  OAuthFlowError,
  pushAuthorizationRequest,
  resolveIdentity,
} from './atprotoOAuth.js';
import {
  buildClientMetadata,
  CLIENT_METADATA_ROUTE,
  OAUTH_CALLBACK_ROUTE,
  OAUTH_JWKS_ROUTE,
} from './clientMetadata.js';
import {
  handleGitHubCallback,
  handleGitHubLogin,
  OAUTH_GITHUB_CALLBACK_ROUTE,
  OAUTH_GITHUB_LOGIN_ROUTE,
} from './githubOAuth.js';
import { permissionDecisions } from './meDecisions.js';
import { loadSubject } from './subject.js';
import {
  buildClearSessionCookie,
  buildClearSignedInHintCookie,
  buildSessionCookie,
  buildSignedInHintCookie,
  consumeOAuthState,
  createOAuthSession,
  deleteOAuthSession,
  pruneExpiredAuthRows,
  readSessionCookie,
  resolveSessionFromRequest,
  saveOAuthState,
  SIGNED_IN_COOKIE_NAME,
  signSessionToken,
  upsertAccount,
  verifySessionToken,
} from './session.js';

const OAUTH_LOGIN_ROUTE = '/oauth/login';
const OAUTH_LOGOUT_ROUTE = '/oauth/logout';
export const API_ME_ROUTE = '/api/me';

const STATE_TTL_MS = 10 * 60 * 1000;
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;

export interface AuthEnv extends Env {
  ATPROTO_OAUTH_JWK?: string;
  SESSION_SECRET?: string;
  GITHUB_OAUTH_CLIENT_ID?: string;
  GITHUB_OAUTH_CLIENT_SECRET?: string;
}

export function randomStateToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function validateReturnTo(raw: string | null, fallback = '/'): string | null {
  if (raw === null || raw === '') return fallback;
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return null;
  if (/[\x00-\x1f\x7f]/.test(raw)) return null;
  try {
    const resolved = new URL(raw, 'https://example.com');
    if (resolved.origin !== 'https://example.com') return null;
    return `${resolved.pathname}${resolved.search}${resolved.hash}`;
  } catch {
    return null;
  }
}

export function redirectResponse(location: string, headers: HeadersInit = {}): Response {
  const responseHeaders = new Headers(headers);
  responseHeaders.set('location', location);
  responseHeaders.set('cache-control', 'no-store');
  return new Response(null, { status: 302, headers: responseHeaders });
}

function appendAuthError(returnTo: string, code: AuthErrorCode): string {
  const url = new URL(returnTo, 'https://example.com');
  url.searchParams.set('authError', code);
  return `${url.pathname}${url.search}${url.hash}`;
}

function unauthenticatedMe(request: Request): Response {
  const headers = new Headers({ 'cache-control': 'no-store' });
  if (request.headers.get('cookie')?.includes(SIGNED_IN_COOKIE_NAME)) {
    headers.append('set-cookie', buildClearSignedInHintCookie(request.url));
  }
  return json({ authenticated: false, user: null }, { headers });
}

async function handleClientMetadata(request: Request, env: AuthEnv): Promise<Response> {
  if (!isReadMethod(request)) return methodNotAllowed();
  return json(buildClientMetadata(siteAddress(env.SITE_ENV).origin), {
    headers: { 'cache-control': 'public, max-age=300' },
  });
}

async function handleJwks(request: Request, env: AuthEnv): Promise<Response> {
  if (!isReadMethod(request)) return methodNotAllowed();
  return json(exportPublicJwks(env.ATPROTO_OAUTH_JWK), {
    headers: { 'cache-control': 'public, max-age=300' },
  });
}

async function handleLogin(request: Request, env: AuthEnv, fetchFn: FetchLike): Promise<Response> {
  if (!isReadMethod(request)) return methodNotAllowed();
  if (!env.SESSION_SECRET) {
    return apiError(503, 'not_configured', { message: 'Sign-in is not configured on this site yet.' });
  }
  const ip = request.headers.get('cf-connecting-ip');
  if (!(await env.OAUTH_RATE_LIMITER.limit({ key: `oauth:${ip ?? 'unknown'}` })).success) {
    const response = apiError(429, 'rate_limited', { message: 'Too many sign-in attempts. Try again in a minute.' });
    response.headers.set('retry-after', '60');
    return response;
  }
  const url = new URL(request.url);
  const handle = url.searchParams.get('handle')?.trim() ?? '';
  if (!handle) {
    return apiError(400, 'invalid_parameter', {
      parameter: 'handle',
      message: 'handle query parameter is required',
    });
  }

  const returnTo = validateReturnTo(url.searchParams.get('returnTo'));
  if (returnTo === null) {
    return apiError(400, 'invalid_parameter', {
      parameter: 'returnTo',
      message: 'returnTo must be a safe relative path starting with /',
    });
  }

  try {
    const identity = await resolveIdentity(handle, fetchFn);
    const authServer = await discoverAuthServer(identity.pdsUrl, fetchFn);
    const pkce = await generatePkcePair();
    const dpop = await generateDpopKeyPair();
    const state = randomStateToken();

    const origin = siteAddress(env.SITE_ENV).origin;
    const clientId = `${origin}${CLIENT_METADATA_ROUTE}`;
    const redirectUri = `${origin}${OAUTH_CALLBACK_ROUTE}`;

    const par = await pushAuthorizationRequest({
      parEndpoint: authServer.pushed_authorization_request_endpoint,
      issuer: authServer.issuer,
      clientId,
      redirectUri,
      state,
      codeChallenge: pkce.challenge,
      dpopPrivateJwk: dpop.privateJwk,
      loginHint: identity.did,
      clientPrivateJwkJson: env.ATPROTO_OAUTH_JWK,
      fetchFn,
    });

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    await pruneExpiredAuthRows(env.DB, nowIso);
    await saveOAuthState(env.DB, {
      state,
      pkceVerifier: pkce.verifier,
      did: identity.did,
      issuer: authServer.issuer,
      dpopJwkJson: dpop.privateJwkJson,
      returnTo,
      expiresAt: new Date(nowMs + STATE_TTL_MS).toISOString(),
      createdAt: nowIso,
    });

    const authUrl = new URL(authServer.authorization_endpoint);
    authUrl.searchParams.set('client_id', clientId);
    authUrl.searchParams.set('request_uri', par.requestUri);
    return redirectResponse(authUrl.toString());
  } catch (error) {
    if (error instanceof OAuthFlowError) {
      return redirectResponse(appendAuthError(returnTo, 'lookup_failed'));
    }
    throw error;
  }
}

async function handleCallback(request: Request, env: AuthEnv, fetchFn: FetchLike): Promise<Response> {
  if (!isReadMethod(request)) return methodNotAllowed();
  if (!env.SESSION_SECRET) {
    return apiError(503, 'not_configured', { message: 'Sign-in is not configured on this site yet.' });
  }
  const url = new URL(request.url);
  const oauthError = url.searchParams.get('error');
  const rawState = url.searchParams.get('state')?.trim() ?? '';
  if (oauthError) {
    const cancelledState = rawState ? await consumeOAuthState(env.DB, rawState) : null;
    const returnTo = validateReturnTo(cancelledState?.returnTo ?? null) ?? '/';
    const code: AuthErrorCode = oauthError === 'access_denied' ? 'cancelled' : 'failed';
    return redirectResponse(appendAuthError(returnTo, code));
  }

  const code = url.searchParams.get('code')?.trim() ?? '';
  const state = rawState;
  const iss = url.searchParams.get('iss')?.trim() ?? '';
  if (!code || !state || !iss) {
    const missing = !code ? 'code' : !state ? 'state' : 'iss';
    return apiError(400, 'invalid_parameter', {
      parameter: missing,
      message: `${missing} query parameter is required`,
    });
  }

  const oauthState = await consumeOAuthState(env.DB, state);
  if (!oauthState) {
    return redirectResponse(appendAuthError('/', 'expired'));
  }
  const returnTo = validateReturnTo(oauthState.returnTo) ?? '/';
  if (iss !== oauthState.issuer) {
    return redirectResponse(appendAuthError(returnTo, 'issuer_mismatch'));
  }

  const authServer = await fetchAuthServerMetadata(oauthState.issuer, fetchFn);
  const origin = siteAddress(env.SITE_ENV).origin;
  const clientId = `${origin}${CLIENT_METADATA_ROUTE}`;
  const redirectUri = `${origin}${OAUTH_CALLBACK_ROUTE}`;

  const tokenResult = await exchangeAuthorizationCode({
    tokenEndpoint: authServer.token_endpoint,
    issuer: oauthState.issuer,
    clientId,
    redirectUri,
    code,
    codeVerifier: oauthState.pkceVerifier,
    dpopPrivateJwk: oauthState.dpopJwkJson,
    clientPrivateJwkJson: env.ATPROTO_OAUTH_JWK,
    fetchFn,
  });

  if (oauthState.did && tokenResult.sub !== oauthState.did) {
    return apiError(400, 'invalid_subject', { message: 'Token subject does not match expected DID' });
  }

  const identity = await resolveIdentity(tokenResult.sub, fetchFn);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const account = await upsertAccount(env.DB, tokenResult.sub, nowIso, identity.handle);
  if (account.status !== 'active') {
    return apiError(403, 'account_suspended', { message: 'Account is suspended' });
  }

  const sessionSecret = env.SESSION_SECRET!;

  const sessionId = crypto.randomUUID();
  const expiresAt = new Date(nowMs + SESSION_TTL_SECONDS * 1000).toISOString();
  await createOAuthSession(env.DB, {
    sessionId,
    did: tokenResult.sub,
    handle: identity.handle,
    pdsUrl: identity.pdsUrl,
    issuer: oauthState.issuer,
    accessToken: tokenResult.accessToken,
    refreshToken: tokenResult.refreshToken,
    dpopJwkJson: oauthState.dpopJwkJson,
    expiresAt,
    createdAt: nowIso,
  });

  await seedProfileAvatarFromBsky(env.DB, tokenResult.sub, nowMs, fetchFn);

  const token = await signSessionToken(sessionId, sessionSecret, SESSION_TTL_SECONDS, nowMs);
  const cookie = buildSessionCookie(token, request.url, SESSION_TTL_SECONDS);
  const hintCookie = buildSignedInHintCookie(request.url, SESSION_TTL_SECONDS);
  const headers = new Headers();
  headers.append('set-cookie', cookie);
  headers.append('set-cookie', hintCookie);
  return redirectResponse(returnTo, headers);
}

async function handleLogout(request: Request, env: AuthEnv): Promise<Response> {
  if (request.method !== 'POST') {
    const response = apiError(405, 'method_not_allowed');
    response.headers.set('allow', 'POST');
    return response;
  }

  const rawCookie = readSessionCookie(request);
  if (rawCookie && env.SESSION_SECRET) {
    const sessionId = await verifySessionToken(rawCookie, env.SESSION_SECRET);
    if (sessionId) {
      await deleteOAuthSession(env.DB, sessionId);
    }
  }

  const headers = new Headers({ 'cache-control': 'no-store' });
  headers.append('set-cookie', buildClearSessionCookie(request.url));
  headers.append('set-cookie', buildClearSignedInHintCookie(request.url));
  return json({ ok: true }, { headers });
}

/**
 * Handles `GET /api/me` returning the current authenticated user or `{ authenticated: false, user: null }`.
 */
export async function handleApiMe(request: Request, env: AuthEnv): Promise<Response> {
  if (!isReadMethod(request)) return methodNotAllowed();
  const session = await resolveSessionFromRequest(request, env.DB, env.SESSION_SECRET);
  if (!session) {
    return unauthenticatedMe(request);
  }

  const subject = await loadSubject(env.DB, session.did);

  let avatarUrl: string | undefined;
  let displayName: string | undefined;
  try {
    const profileRow = await env.DB.prepare(
      `SELECT profile_json FROM profiles WHERE author_did = ?`,
    )
      .bind(session.did)
      .first<{ profile_json?: string | null }>();
    if (profileRow?.profile_json) {
      const parsed = JSON.parse(profileRow.profile_json) as {
        avatarUrl?: unknown;
        displayName?: unknown;
      };
      if (typeof parsed.avatarUrl === 'string' && parsed.avatarUrl.trim()) {
        avatarUrl = parsed.avatarUrl.trim();
      }
      if (typeof parsed.displayName === 'string' && parsed.displayName.trim()) {
        displayName = parsed.displayName.trim();
      }
    }
  } catch {
    // Ignore missing profiles table or malformed JSON in /api/me
  }

  return json(
    {
      authenticated: true,
      user: {
        did: session.did,
        handle: session.handle,
        pdsUrl: session.pdsUrl,
        ...(displayName ? { displayName } : {}),
        ...(avatarUrl ? { avatarUrl } : {}),
        githubLink: subject?.githubLink ?? null,
        roles: subject?.roles ?? [],
        can: permissionDecisions(subject),
      },
    },
    { headers: { 'cache-control': 'no-store' } },
  );
}

async function seedProfileAvatarFromBsky(
  db: D1Database,
  did: string,
  nowMs: number,
  fetchFn: FetchLike,
): Promise<void> {
  try {
    const existingRow = await db
      .prepare(`SELECT profile_json FROM profiles WHERE author_did = ?`)
      .bind(did)
      .first<{ profile_json?: string | null }>();

    let existingProfile: Record<string, unknown> = {};
    if (existingRow?.profile_json) {
      try {
        existingProfile = JSON.parse(existingRow.profile_json) as Record<string, unknown>;
      } catch {
        existingProfile = {};
      }
    }

    if (typeof existingProfile.avatarUrl === 'string' && existingProfile.avatarUrl.trim()) {
      return;
    }

    const url = `https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(did)}`;
    const init: RequestInit =
      typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? { signal: AbortSignal.timeout(2000) }
        : {};
    const res = await fetchFn(url, init);
    if (!res.ok) return;

    const bsky = (await res.json()) as {
      displayName?: unknown;
      description?: unknown;
      avatar?: unknown;
      banner?: unknown;
    };

    const avatar = typeof bsky.avatar === 'string' ? bsky.avatar.trim() : '';
    const displayName = typeof bsky.displayName === 'string' ? bsky.displayName.trim() : '';
    const bio = typeof bsky.description === 'string' ? bsky.description.trim() : '';
    const banner = typeof bsky.banner === 'string' ? bsky.banner.trim() : '';
    if (!avatar && !displayName) return;

    const merged: Record<string, unknown> = {
      ...existingProfile,
      ...(existingProfile.profileSource ? {} : { profileSource: 'bsky' }),
      ...(displayName && !existingProfile.displayName ? { displayName } : {}),
      ...(bio && !existingProfile.bio ? { bio } : {}),
      ...(avatar ? { avatarUrl: avatar } : {}),
      ...(banner && !existingProfile.bannerUrl ? { bannerUrl: banner } : {}),
    };

    await db
      .prepare(
        `INSERT INTO profiles (author_did, profile_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(author_did) DO UPDATE SET profile_json = excluded.profile_json, updated_at = excluded.updated_at`,
      )
      .bind(did, JSON.stringify(merged), nowMs)
      .run();
  } catch {
    // Best-effort cache; never block OAuth login if Bluesky or profiles lookup fails.
  }
}

/**
 * Routes `/oauth/*` requests, returning `null` for unknown paths.
 */
export async function handleOAuthRoute(
  request: Request,
  env: AuthEnv,
  fetchFn: FetchLike = fetch,
): Promise<Response> {
  const { pathname } = new URL(request.url);
  try {
    switch (pathname) {
      case CLIENT_METADATA_ROUTE:
        return await handleClientMetadata(request, env);
      case OAUTH_JWKS_ROUTE:
        return await handleJwks(request, env);
      case OAUTH_LOGIN_ROUTE:
        return await handleLogin(request, env, fetchFn);
      case OAUTH_CALLBACK_ROUTE:
        return await handleCallback(request, env, fetchFn);
      case OAUTH_LOGOUT_ROUTE:
        return await handleLogout(request, env);
      case OAUTH_GITHUB_LOGIN_ROUTE:
        return await handleGitHubLogin(request, env);
      case OAUTH_GITHUB_CALLBACK_ROUTE:
        return await handleGitHubCallback(request, env, fetchFn);
      default:
        return apiError(404, 'not_found');
    }
  } catch (error) {
    if (error instanceof OAuthFlowError) {
      return apiError(error.status, error.code, { message: error.message });
    }
    throw error;
  }
}
