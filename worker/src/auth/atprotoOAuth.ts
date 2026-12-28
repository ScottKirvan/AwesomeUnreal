const encoder = new TextEncoder();
const decoder = new TextDecoder();

export interface PublicEcJwk {
  kty: 'EC';
  crv: 'P-256';
  x: string;
  y: string;
  alg?: string;
  use?: string;
  kid?: string;
}

export interface PrivateEcJwk extends PublicEcJwk {
  d: string;
  key_ops?: string[];
  ext?: boolean;
}

export interface PublicJwks {
  keys: PublicEcJwk[];
}

export interface PkcePair {
  verifier: string;
  challenge: string;
  method: 'S256';
}

export interface DpopKeyPair {
  privateJwk: PrivateEcJwk;
  publicJwk: PublicEcJwk;
  privateJwkJson: string;
}

export interface AuthServerMetadata {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  pushed_authorization_request_endpoint: string;
}

export interface ResolvedIdentity {
  did: string;
  handle: string | null;
  pdsUrl: string;
}

export interface ParResult {
  requestUri: string;
  expiresIn: number;
  dpopNonce?: string;
}

export interface TokenExchangeResult {
  accessToken: string;
  refreshToken: string | null;
  expiresIn: number | null;
  sub: string;
  dpopNonce?: string;
}

import type { Outbound } from '../submissions.js';

export type FetchLike = Outbound;

export class OAuthFlowError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'OAuthFlowError';
    this.code = code;
    this.status = status;
  }
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function encodeJsonBase64Url(value: unknown): string {
  return toBase64Url(encoder.encode(JSON.stringify(value)));
}

function randomBase64Url(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
}

function parsePrivateEcJwk(jwkJson: string): PrivateEcJwk {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jwkJson);
  } catch {
    throw new OAuthFlowError('invalid_jwk', 'OAuth JWK is not valid JSON', 500);
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new OAuthFlowError('invalid_jwk', 'OAuth JWK must be an object', 500);
  }
  const jwk = parsed as Partial<PrivateEcJwk>;
  if (jwk.kty !== 'EC' || jwk.crv !== 'P-256' || typeof jwk.x !== 'string' || typeof jwk.y !== 'string' || typeof jwk.d !== 'string') {
    throw new OAuthFlowError('invalid_jwk', 'OAuth JWK must be an EC P-256 private key', 500);
  }
  return jwk as PrivateEcJwk;
}

function stripPrivateFields(jwk: PrivateEcJwk, includeMetadata: boolean): PublicEcJwk {
  const pub: PublicEcJwk = {
    kty: 'EC',
    crv: 'P-256',
    x: jwk.x,
    y: jwk.y,
  };
  if (includeMetadata) {
    pub.use = jwk.use ?? 'sig';
    pub.alg = jwk.alg ?? 'ES256';
    if (jwk.kid) pub.kid = jwk.kid;
  }
  return pub;
}

/**
 * Exports a public JWKS document from a private EC P-256 JWK JSON string, stripping `d`.
 */
export function exportPublicJwks(privateJwkJson?: string): PublicJwks {
  if (!privateJwkJson || !privateJwkJson.trim()) {
    return { keys: [] };
  }
  const jwk = parsePrivateEcJwk(privateJwkJson);
  return { keys: [stripPrivateFields(jwk, true)] };
}

/**
 * Generates a PKCE S256 verifier/challenge pair.
 */
export async function generatePkcePair(): Promise<PkcePair> {
  const verifier = randomBase64Url(32);
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(verifier));
  return {
    verifier,
    challenge: toBase64Url(new Uint8Array(digest)),
    method: 'S256',
  };
}

/**
 * Generates an ephemeral EC P-256 DPoP key pair as JWK.
 */
export async function generateDpopKeyPair(): Promise<DpopKeyPair> {
  const keyPair = (await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const privateJwk = (await crypto.subtle.exportKey('jwk', keyPair.privateKey)) as PrivateEcJwk;
  const publicJwk = stripPrivateFields(privateJwk, false);
  return {
    privateJwk,
    publicJwk,
    privateJwkJson: JSON.stringify(privateJwk),
  };
}

async function signEs256Jwt(
  header: Record<string, unknown>,
  payload: Record<string, unknown>,
  privateJwk: PrivateEcJwk,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    'jwk',
    privateJwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const signingInput = `${encodeJsonBase64Url(header)}.${encodeJsonBase64Url(payload)}`;
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    encoder.encode(signingInput),
  );
  return `${signingInput}.${toBase64Url(new Uint8Array(signature))}`;
}

