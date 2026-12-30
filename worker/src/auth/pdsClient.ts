import type { SiteEnvironment } from '../../../site-address.d.mts';
import { siteAddress } from '../../../site-address.mjs';
import type { Outbound } from '../submissions.js';
import {
  fetchAuthServerMetadata,
  refreshOAuthTokens,
  signDpopProof,
} from './atprotoOAuth.js';
import { CLIENT_METADATA_ROUTE } from './clientMetadata.js';
import { type OAuthSessionRecord, updateOAuthSessionTokens } from './session.js';

export interface PutPdsRecordInput {
  session: OAuthSessionRecord;
  db: D1Database;
  clientPrivateJwkJson?: string;
  clientId?: string;
  siteEnv?: SiteEnvironment;
  collection: string;
  rkey: string;
  record: unknown;
  outbound?: Outbound;
}

export interface PutPdsRecordResult {
  uri: string;
  cid: string;
}

export interface PdsClientEnv {
  ATPROTO_OAUTH_JWK?: string;
  SITE_ENV?: string;
}

export class PdsClientError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(code: string, message: string, status = 502) {
    super(message);
    this.name = 'PdsClientError';
    this.code = code;
    this.status = status;
  }
}

async function isUseDpopNonceResponse(response: Response): Promise<boolean> {
  if (response.status !== 400 && response.status !== 401) return false;
  const wwwAuth = response.headers.get('www-authenticate') ?? '';
  if (wwwAuth.includes('use_dpop_nonce')) return true;
  const clone = response.clone();
  try {
    const body = (await clone.json()) as { error?: string } | null;
    return body?.error === 'use_dpop_nonce';
  } catch {
    return false;
  }
}

async function postXrpcWithDpopRetry(
  endpoint: string,
  session: OAuthSessionRecord,
  accessToken: string,
  payload: string,
  initialNonce: string | undefined,
  fetchFn: Outbound,
): Promise<{ response: Response; dpopNonce?: string }> {
  let nonce = initialNonce;

  for (let attempt = 0; attempt < 2; attempt++) {
    const dpopProof = await signDpopProof({
      privateJwk: session.dpopJwkJson,
      htm: 'POST',
      htu: endpoint,
      accessToken,
      nonce,
    });
    const response = await fetchFn(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        authorization: `DPoP ${accessToken}`,
        dpop: dpopProof,
      },
      body: payload,
    });

    const nextNonce = response.headers.get('dpop-nonce') ?? undefined;
    if (nextNonce) nonce = nextNonce;

    if (attempt === 0 && nextNonce && (await isUseDpopNonceResponse(response))) {
      continue;
    }
    return { response, dpopNonce: nonce };
  }

  throw new PdsClientError('dpop_nonce_retry_failed', 'PDS DPoP nonce retry exhausted', 502);
}

interface PdsPostRequestOptions {
  db: D1Database;
  session: OAuthSessionRecord;
  xrpcMethod: string;
  body: Record<string, unknown>;
  clientPrivateJwkJson?: string;
  clientId?: string;
  siteEnv?: SiteEnvironment;
  outbound?: Outbound;
}

async function pdsPostWithRefresh(options: PdsPostRequestOptions): Promise<Response> {
  const fetchFn: Outbound = options.outbound ?? ((url, init) => fetch(url, init));
  const endpoint = new URL(`/xrpc/${options.xrpcMethod}`, options.session.pdsUrl).toString();
  const payload = JSON.stringify(options.body);
  let accessToken = options.session.accessToken;

  let { response, dpopNonce } = await postXrpcWithDpopRetry(
    endpoint,
    options.session,
    accessToken,
    payload,
    undefined,
    fetchFn,
  );

  if (response.status === 401 && options.session.refreshToken) {
    const clientId =
      options.clientId ?? `${siteAddress(options.siteEnv).origin}${CLIENT_METADATA_ROUTE}`;
    const authServer = await fetchAuthServerMetadata(options.session.issuer, fetchFn);
    const refreshed = await refreshOAuthTokens({
      tokenEndpoint: authServer.token_endpoint,
      issuer: options.session.issuer,
      clientId,
      refreshToken: options.session.refreshToken,
      dpopPrivateJwk: options.session.dpopJwkJson,
      clientPrivateJwkJson: options.clientPrivateJwkJson,
      fetchFn,
    });

    const nextRefreshToken = refreshed.refreshToken ?? options.session.refreshToken;
    await updateOAuthSessionTokens(options.db, {
      sessionId: options.session.sessionId,
      accessToken: refreshed.accessToken,
      refreshToken: nextRefreshToken,
    });

    accessToken = refreshed.accessToken;
    ({ response } = await postXrpcWithDpopRetry(
      endpoint,
      options.session,
      accessToken,
      payload,
      dpopNonce,
      fetchFn,
    ));
  }

  return response;
}

