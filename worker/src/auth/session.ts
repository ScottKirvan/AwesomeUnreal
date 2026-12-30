import { resolveIdentity, type FetchLike } from './atprotoOAuth.js';

const HOST_COOKIE_NAME = '__Host-au_session';
const LOCAL_COOKIE_NAME = 'au_session';
export const SIGNED_IN_COOKIE_NAME = 'au_signed_in';
const DEFAULT_SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export type AccountStatus = 'active' | 'suspended';

export interface AccountRecord {
  did: string;
  status: AccountStatus;
  createdAt: string;
}

export interface SaveOAuthStateInput {
  state: string;
  pkceVerifier: string;
  did?: string | null;
  issuer: string;
  dpopJwkJson: string;
  returnTo?: string | null;
  expiresAt: string;
  createdAt?: string;
}

export interface OAuthStateRecord {
  state: string;
  pkceVerifier: string;
  did: string | null;
  issuer: string;
  dpopJwkJson: string;
  returnTo: string | null;
  expiresAt: string;
  createdAt: string;
}

export interface CreateOAuthSessionInput {
  sessionId: string;
  did: string;
  handle?: string | null;
  pdsUrl: string;
  issuer: string;
  accessToken: string;
  refreshToken?: string | null;
  dpopJwkJson: string;
  expiresAt: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface OAuthSessionRecord {
  sessionId: string;
  did: string;
  handle: string | null;
  pdsUrl: string;
  issuer: string;
  accessToken: string;
  refreshToken: string | null;
  dpopJwkJson: string;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

async function importHmacKey(secret: string, usage: 'sign' | 'verify'): Promise<CryptoKey> {
  if (!secret) throw new Error('Session secret must not be empty');
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [usage]);
}

function isLocalHttp(url: URL): boolean {
  return url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
}

export function sessionCookieName(originOrUrl: string): string {
  const url = new URL(originOrUrl);
  if (url.protocol === 'https:') return HOST_COOKIE_NAME;
  if (isLocalHttp(url)) return LOCAL_COOKIE_NAME;
  throw new Error(`Unsupported session cookie origin: ${originOrUrl}`);
}

/**
 * Signs a session ID into an HMAC-SHA256 token with an embedded expiration timestamp.
 */
export async function signSessionToken(
  sessionId: string,
  secret: string,
  ttlSeconds = DEFAULT_SESSION_TTL_SECONDS,
  nowMs = Date.now(),
): Promise<string> {
  const exp = nowMs + ttlSeconds * 1000;
  const payload = toBase64Url(encoder.encode(JSON.stringify({ sid: sessionId, exp })));
  const key = await importHmacKey(secret, 'sign');
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(payload));
  return `${payload}.${toBase64Url(new Uint8Array(signature))}`;
}

/**
 * Verifies an HMAC-SHA256 session token and returns its session ID if valid and unexpired.
 */
export async function verifySessionToken(
  token: string,
  secret: string,
  nowMs = Date.now(),
): Promise<string | null> {
  if (!token || !secret) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadPart, sigPart] = parts;
  const sigBytes = fromBase64Url(sigPart);
  const payloadBytes = fromBase64Url(payloadPart);
  if (!sigBytes || !payloadBytes) return null;

  const key = await importHmacKey(secret, 'verify');
  const valid = await crypto.subtle.verify('HMAC', key, sigBytes, encoder.encode(payloadPart));
  if (!valid) return null;

  try {
    const parsed = JSON.parse(decoder.decode(payloadBytes)) as { sid?: unknown; exp?: unknown };
    if (typeof parsed.sid !== 'string' || parsed.sid.length === 0) return null;
    if (typeof parsed.exp !== 'number' || !Number.isFinite(parsed.exp) || nowMs >= parsed.exp) return null;
    return parsed.sid;
  } catch {
    return null;
  }
}

export function buildSessionCookie(
  token: string,
  originOrUrl: string,
  maxAgeSeconds = DEFAULT_SESSION_TTL_SECONDS,
): string {
  const url = new URL(originOrUrl);
  const name = sessionCookieName(originOrUrl);
  const parts = [
    `${name}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
  ];
  if (url.protocol === 'https:') parts.push('Secure');
  return parts.join('; ');
}

export function buildClearSessionCookie(originOrUrl: string): string {
  const url = new URL(originOrUrl);
  const name = sessionCookieName(originOrUrl);
  const parts = [
    `${name}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
  ];
  if (url.protocol === 'https:') parts.push('Secure');
  return parts.join('; ');
}