function normalizeHtu(htu: string): string {
  const url = new URL(htu);
  url.search = '';
  url.hash = '';
  return url.toString();
}

export interface SignDpopProofInput {
  privateJwk: PrivateEcJwk | string;
  htm: string;
  htu: string;
  nonce?: string;
  accessToken?: string;
  nowMs?: number;
}

/**
 * Signs an RFC 9449 `dpop+jwt` proof with ES256.
 */
export async function signDpopProof(input: SignDpopProofInput): Promise<string> {
  const privateJwk = typeof input.privateJwk === 'string' ? parsePrivateEcJwk(input.privateJwk) : input.privateJwk;
  const publicJwk = stripPrivateFields(privateJwk, false);
  const nowSec = Math.floor((input.nowMs ?? Date.now()) / 1000);

  const payload: Record<string, unknown> = {
    jti: randomBase64Url(16),
    htm: input.htm.toUpperCase(),
    htu: normalizeHtu(input.htu),
    iat: nowSec,
  };
  if (input.nonce) {
    payload.nonce = input.nonce;
  }
  if (input.accessToken) {
    const athDigest = await crypto.subtle.digest('SHA-256', encoder.encode(input.accessToken));
    payload.ath = toBase64Url(new Uint8Array(athDigest));
  }

  return signEs256Jwt(
    { typ: 'dpop+jwt', alg: 'ES256', jwk: publicJwk },
    payload,
    privateJwk,
  );
}

export interface SignClientAssertionInput {
  privateJwkJson: string;
  clientId: string;
  audience: string;
  nowMs?: number;
}

/**
 * Signs an RFC 7523 `private_key_jwt` client assertion with ES256.
 */
export async function signClientAssertion(input: SignClientAssertionInput): Promise<string> {
  const privateJwk = parsePrivateEcJwk(input.privateJwkJson);
  const nowSec = Math.floor((input.nowMs ?? Date.now()) / 1000);

  const header: Record<string, unknown> = { typ: 'JWT', alg: 'ES256' };
  if (privateJwk.kid) {
    header.kid = privateJwk.kid;
  }

  const payload = {
    iss: input.clientId,
    sub: input.clientId,
    aud: input.audience,
    jti: randomBase64Url(16),
    iat: nowSec,
    exp: nowSec + 60,
  };

  return signEs256Jwt(header, payload, privateJwk);
}

function didDocumentUrl(did: string): string {
  if (did.startsWith('did:plc:')) {
    return `https://plc.directory/${encodeURIComponent(did)}`;
  }
  if (did.startsWith('did:web:')) {
    const parts = did.slice('did:web:'.length).split(':').map(decodeURIComponent);
    const host = parts[0];
    if (!host) throw new OAuthFlowError('invalid_did', 'Invalid did:web identifier', 400);
    if (parts.length === 1) {
      return `https://${host}/.well-known/did.json`;
    }
    return `https://${host}/${parts.slice(1).join('/')}/did.json`;
  }
  throw new OAuthFlowError('unsupported_did', `Unsupported DID method: ${did}`, 400);
}

async function fetchJson<T>(url: string, fetchFn: FetchLike, errorCode: string): Promise<T> {
  const response = await fetchFn(url, { headers: { accept: 'application/json' } });
  if (!response.ok) {
    throw new OAuthFlowError(errorCode, `Failed to fetch ${url} (${response.status})`, 502);
  }
  return (await response.json()) as T;
}

interface DidDocument {
  id?: string;
  alsoKnownAs?: string[];
  service?: Array<{
    id?: string;
    type?: string;
    serviceEndpoint?: string;
  }>;
}

