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

async function postPutRecordWithDpopRetry(
  endpoint: string,
  session: OAuthSessionRecord,
  accessToken: string,
  collection: string,
  rkey: string,
  record: unknown,
  initialNonce: string | undefined,
  fetchFn: Outbound,
): Promise<{ response: Response; dpopNonce?: string }> {
  let nonce = initialNonce;
  const payload = JSON.stringify({
    repo: session.did,
    collection,
    rkey,
    record,
  });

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

/**
 * Writes a record to the user's PDS via `com.atproto.repo.putRecord`, handling
 * `use_dpop_nonce` retries and single-retry OAuth access token refresh on `401`.
 */
export async function putPdsRecord(input: PutPdsRecordInput): Promise<PutPdsRecordResult> {
  const fetchFn: Outbound = input.outbound ?? ((url, init) => fetch(url, init));
  const endpoint = new URL('/xrpc/com.atproto.repo.putRecord', input.session.pdsUrl).toString();
  let accessToken = input.session.accessToken;

  let { response, dpopNonce } = await postPutRecordWithDpopRetry(
    endpoint,
    input.session,
    accessToken,
    input.collection,
    input.rkey,
    input.record,
    undefined,
    fetchFn,
  );

  if (response.status === 401 && input.session.refreshToken) {
    const clientId = input.clientId ?? `${siteAddress(input.siteEnv).origin}${CLIENT_METADATA_ROUTE}`;
    const authServer = await fetchAuthServerMetadata(input.session.issuer, fetchFn);
    const refreshed = await refreshOAuthTokens({
      tokenEndpoint: authServer.token_endpoint,
      issuer: input.session.issuer,
      clientId,
      refreshToken: input.session.refreshToken,
      dpopPrivateJwk: input.session.dpopJwkJson,
      clientPrivateJwkJson: input.clientPrivateJwkJson,
      fetchFn,
    });

    const nextRefreshToken = refreshed.refreshToken ?? input.session.refreshToken;
    await updateOAuthSessionTokens(input.db, {
      sessionId: input.session.sessionId,
      accessToken: refreshed.accessToken,
      refreshToken: nextRefreshToken,
    });

    accessToken = refreshed.accessToken;
    ({ response } = await postPutRecordWithDpopRetry(
      endpoint,
      input.session,
      accessToken,
      input.collection,
      input.rkey,
      input.record,
      dpopNonce,
      fetchFn,
    ));
  }

  const data = (await response.json().catch(() => ({}))) as {
    uri?: string;
    cid?: string;
    error?: string;
    message?: string;
  };
  if (!response.ok || !data.uri || !data.cid) {
    throw new PdsClientError(
      'pds_write_failed',
      data.message ?? data.error ?? `PDS putRecord failed with status ${response.status}`,
      response.status === 401 ? 401 : 502,
    );
  }

  return { uri: data.uri, cid: data.cid };
}