export function buildSignedInHintCookie(
  originOrUrl: string,
  maxAgeSeconds = DEFAULT_SESSION_TTL_SECONDS,
): string {
  const url = new URL(originOrUrl);
  const parts = [
    `${SIGNED_IN_COOKIE_NAME}=1`,
    'Path=/',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
  ];
  if (url.protocol === 'https:') parts.push('Secure');
  return parts.join('; ');
}

export function buildClearSignedInHintCookie(originOrUrl: string): string {
  const url = new URL(originOrUrl);
  const parts = [
    `${SIGNED_IN_COOKIE_NAME}=`,
    'Path=/',
    'SameSite=Lax',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
  ];
  if (url.protocol === 'https:') parts.push('Secure');
  return parts.join('; ');
}

export function readSessionCookie(request: Request, originOrUrl = request.url): string | null {
  const header = request.headers.get('cookie');
  if (!header) return null;
  const targetName = sessionCookieName(originOrUrl);
  for (const segment of header.split(';')) {
    const idx = segment.indexOf('=');
    if (idx === -1) continue;
    const name = segment.slice(0, idx).trim();
    if (name === targetName) {
      const value = segment.slice(idx + 1).trim();
      return value.length > 0 ? value : null;
    }
  }
  return null;
}

export async function saveOAuthState(db: D1Database, input: SaveOAuthStateInput): Promise<void> {
  const createdAt = input.createdAt ?? new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO oauth_state (state, pkce_verifier, did, issuer, dpop_jwk_json, return_to, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      input.state,
      input.pkceVerifier,
      input.did ?? null,
      input.issuer,
      input.dpopJwkJson,
      input.returnTo ?? null,
      input.expiresAt,
      createdAt,
    )
    .run();
}

interface RawOAuthStateRow {
  state: string;
  pkce_verifier: string;
  did: string | null;
  issuer: string;
  dpop_jwk_json: string;
  return_to: string | null;
  expires_at: string;
  created_at: string;
}

/**
 * Atomically deletes and returns an OAuth state row if it exists and has not expired.
 */
export async function consumeOAuthState(
  db: D1Database,
  state: string,
  nowIso = new Date().toISOString(),
): Promise<OAuthStateRecord | null> {
  const row = await db
    .prepare(
      `DELETE FROM oauth_state
       WHERE state = ?
       RETURNING state, pkce_verifier, did, issuer, dpop_jwk_json, return_to, expires_at, created_at`,
    )
    .bind(state)
    .first<RawOAuthStateRow>();

  if (!row || row.expires_at <= nowIso) return null;
  return {
    state: row.state,
    pkceVerifier: row.pkce_verifier,
    did: row.did,
    issuer: row.issuer,
    dpopJwkJson: row.dpop_jwk_json,
    returnTo: row.return_to,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
  };
}

interface RawAccountRow {
  did: string;
  status: AccountStatus;
  created_at: string;
}

export async function upsertAccount(
  db: D1Database,
  did: string,
  createdAt = new Date().toISOString(),
  handle?: string | null,
): Promise<AccountRecord> {
  const normalizedHandle = handle?.trim() || null;
  await db
    .prepare(
      `INSERT INTO accounts (did, handle, status, created_at)
       VALUES (?, ?, 'active', ?)
       ON CONFLICT(did) DO UPDATE SET handle = COALESCE(NULLIF(excluded.handle, ''), accounts.handle)`,
    )
    .bind(did, normalizedHandle, createdAt)
    .run();

  const row = await db
    .prepare(`SELECT did, status, created_at FROM accounts WHERE did = ?`)
    .bind(did)
    .first<RawAccountRow>();

  if (!row) throw new Error(`Failed to upsert account ${did}`);
  return { did: row.did, status: row.status, createdAt: row.created_at };
}

const MAX_HANDLE_BACKFILL_PER_REQUEST = 10;

/**
 * Best-effort backfill of missing `accounts.handle` values via ATProto DID resolution.
 * Mutates `row.handle` in place for up to 10 missing rows and persists resolved handles to D1.
 */
export async function backfillMissingAccountHandles<T extends { did: string; handle: string | null }>(
  db: D1Database,
  rows: T[],
  fetchFn: FetchLike = fetch,
): Promise<T[]> {
  const missing = rows.filter((row) => !row.handle).slice(0, MAX_HANDLE_BACKFILL_PER_REQUEST);
  if (missing.length === 0) return rows;

  await Promise.allSettled(
    missing.map(async (row) => {
      const identity = await resolveIdentity(row.did, fetchFn);
      const handle = identity.handle?.trim();
      if (!handle) return;
      row.handle = handle;
      await db
        .prepare('UPDATE accounts SET handle = ? WHERE did = ? AND handle IS NULL')
        .bind(handle, row.did)
        .run();
    }),
  );

  return rows;
}

