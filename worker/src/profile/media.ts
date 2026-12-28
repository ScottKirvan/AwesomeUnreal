import type { SiteEnvironment } from '../../../site-address.d.mts';
import { siteAddress } from '../../../site-address.mjs';
import type { AuthEnv } from '../auth/routes.js';
import { resolveSessionFromRequest } from '../auth/session.js';
import { loadSubject } from '../auth/subject.js';
import { apiError, isReadMethod, json, methodNotAllowed } from '../http.js';
import { evaluatePermission } from '../permissions.js';

export const API_PROFILE_MEDIA_ROUTE = '/api/profile/media';
export const PROFILE_MEDIA_SERVE_PREFIX = '/api/profile-media/';

export type ProfileMediaKind = 'avatar' | 'banner';

const ALLOWED_CONTENT_TYPES = new Set(['image/webp', 'image/png', 'image/jpeg']);
const MAX_AVATAR_BYTES = 1 * 1024 * 1024;
const MAX_BANNER_BYTES = 2 * 1024 * 1024;
const DID_HASH_PATTERN = /^[0-9a-f]{64}$/;

function parseMediaKind(value: string | null): ProfileMediaKind | null {
  if (value === 'avatar' || value === 'banner') return value;
  return null;
}

function normalizeContentType(header: string | null): string {
  return header?.split(';')[0]?.trim().toLowerCase() ?? '';
}

async function sha256Hex(value: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)),
  );
  return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function readBinaryBody(
  request: Request,
  maxBytes: number,
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; status: 400 | 413 }> {
  const contentLength = Number(request.headers.get('content-length') ?? 0);
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return { ok: false, status: 413 };
  }
  if (!request.body) {
    return { ok: false, status: 400 };
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return { ok: false, status: 413 };
    }
    chunks.push(value);
  }
  if (size === 0) {
    return { ok: false, status: 400 };
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes };
}

/**
 * Handles `POST /api/profile/media?kind=avatar|banner`.
 */
export async function handleProfileMediaUpload(
  request: Request,
  env: AuthEnv,
): Promise<Response> {
  if (request.method !== 'POST') {
    const response = apiError(405, 'method_not_allowed');
    response.headers.set('allow', 'POST');
    return response;
  }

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
      { message: 'Account is not permitted to upload profile media' },
    );
  }

  const url = new URL(request.url);
  const kind = parseMediaKind(url.searchParams.get('kind'));
  if (!kind) {
    return apiError(400, 'invalid_parameter', {
      parameter: 'kind',
      message: 'kind must be avatar or banner',
    });
  }

  const contentType = normalizeContentType(request.headers.get('content-type'));
  if (!ALLOWED_CONTENT_TYPES.has(contentType)) {
    return apiError(400, 'invalid_content_type', {
      message: 'Content-Type must be image/webp, image/png, or image/jpeg',
    });
  }

  const maxBytes = kind === 'avatar' ? MAX_AVATAR_BYTES : MAX_BANNER_BYTES;
  const body = await readBinaryBody(request, maxBytes);
  if (!body.ok) {
    if (body.status === 413) {
      return apiError(413, 'too_large', {
        message: `${kind} image exceeds ${kind === 'avatar' ? '1 MB' : '2 MB'} limit`,
      });
    }
    return apiError(400, 'empty_body', { message: 'Image body must not be empty' });
  }

  const didHash = await sha256Hex(session.did);
  const key = `profiles/${didHash}/${kind}`;
  await env.BUCKET.put(key, body.bytes, {
    httpMetadata: { contentType },
  });

  const siteEnv = env.SITE_ENV as SiteEnvironment | undefined;
  const mediaUrl = `${siteAddress(siteEnv).origin}${PROFILE_MEDIA_SERVE_PREFIX}${didHash}/${kind}`;

  return json(
    { ok: true, url: mediaUrl },
    { headers: { 'cache-control': 'no-store' } },
  );
}

/**
 * Handles `GET /api/profile-media/:didHash/:kind` and `HEAD`.
 */
export async function handleProfileMediaServe(
  request: Request,
  env: AuthEnv,
): Promise<Response> {
  if (!isReadMethod(request)) {
    return methodNotAllowed();
  }

  const { pathname } = new URL(request.url);
  if (!pathname.startsWith(PROFILE_MEDIA_SERVE_PREFIX)) {
    return apiError(404, 'not_found');
  }

  const rest = pathname.slice(PROFILE_MEDIA_SERVE_PREFIX.length);
  const parts = rest.split('/');
  if (parts.length !== 2) {
    return apiError(404, 'not_found');
  }

  const [didHash, rawKind] = parts;
  const kind = parseMediaKind(rawKind);
  if (!DID_HASH_PATTERN.test(didHash) || !kind) {
    return apiError(400, 'invalid_parameter', {
      parameter: 'path',
      message: 'Invalid profile media path',
    });
  }

  const object = await env.BUCKET.get(`profiles/${didHash}/${kind}`);
  if (!object) {
    return apiError(404, 'not_found');
  }

  const headers = new Headers({
    'content-type': object.httpMetadata?.contentType ?? 'application/octet-stream',
    'cache-control': 'public, max-age=300',
  });
  if (object.httpEtag) {
    headers.set('etag', object.httpEtag);
  }

  return new Response(object.body, { status: 200, headers });
}