function extractPdsUrl(doc: DidDocument, did: string): string {
  const service = doc.service?.find(
    (s) => s.id === '#atproto_pds' || s.id === `${did}#atproto_pds` || s.type === 'AtprotoPersonalDataServer',
  );
  if (!service?.serviceEndpoint) {
    throw new OAuthFlowError('missing_pds', `DID document for ${did} has no #atproto_pds service`, 502);
  }
  const parsed = new URL(service.serviceEndpoint);
  if (parsed.protocol !== 'https:' && parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') {
    throw new OAuthFlowError('invalid_pds', 'PDS service endpoint must use HTTPS', 502);
  }
  return parsed.origin;
}

function extractHandleFromDidDoc(doc: DidDocument): string | null {
  const aka = doc.alsoKnownAs?.find((entry) => entry.startsWith('at://'));
  return aka ? aka.slice('at://'.length) : null;
}

async function resolveHandleToDid(handle: string, fetchFn: FetchLike): Promise<string> {
  const normalized = handle.trim().replace(/^@/, '').toLowerCase();
  if (!normalized || !normalized.includes('.') || /[\s/\\]/.test(normalized)) {
    throw new OAuthFlowError('invalid_handle', 'Invalid ATProto handle', 400);
  }

  try {
    const wellKnown = await fetchFn(`https://${normalized}/.well-known/atproto-did`, {});
    if (wellKnown.ok) {
      const text = (await wellKnown.text()).trim();
      if (text.startsWith('did:')) return text;
    }
  } catch {
    // Fall through to XRPC handle resolution.
  }

  const xrpcUrl = `https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(normalized)}`;
  const data = await fetchJson<{ did?: string }>(xrpcUrl, fetchFn, 'handle_resolution_failed');
  if (!data.did || !data.did.startsWith('did:')) {
    throw new OAuthFlowError('handle_resolution_failed', `Could not resolve handle ${normalized}`, 400);
  }
  return data.did;
}

/**
 * Resolves an ATProto handle or DID to `{ did, handle, pdsUrl }`.
 */
export async function resolveIdentity(
  identifier: string,
  fetchFn: FetchLike = fetch,
): Promise<ResolvedIdentity> {
  const trimmed = identifier.trim();
  if (!trimmed) {
    throw new OAuthFlowError('invalid_handle', 'Handle or DID is required', 400);
  }

  const isDid = trimmed.startsWith('did:');
  const did = isDid ? trimmed : await resolveHandleToDid(trimmed, fetchFn);
  const doc = await fetchJson<DidDocument>(didDocumentUrl(did), fetchFn, 'did_resolution_failed');
  const pdsUrl = extractPdsUrl(doc, did);
  const handle = isDid ? extractHandleFromDidDoc(doc) : trimmed.replace(/^@/, '').toLowerCase();

  return { did, handle, pdsUrl };
}

/**
 * Discovers the ATProto OAuth authorization server metadata for a PDS URL.
 */
export async function discoverAuthServer(
  pdsUrl: string,
  fetchFn: FetchLike = fetch,
): Promise<AuthServerMetadata> {
  const protectedResourceUrl = new URL('/.well-known/oauth-protected-resource', pdsUrl).toString();
  const protectedResource = await fetchJson<{ authorization_servers?: string[] }>(
    protectedResourceUrl,
    fetchFn,
    'oauth_discovery_failed',
  );
  const authServerOrigin = protectedResource.authorization_servers?.[0];
  if (!authServerOrigin) {
    throw new OAuthFlowError('oauth_discovery_failed', 'PDS protected resource metadata has no authorization_servers', 502);
  }
  return fetchAuthServerMetadata(authServerOrigin, fetchFn);
}

/**
 * Fetches `/.well-known/oauth-authorization-server` for an authorization server issuer.
 */
export async function fetchAuthServerMetadata(
  issuerUrl: string,
  fetchFn: FetchLike = fetch,
): Promise<AuthServerMetadata> {
  const metadataUrl = new URL('/.well-known/oauth-authorization-server', issuerUrl).toString();
  const meta = await fetchJson<Partial<AuthServerMetadata>>(metadataUrl, fetchFn, 'oauth_discovery_failed');
  if (
    !meta.issuer ||
    !meta.authorization_endpoint ||
    !meta.token_endpoint ||
    !meta.pushed_authorization_request_endpoint
  ) {
    throw new OAuthFlowError('oauth_discovery_failed', 'Incomplete OAuth authorization server metadata', 502);
  }
  if (new URL(meta.issuer).origin !== new URL(issuerUrl).origin) {
    throw new OAuthFlowError('oauth_discovery_failed', 'Authorization server issuer mismatch', 502);
  }
  return {
    issuer: meta.issuer,
    authorization_endpoint: meta.authorization_endpoint,
    token_endpoint: meta.token_endpoint,
    pushed_authorization_request_endpoint: meta.pushed_authorization_request_endpoint,
  };
}