async function parseRecordWriteResponse(
  response: Response,
  methodLabel: string,
): Promise<PutPdsRecordResult> {
  const data = (await response.json().catch(() => ({}))) as {
    uri?: string;
    cid?: string;
    error?: string;
    message?: string;
  };
  if (!response.ok || !data.uri || !data.cid) {
    throw new PdsClientError(
      'pds_write_failed',
      data.message ?? data.error ?? `PDS ${methodLabel} failed with status ${response.status}`,
      response.status === 401 ? 401 : 502,
    );
  }
  return { uri: data.uri, cid: data.cid };
}

/**
 * Writes a record to the user's PDS via `com.atproto.repo.putRecord`, handling
 * `use_dpop_nonce` retries and single-retry OAuth access token refresh on `401`.
 */
export async function putPdsRecord(input: PutPdsRecordInput): Promise<PutPdsRecordResult> {
  const response = await pdsPostWithRefresh({
    db: input.db,
    session: input.session,
    xrpcMethod: 'com.atproto.repo.putRecord',
    body: {
      repo: input.session.did,
      collection: input.collection,
      rkey: input.rkey,
      record: input.record,
    },
    clientPrivateJwkJson: input.clientPrivateJwkJson,
    clientId: input.clientId,
    siteEnv: input.siteEnv,
    outbound: input.outbound,
  });
  return parseRecordWriteResponse(response, 'putRecord');
}

/**
 * Creates a new record on the user's PDS via `com.atproto.repo.createRecord`,
 * handling `use_dpop_nonce` retries and single-retry OAuth access token refresh on `401`.
 */
export async function createPdsRecord(
  db: D1Database,
  env: PdsClientEnv,
  session: OAuthSessionRecord,
  collection: string,
  record: unknown,
  outbound?: Outbound,
): Promise<PutPdsRecordResult> {
  const response = await pdsPostWithRefresh({
    db,
    session,
    xrpcMethod: 'com.atproto.repo.createRecord',
    body: {
      repo: session.did,
      collection,
      record,
    },
    clientPrivateJwkJson: env.ATPROTO_OAUTH_JWK,
    siteEnv: env.SITE_ENV as SiteEnvironment | undefined,
    outbound,
  });
  return parseRecordWriteResponse(response, 'createRecord');
}

/**
 * Deletes a record from the user's PDS via `com.atproto.repo.deleteRecord`,
 * handling `use_dpop_nonce` retries and single-retry OAuth access token refresh on `401`.
 */
export async function deletePdsRecord(
  db: D1Database,
  env: PdsClientEnv,
  session: OAuthSessionRecord,
  collection: string,
  rkey: string,
  outbound?: Outbound,
): Promise<void> {
  const response = await pdsPostWithRefresh({
    db,
    session,
    xrpcMethod: 'com.atproto.repo.deleteRecord',
    body: {
      repo: session.did,
      collection,
      rkey,
    },
    clientPrivateJwkJson: env.ATPROTO_OAUTH_JWK,
    siteEnv: env.SITE_ENV as SiteEnvironment | undefined,
    outbound,
  });
  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as {
      error?: string;
      message?: string;
    };
    throw new PdsClientError(
      'pds_delete_failed',
      data.message ?? data.error ?? `PDS deleteRecord failed with status ${response.status}`,
      response.status === 401 ? 401 : 502,
    );
  }
}
