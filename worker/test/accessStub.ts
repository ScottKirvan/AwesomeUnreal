import { generateKeyPairSync, type KeyObject, sign } from 'node:crypto';
import type { Outbound } from '../src/github.js';

export const TEAM_DOMAIN = 'https://awesome-test.cloudflareaccess.com';
export const AUDIENCE = 'aud-tag-0123456789abcdef0123456789abcdef0123456789abcdef0123456789';
export const CERTS_URL = `${TEAM_DOMAIN}/cdn-cgi/access/certs`;
export const EDITOR_EMAIL = 'editor@example.com';

export interface SigningKey {
  kid: string;
  privateKey: KeyObject;
  jwk: Record<string, unknown>;
}

export function signingKey(kid: string): SigningKey {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return { kid, privateKey, jwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' } };
}

const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

// An Access application token as Cloudflare's docs describe it: RS256, the key's kid in
// the header, and iss, aud (a list), email, iat, nbf and exp in the payload.
export function accessToken(
  key: SigningKey,
  options: { claims?: Record<string, unknown>; header?: Record<string, unknown>; now?: number; signWith?: KeyObject } = {},
): string {
  const seconds = Math.floor((options.now ?? Date.now()) / 1000);
  const header = { alg: 'RS256', kid: key.kid, typ: 'JWT', ...options.header };
  const payload = {
    aud: [AUDIENCE],
    email: EDITOR_EMAIL,
    iss: TEAM_DOMAIN,
    iat: seconds - 10,
    nbf: seconds - 10,
    exp: seconds + 3600,
    sub: 'b5a1e9d2-0000-4000-8000-000000000001',
    type: 'app',
    ...options.claims,
  };
  const input = `${part(header)}.${part(payload)}`;
  const signature = sign('RSA-SHA256', Buffer.from(input), options.signWith ?? key.privateKey).toString('base64url');
  return `${input}.${signature}`;
}

// Stands in for the team's certs endpoint, which answers with every current key.
export function certsEndpoint(keys: () => SigningKey[]) {
  const fetched: string[] = [];
  let failing = false;
  const outbound: Outbound = async (url) => {
    fetched.push(url);
    if (url !== CERTS_URL) return new Response('not found', { status: 404 });
    if (failing) return new Response('unavailable', { status: 503 });
    const current = keys();
    return Response.json({ keys: current.map((key) => key.jwk), public_cert: {}, public_certs: [] });
  };
  return {
    outbound,
    fetched,
    fail(value: boolean) {
      failing = value;
    },
  };
}