async function postWithDpopRetry(
  endpoint: string,
  buildBody: () => Promise<URLSearchParams>,
  dpopPrivateJwk: PrivateEcJwk,
  initialNonce: string | undefined,
  fetchFn: FetchLike,
): Promise<{ response: Response; dpopNonce?: string }> {
  let nonce = initialNonce;
  for (let attempt = 0; attempt < 2; attempt++) {
    const dpopProof = await signDpopProof({
      privateJwk: dpopPrivateJwk,
      htm: 'POST',
      htu: endpoint,
      nonce,
    });
    const body = await buildBody();
    const response = await fetchFn(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
        dpop: dpopProof,
      },
      body: body.toString(),
    });

    const nextNonce = response.headers.get('dpop-nonce') ?? undefined;
    if (nextNonce) nonce = nextNonce;

    if ((response.status === 400 || response.status === 401) && attempt === 0 && nextNonce) {
      const clone = response.clone();
      let errorBody: { error?: string } | null = null;
      try {
        errorBody = (await clone.json()) as { error?: string };
      } catch {
        errorBody = null;
      }
      if (errorBody?.error === 'use_dpop_nonce') {
        continue;
      }
    }
    return { response, dpopNonce: nonce };
  }
  throw new OAuthFlowError('dpop_nonce_retry_failed', 'DPoP nonce retry exhausted', 502);
}

export interface PushAuthorizationRequestInput {
  parEndpoint: string;
  issuer: string;
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  dpopPrivateJwk: PrivateEcJwk;
  loginHint?: string;
  scope?: string;
  clientPrivateJwkJson?: string;
  fetchFn?: FetchLike;
}

/**
 * Sends a Pushed Authorization Request (PAR) with single-retry on `use_dpop_nonce`.
 */
