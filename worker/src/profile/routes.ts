import type { SiteEnvironment } from '../../../site-address.d.mts';
import { siteAddress } from '../../../site-address.mjs';
import { OAuthFlowError } from '../auth/atprotoOAuth.js';
import { CLIENT_METADATA_ROUTE } from '../auth/clientMetadata.js';
import { PdsClientError, putPdsRecord } from '../auth/pdsClient.js';
import type { AuthEnv } from '../auth/routes.js';
import { resolveSessionFromRequest } from '../auth/session.js';
import { loadSubject } from '../auth/subject.js';
import { apiError, isReadMethod, json, readBody } from '../http.js';
import { buildNsid } from '../lexicons/namespace.js';
import type { ProfileRecord } from '../lexicons/types.js';
import { validateRecord } from '../lexicons/validate.js';
import { evaluatePermission } from '../permissions.js';
import type { Outbound } from '../submissions.js';

export const API_PROFILE_ROUTE = '/api/profile';
const MAX_PROFILE_BODY_BYTES = 16 * 1024;

interface RawProfileRow {
  author_did: string;
  profile_json: string | null;
  updated_at: string;
}

async function handleGetProfile(request: Request, env: AuthEnv): Promise<Response> {
  const url = new URL(request.url);
  let targetDid = url.searchParams.get('did')?.trim() ?? '';

  if (!targetDid) {
    const session = await resolveSessionFromRequest(request, env.DB, env.SESSION_SECRET);
    if (!session) {
      return apiError(401, 'unauthenticated', { message: 'Authentication required' });
    }
    targetDid = session.did;
  }

  const row = await env.DB.prepare(
    `SELECT author_did, profile_json, updated_at FROM profiles WHERE author_did = ?`,
  )
    .bind(targetDid)
    .first<RawProfileRow>();

  let profile: ProfileRecord | null = null;
  if (row?.profile_json) {
    try {
      profile = JSON.parse(row.profile_json) as ProfileRecord;
    } catch {
      profile = null;
    }
  }

  return json(
    {
      did: targetDid,
      profile,
      updatedAt: row?.updated_at ?? null,
    },
    { headers: { 'cache-control': 'no-store' } },
  );
}

async function handlePutProfile(
  request: Request,
  env: AuthEnv,
  outbound?: Outbound,
): Promise<Response> {
  const session = await resolveSessionFromRequest(request, env.DB, env.SESSION_SECRET, {
    allowSuspended: true,
  });
  if (!session) {
    return apiError(401, 'unauthenticated', { message: 'Authentication required' });
  }

  const subject = await loadSubject(env.DB, session.did);
  const decision = evaluatePermission(subject, 'member:atproto_write');
  if (!decision.allowed) {
    return apiError(
      403,
      decision.reason === 'account_suspended' ? 'account_suspended' : 'forbidden',
      { message: 'Account is not permitted to write ATProto records' },
    );
  }

  const rawBody = await readBody(request, MAX_PROFILE_BODY_BYTES);
  if (rawBody === null) {
    return apiError(413, 'too_large', { message: 'Profile payload exceeds 16 KB limit' });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return apiError(400, 'invalid_json', { message: 'Body must be valid JSON' });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return apiError(400, 'invalid_json', { message: 'Body must be a JSON object' });
  }

  const updatedAt = new Date().toISOString();
  const inputObj = parsed as Record<string, unknown>;
  const normalizedTechStack = Array.isArray(inputObj.techStack)
    ? Array.from(
        new Set(
          inputObj.techStack
            .filter((item): item is string => typeof item === 'string')
            .map((item) => item.trim())
            .filter(Boolean),
        ),
      )
    : inputObj.techStack;
  const collection = buildNsid('profile');
  const payload = {
    ...inputObj,
    ...(normalizedTechStack !== undefined ? { techStack: normalizedTechStack } : {}),
    $type: inputObj.$type ?? collection,
    updatedAt,
  };

  const validation = validateRecord('profile', payload);
  if (!validation.ok) {
    return json(
      { error: 'validation_error', issues: validation.errors },
      { status: 400, headers: { 'cache-control': 'no-store' } },
    );
  }
  const profile = validation.value;

  const siteEnv = env.SITE_ENV as SiteEnvironment | undefined;
  const clientId = `${siteAddress(siteEnv).origin}${CLIENT_METADATA_ROUTE}`;

  let pdsResult: { uri: string; cid: string };
  try {
    pdsResult = await putPdsRecord({
      session,
      db: env.DB,
      clientPrivateJwkJson: env.ATPROTO_OAUTH_JWK,
      clientId,
      siteEnv,
      collection,
      rkey: 'self',
      record: profile,
      outbound,
    });
  } catch (error) {
    if (error instanceof PdsClientError || error instanceof OAuthFlowError) {
      return apiError(error.status, error.code, { message: error.message });
    }
    throw error;
  }

  await env.DB.prepare(
    `INSERT INTO profiles (author_did, ue_version, platforms_json, allowed_licenses_json, profile_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(author_did) DO UPDATE SET
       ue_version = excluded.ue_version,
       platforms_json = excluded.platforms_json,
       allowed_licenses_json = excluded.allowed_licenses_json,
       profile_json = excluded.profile_json,
       updated_at = excluded.updated_at`,
  )
    .bind(
      session.did,
      profile.ueVersion ?? null,
      profile.platforms ? JSON.stringify(profile.platforms) : null,
      profile.allowedLicenses ? JSON.stringify(profile.allowedLicenses) : null,
      JSON.stringify(profile),
      updatedAt,
    )
    .run();

  return json(
    {
      ok: true,
      did: session.did,
      atUri: pdsResult.uri,
      profile,
    },
    { headers: { 'cache-control': 'no-store' } },
  );
}

/**
 * Handles `GET /api/profile` and `PUT /api/profile`.
 */
export async function handleProfileRoute(
  request: Request,
  env: AuthEnv,
  outbound?: Outbound,
): Promise<Response> {
  if (isReadMethod(request)) {
    return handleGetProfile(request, env);
  }
  if (request.method === 'PUT') {
    return handlePutProfile(request, env, outbound);
  }
  const response = apiError(405, 'method_not_allowed');
  response.headers.set('allow', 'GET, HEAD, PUT');
  return response;
}