interface RawOAuthSessionRow {
  session_id: string;
  did: string;
  handle: string | null;
  pds_url: string;
  issuer: string;
  access_token: string;
  refresh_token: string | null;
  dpop_jwk_json: string;
  expires_at: string;
  created_at: string;
  updated_at: string;
}

function mapSessionRow(row: RawOAuthSessionRow): OAuthSessionRecord {
  return {
    sessionId: row.session_id,
    did: row.did,
    handle: row.handle,
    pdsUrl: row.pds_url,
    issuer: row.issuer,
    accessToken: row.access_token,
    refreshToken: row.refresh_token,
    dpopJwkJson: row.dpop_jwk_json,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function createOAuthSession(db: D1Database, input: CreateOAuthSessionInput): Promise<OAuthSessionRecord> {
  const now = new Date().toISOString();
  const createdAt = input.createdAt ?? now;
  const updatedAt = input.updatedAt ?? createdAt;

  await db
    .prepare(
      `INSERT INTO oauth_sessions (
         session_id, did, handle, pds_url, issuer, access_token, refresh_token,
         dpop_jwk_json, expires_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      input.sessionId,
      input.did,
      input.handle ?? null,
      input.pdsUrl,
      input.issuer,
      input.accessToken,
      input.refreshToken ?? null,
      input.dpopJwkJson,
      input.expiresAt,
      createdAt,
      updatedAt,
    )
    .run();

  return {
    sessionId: input.sessionId,
    did: input.did,
    handle: input.handle ?? null,
    pdsUrl: input.pdsUrl,
    issuer: input.issuer,
    accessToken: input.accessToken,
    refreshToken: input.refreshToken ?? null,
    dpopJwkJson: input.dpopJwkJson,
    expiresAt: input.expiresAt,
    createdAt,
    updatedAt,
  };
}

/**
 * Returns an active, unexpired OAuth session for an active account, or null.
 */
export async function getOAuthSession(
  db: D1Database,
  sessionId: string,
  nowIso = new Date().toISOString(),
  options: { allowSuspended?: boolean } = {},
): Promise<OAuthSessionRecord | null> {
  const statusClause = options.allowSuspended ? '' : ` AND a.status = 'active'`;
  const row = await db
    .prepare(
      `SELECT s.session_id, s.did, s.handle, s.pds_url, s.issuer, s.access_token, s.refresh_token,
              s.dpop_jwk_json, s.expires_at, s.created_at, s.updated_at
       FROM oauth_sessions s
       JOIN accounts a ON a.did = s.did
       WHERE s.session_id = ?${statusClause} AND s.expires_at > ?`,
    )
    .bind(sessionId, nowIso)
    .first<RawOAuthSessionRow>();

  return row ? mapSessionRow(row) : null;
}

export async function deleteOAuthSession(db: D1Database, sessionId: string): Promise<void> {
  await db.prepare(`DELETE FROM oauth_sessions WHERE session_id = ?`).bind(sessionId).run();
}

export async function updateOAuthSessionTokens(
  db: D1Database,
  input: {
    sessionId: string;
    accessToken: string;
    refreshToken: string | null;
    updatedAt?: string;
  },
): Promise<void> {
  const updatedAt = input.updatedAt ?? new Date().toISOString();
  await db
    .prepare(
      `UPDATE oauth_sessions
       SET access_token = ?, refresh_token = ?, updated_at = ?
       WHERE session_id = ?`,
    )
    .bind(input.accessToken, input.refreshToken, updatedAt, input.sessionId)
    .run();
}

export async function resolveSessionFromRequest(
  request: Request,
  db: D1Database,
  sessionSecret?: string,
  options: { allowSuspended?: boolean } = {},
): Promise<OAuthSessionRecord | null> {
  const rawCookie = readSessionCookie(request);
  if (!rawCookie || !sessionSecret) return null;
  const sessionId = await verifySessionToken(rawCookie, sessionSecret);
  if (!sessionId) return null;
  return getOAuthSession(db, sessionId, undefined, options);
}

export async function pruneExpiredAuthRows(
  db: D1Database,
  nowIso = new Date().toISOString(),
): Promise<{ deletedStates: number; deletedSessions: number }> {
  const stateResult = await db.prepare(`DELETE FROM oauth_state WHERE expires_at <= ?`).bind(nowIso).run();
  const sessionResult = await db.prepare(`DELETE FROM oauth_sessions WHERE expires_at <= ?`).bind(nowIso).run();
  return {
    deletedStates: stateResult.meta?.changes ?? 0,
    deletedSessions: sessionResult.meta?.changes ?? 0,
  };
}