export async function pushAuthorizationRequest(input: PushAuthorizationRequestInput): Promise<ParResult> {
  const fetchFn = input.fetchFn ?? fetch;
  const { response, dpopNonce } = await postWithDpopRetry(
    input.parEndpoint,
    async () => {
      const params = new URLSearchParams({
        response_type: 'code',
        client_id: input.clientId,
        redirect_uri: input.redirectUri,
        state: input.state,
        code_challenge: input.codeChallenge,
        code_challenge_method: 'S256',
        scope: input.scope ?? 'atproto transition:generic',
      });
      if (input.loginHint) params.set('login_hint', input.loginHint);
      if (input.clientPrivateJwkJson) {
        const assertion = await signClientAssertion({
          privateJwkJson: input.clientPrivateJwkJson,
          clientId: input.clientId,
          audience: input.issuer,
        });
        params.set('client_assertion_type', 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer');
        params.set('client_assertion', assertion);
      }
      return params;
    },
    input.dpopPrivateJwk,
    undefined,
    fetchFn,
  );

  const data = (await response.json().catch(() => ({}))) as {
    request_uri?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };
  if (!response.ok || !data.request_uri) {
    throw new OAuthFlowError(
      'par_failed',
      data.error_description ?? data.error ?? `PAR failed with status ${response.status}`,
      502,
    );
  }
  return {
    requestUri: data.request_uri,
    expiresIn: typeof data.expires_in === 'number' ? data.expires_in : 60,
    dpopNonce,
  };
}

export interface ExchangeAuthorizationCodeInput {
  tokenEndpoint: string;
  issuer: string;
  clientId: string;
  redirectUri: string;
  code: string;
  codeVerifier: string;
  dpopPrivateJwk: PrivateEcJwk | string;
  dpopNonce?: string;
  clientPrivateJwkJson?: string;
  fetchFn?: FetchLike;
}

/**
 * Exchanges an authorization code for DPoP-bound tokens with single-retry on `use_dpop_nonce`.
 */
export async function exchangeAuthorizationCode(
  input: ExchangeAuthorizationCodeInput,
): Promise<TokenExchangeResult> {
  const fetchFn = input.fetchFn ?? fetch;
  const privateJwk =
    typeof input.dpopPrivateJwk === 'string' ? parsePrivateEcJwk(input.dpopPrivateJwk) : input.dpopPrivateJwk;

  const { response, dpopNonce } = await postWithDpopRetry(
    input.tokenEndpoint,
    async () => {
      const params = new URLSearchParams({
        grant_type: 'authorization_code',
        code: input.code,
        redirect_uri: input.redirectUri,
        client_id: input.clientId,
        code_verifier: input.codeVerifier,
      });
      if (input.clientPrivateJwkJson) {
        const assertion = await signClientAssertion({
          privateJwkJson: input.clientPrivateJwkJson,
          clientId: input.clientId,
          audience: input.issuer,
        });
        params.set('client_assertion_type', 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer');
        params.set('client_assertion', assertion);
      }
      return params;
    },
    privateJwk,
    input.dpopNonce,
    fetchFn,
  );

  const data = (await response.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    sub?: string;
    error?: string;
    error_description?: string;
  };
  if (!response.ok || !data.access_token || !data.sub || !data.sub.startsWith('did:')) {
    throw new OAuthFlowError(
      'token_exchange_failed',
      data.error_description ?? data.error ?? `Token exchange failed with status ${response.status}`,
      502,
    );
  }

  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? null,
    expiresIn: typeof data.expires_in === 'number' ? data.expires_in : null,
    sub: data.sub,
    dpopNonce,
  };
}

export interface RefreshTokensInput {
  tokenEndpoint: string;
  issuer: string;
  clientId: string;
  refreshToken: string;
  dpopPrivateJwk: PrivateEcJwk | string;
  dpopNonce?: string;
  clientPrivateJwkJson?: string;
  fetchFn?: FetchLike;
}

export interface RefreshTokensResult {
  accessToken: string;
  refreshToken: string | null;
  expiresIn: number | null;
  dpopNonce?: string;
}

/**
 * Refreshes DPoP-bound OAuth tokens using `grant_type=refresh_token` with single-retry on `use_dpop_nonce`.
 */
export async function refreshOAuthTokens(input: RefreshTokensInput): Promise<RefreshTokensResult> {
  const fetchFn = input.fetchFn ?? fetch;
  const privateJwk =
    typeof input.dpopPrivateJwk === 'string' ? parsePrivateEcJwk(input.dpopPrivateJwk) : input.dpopPrivateJwk;

  const { response, dpopNonce } = await postWithDpopRetry(
    input.tokenEndpoint,
    async () => {
      const params = new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: input.refreshToken,
        client_id: input.clientId,
      });
      if (input.clientPrivateJwkJson) {
        const assertion = await signClientAssertion({
          privateJwkJson: input.clientPrivateJwkJson,
          clientId: input.clientId,
          audience: input.issuer,
        });
        params.set('client_assertion_type', 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer');
        params.set('client_assertion', assertion);
      }
      return params;
    },
    privateJwk,
    input.dpopNonce,
    fetchFn,
  );

  const data = (await response.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };
  if (!response.ok || !data.access_token) {
    throw new OAuthFlowError(
      'token_refresh_failed',
      data.error_description ?? data.error ?? `Token refresh failed with status ${response.status}`,
      response.status === 400 || response.status === 401 ? 401 : 502,
    );
  }

  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? null,
    expiresIn: typeof data.expires_in === 'number' ? data.expires_in : null,
    dpopNonce,
  };
}

export function decodeJwtPayload(jwt: string): Record<string, unknown> | null {
  const parts = jwt.split('.');
  if (parts.length !== 3) return null;
  const padded = parts[1].replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (parts[1].length % 4)) % 4);
  try {
    return JSON.parse(decoder.decode(Uint8Array.from(atob(padded), (c) => c.charCodeAt(0)))) as Record<string, unknown>;
  } catch {
    return null;
  }
}
