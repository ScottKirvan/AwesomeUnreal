import type { Outbound } from '../github.js';

// Verifies the Cloudflare Access application token the edge adds to every request it lets
// through (Cf-Access-Jwt-Assertion), as Cloudflare's "Validate JWTs" page describes:
// RS256 against the team's keys at <team domain>/cdn-cgi/access/certs, matched by kid;
// iss is the team domain, aud contains the application's AUD tag, exp is in the future
// and nbf is not.
// https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/

export const ACCESS_JWT_HEADER = 'cf-access-jwt-assertion';

// Access rotates its signing key every 6 weeks and keeps the previous one valid for 7 days,
// so keys an hour old are still good; a token naming a key the cache lacks triggers an
// early refetch, at most once a minute so forged kids can't make every request fetch.
// `[Proposed — unconfirmed]`
export const KEYS_MAX_AGE_MS = 60 * 60 * 1000;
export const UNKNOWN_KEY_REFETCH_MS = 60 * 1000;
export const CERTS_TIMEOUT_MS = 5000;

export interface AccessConfig {
  teamDomain: string;
  audience: string;
}

export type AccessResult =
  | { ok: true; email: string }
  | {
      ok: false;
      reason:
        | 'malformed'
        | 'unknown_key'
        | 'bad_signature'
        | 'wrong_issuer'
        | 'wrong_audience'
        | 'expired'
        | 'not_yet_valid'
        | 'no_email'
        | 'keys_unavailable';
    };

const TEAM_DOMAIN = /^https:\/\/[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.cloudflareaccess\.com$/;

export function accessConfig(env: { ACCESS_TEAM_DOMAIN?: string; ACCESS_AUD?: string }): AccessConfig | null {
  const teamDomain = env.ACCESS_TEAM_DOMAIN?.trim().toLowerCase().replace(/\/$/, '') ?? '';
  const audience = env.ACCESS_AUD?.trim() ?? '';
  if (!TEAM_DOMAIN.test(teamDomain) || audience === '') return null;
  return { teamDomain, audience };
}

interface KeyCache {
  teamDomain: string;
  keys: Map<string, CryptoKey>;
  fetchedAt: number;
}

let cache: KeyCache | null = null;
let lastAttempt: { teamDomain: string; at: number } | null = null;
let inFlight: { teamDomain: string; promise: Promise<KeyCache | null> } | null = null;

export function forgetAccessKeys(): void {
  cache = null;
  lastAttempt = null;
  inFlight = null;
}

const ALGORITHM = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' } as const;

async function fetchKeys(teamDomain: string, outbound: Outbound, now: number): Promise<KeyCache | null> {
  lastAttempt = { teamDomain, at: now };
  try {
    const response = await outbound(`${teamDomain}/cdn-cgi/access/certs`, {
      method: 'GET',
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(CERTS_TIMEOUT_MS),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    const body = (await response.json()) as { keys?: unknown };
    if (!Array.isArray(body.keys)) return null;
    const keys = new Map<string, CryptoKey>();
    for (const jwk of body.keys as Record<string, unknown>[]) {
      if (jwk?.kty !== 'RSA' || typeof jwk.kid !== 'string' || typeof jwk.n !== 'string' || typeof jwk.e !== 'string') continue;
      const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, ALGORITHM, false, ['verify']);
      keys.set(jwk.kid, key);
    }
    return keys.size > 0 ? { teamDomain, keys, fetchedAt: now } : null;
  } catch {
    return null;
  }
}

// One fetch at a time per isolate: requests that arrive while it runs wait for it.
async function refresh(teamDomain: string, outbound: Outbound, now: number): Promise<void> {
  if (inFlight?.teamDomain !== teamDomain) {
    const promise = fetchKeys(teamDomain, outbound, now).finally(() => {
      if (inFlight?.promise === promise) inFlight = null;
    });
    inFlight = { teamDomain, promise };
  }
  const fetched = await inFlight.promise;
  if (fetched) cache = fetched;
}

async function keyFor(kid: string, teamDomain: string, outbound: Outbound, now: number): Promise<CryptoKey | 'unknown' | 'unavailable'> {
  const cached = () => (cache?.teamDomain === teamDomain ? cache : null);
  const before = cached();
  const sinceAttempt = now - (lastAttempt?.teamDomain === teamDomain ? lastAttempt.at : -Infinity);
  const outdated = before !== null && (now - before.fetchedAt > KEYS_MAX_AGE_MS || !before.keys.has(kid));
  if (before === null || (outdated && sinceAttempt > UNKNOWN_KEY_REFETCH_MS)) await refresh(teamDomain, outbound, now);
  const current = cached();
  if (!current) return 'unavailable';
  return current.keys.get(kid) ?? 'unknown';
}

function decodeSegment(segment: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]+$/.test(segment)) return null;
  try {
    const base64 = segment.replace(/-/g, '+').replace(/_/g, '/');
    return Uint8Array.from(atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4)), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

function decodeJson(segment: string): Record<string, unknown> | null {
  const bytes = decodeSegment(segment);
  if (!bytes) return null;
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function verifyAccessJwt(token: string, config: AccessConfig, outbound: Outbound, now: number = Date.now()): Promise<AccessResult> {
  const parts = token.split('.');
  if (parts.length !== 3) return { ok: false, reason: 'malformed' };
  const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];
  const header = decodeJson(headerPart);
  const payload = decodeJson(payloadPart);
  const signature = decodeSegment(signaturePart);
  if (!header || !payload || !signature || header.alg !== 'RS256' || typeof header.kid !== 'string') {
    return { ok: false, reason: 'malformed' };
  }

  const key = await keyFor(header.kid, config.teamDomain, outbound, now);
  if (key === 'unavailable') return { ok: false, reason: 'keys_unavailable' };
  if (key === 'unknown') return { ok: false, reason: 'unknown_key' };
  const signed = await crypto.subtle.verify(ALGORITHM, key, signature, new TextEncoder().encode(`${headerPart}.${payloadPart}`));
  if (!signed) return { ok: false, reason: 'bad_signature' };

  const seconds = now / 1000;
  if (payload.iss !== config.teamDomain) return { ok: false, reason: 'wrong_issuer' };
  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!audiences.includes(config.audience)) return { ok: false, reason: 'wrong_audience' };
  if (typeof payload.exp !== 'number' || payload.exp <= seconds) return { ok: false, reason: 'expired' };
  if (payload.nbf !== undefined && (typeof payload.nbf !== 'number' || payload.nbf > seconds)) return { ok: false, reason: 'not_yet_valid' };
  if (typeof payload.email !== 'string' || payload.email.trim() === '') return { ok: false, reason: 'no_email' };
  return { ok: true, email: payload.email.trim().toLowerCase() };
}
