import { normalizeSubjectUrl } from '../../../app/src/lib/subjectUrl.js';
import { OAuthFlowError } from '../auth/atprotoOAuth.js';
import { createPdsRecord, deletePdsRecord, PdsClientError } from '../auth/pdsClient.js';
import type { AuthEnv } from '../auth/routes.js';
import { resolveSessionFromRequest } from '../auth/session.js';
import { loadSubject } from '../auth/subject.js';
import { apiError, isReadMethod, json, methodNotAllowed, readBody } from '../http.js';
import { LEXICON_NSIDS } from '../lexicons/namespace.js';
import type { CompatibilityStatus, UePlatform } from '../lexicons/types.js';
import { validateRecord } from '../lexicons/validate.js';
import { evaluatePermission } from '../permissions.js';
import type { Outbound } from '../submissions.js';

export const API_REVIEWS_ROUTE = '/api/reviews';
export const API_RATINGS_SUMMARY_ROUTE = '/api/ratings-summary';

const MAX_REVIEW_BODY_BYTES = 32 * 1024;
const MAX_REVIEWS_LIMIT = 100;
const MAX_RECENT_REVIEWS = 20;
const MAX_SUMMARY_SUBJECTS = 50;

export interface EnrichedReview {
  atUri: string;
  authorDid: string;
  authorHandle: string | null;
  authorDisplayName: string | null;
  authorAvatarUrl: string | null;
  authorGithubLogin: string | null;
  subjectUrl: string;
  rating: number | null;
  title: string | null;
  body: string | null;
  ueVersion: string | null;
  compatStatus: CompatibilityStatus | null;
  platform: UePlatform | null;
  createdAt: string;
  resource: ReviewedResource | null;
}

export interface ReviewedResource {
  id: string;
  name: string;
  category: string;
  categoryGroupSlug: string | null;
  imageUrl: string | null;
}

export interface RatingSummary {
  ratingCount: number;
  averageRating: number | null;
  reviewCount: number;
  compat: {
    works: number;
    'needs-patch': number;
    broken: number;
  };
}

interface RawReviewRow {
  at_uri: string;
  author_did: string;
  author_handle: string | null;
  profile_json: string | null;
  author_github_login: string | null;
  subject_url: string;
  rating: number | null;
  title: string | null;
  body: string | null;
  ue_version: string | null;
  compat_status: CompatibilityStatus | null;
  platform: UePlatform | null;
  created_at: string;
  resource_id: string | null;
  resource_name: string | null;
  resource_category: string | null;
  resource_category_group_slug: string | null;
  resource_image_url: string | null;
}

interface RawSummaryRow {
  subject_url: string;
  rating_count: number;
  average_rating: number | null;
  review_count: number;
  compat_works: number | null;
  compat_needs_patch: number | null;
  compat_broken: number | null;
}

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function parseProfileFields(profileJson: string | null): {
  displayName: string | null;
  avatarUrl: string | null;
} {
  if (!profileJson) return { displayName: null, avatarUrl: null };
  try {
    const parsed = JSON.parse(profileJson) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { displayName: null, avatarUrl: null };
    }
    return {
      displayName: asNonEmptyString(parsed.displayName),
      avatarUrl: asNonEmptyString(parsed.avatarUrl),
    };
  } catch {
    return { displayName: null, avatarUrl: null };
  }
}

function parseAtUri(atUri: string): { did: string; collection: string; rkey: string } | null {
  if (!atUri.startsWith('at://')) return null;
  const parts = atUri.slice(5).split('/');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) return null;
  return { did: parts[0], collection: parts[1], rkey: parts[2] };
}

async function handleGetReviews(request: Request, env: AuthEnv): Promise<Response> {
  const url = new URL(request.url);
  const rawSubjectUrl = url.searchParams.get('subjectUrl')?.trim() ?? '';
  const authorDid = url.searchParams.get('authorDid')?.trim() ?? '';
  const rawRecent = url.searchParams.get('recent');
  const recent = rawRecent === null ? null : Number(rawRecent);

  if (recent !== null && !(Number.isInteger(recent) && recent >= 1 && recent <= MAX_RECENT_REVIEWS)) {
    return apiError(400, 'invalid_parameter', {
      message: `recent must be a whole number from 1 to ${MAX_RECENT_REVIEWS}`,
    });
  }
  if (!rawSubjectUrl && !authorDid && recent === null) {
    return apiError(400, 'invalid_parameter', {
      message: 'subjectUrl, authorDid or recent query parameter is required',
    });
  }

  const conditions = [`a.status = 'active'`];
  const bindings: Array<string | number> = [];

  if (rawSubjectUrl) {
    conditions.push('r.subject_url = ?');
    bindings.push(normalizeSubjectUrl(rawSubjectUrl));
  }
  if (authorDid) {
    conditions.push('r.author_did = ?');
    bindings.push(authorDid);
  }
  bindings.push(recent ?? MAX_REVIEWS_LIMIT);

  const { results } = await env.DB.prepare(
    `SELECT
       r.at_uri,
       r.author_did,
       COALESCE(
         NULLIF(a.handle, ''),
         (
           SELECT s.handle
           FROM oauth_sessions s
           WHERE s.did = a.did
           ORDER BY s.updated_at DESC
           LIMIT 1
         )
       ) AS author_handle,
       p.profile_json,
       g.github_login AS author_github_login,
       r.subject_url,
       r.rating,
       r.title,
       r.body,
       r.ue_version,
       r.compat_status,
       r.platform,
       r.created_at,
       res.id AS resource_id,
       res.name AS resource_name,
       res.category AS resource_category,
       res.category_group_slug AS resource_category_group_slug,
       res.record_json ->> '$.imageUrl' AS resource_image_url
     FROM reviews r
     JOIN accounts a ON a.did = r.author_did
     LEFT JOIN profiles p ON p.author_did = r.author_did
     LEFT JOIN github_links g ON g.author_did = r.author_did
     LEFT JOIN resources res ON res.subject_url = r.subject_url
     WHERE ${conditions.join(' AND ')}
     ORDER BY r.created_at DESC
     LIMIT ?`,
  )
    .bind(...bindings)
    .all<RawReviewRow>();

  const reviews: EnrichedReview[] = (results ?? []).map((row) => {
    const profile = parseProfileFields(row.profile_json);
    return {
      atUri: row.at_uri,
      authorDid: row.author_did,
      authorHandle: asNonEmptyString(row.author_handle),
      authorDisplayName: profile.displayName,
      authorAvatarUrl: profile.avatarUrl,
      authorGithubLogin: asNonEmptyString(row.author_github_login),
      subjectUrl: row.subject_url,
      rating: row.rating,
      title: row.title,
      body: row.body,
      ueVersion: row.ue_version,
      compatStatus: row.compat_status,
      platform: row.platform,
      createdAt: row.created_at,
      resource:
        row.resource_id && row.resource_name && row.resource_category
          ? {
              id: row.resource_id,
              name: row.resource_name,
              category: row.resource_category,
              categoryGroupSlug: asNonEmptyString(row.resource_category_group_slug),
              imageUrl: asNonEmptyString(row.resource_image_url),
            }
          : null,
    };
  });

  return json({ ok: true, reviews }, { headers: { 'cache-control': 'no-store' } });
}

async function handlePostReview(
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

  const rawBody = await readBody(request, MAX_REVIEW_BODY_BYTES);
  if (rawBody === null) {
    return apiError(413, 'too_large', { message: 'Review payload exceeds 32 KB limit' });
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

  const inputObj = parsed as Record<string, unknown>;
  const normalizedSubjectUrl =
    typeof inputObj.subjectUrl === 'string' && inputObj.subjectUrl.trim().length > 0
      ? normalizeSubjectUrl(inputObj.subjectUrl)
      : inputObj.subjectUrl;

  const createdAt = new Date().toISOString();
  const collection = LEXICON_NSIDS.review;
  const payload = {
    ...inputObj,
    $type: inputObj.$type ?? collection,
    subjectUrl: normalizedSubjectUrl,
    createdAt,
  };

  const validation = validateRecord('review', payload);
  if (!validation.ok) {
    return json(
      { error: 'validation_error', issues: validation.errors },
      { status: 400, headers: { 'cache-control': 'no-store' } },
    );
  }
  const review = validation.value;

  let pdsResult: { uri: string; cid: string };
  try {
    pdsResult = await createPdsRecord(env.DB, env, session, collection, review, outbound);
  } catch (error) {
    if (error instanceof PdsClientError || error instanceof OAuthFlowError) {
      return apiError(error.status, error.code, { message: error.message });
    }
    throw error;
  }

  const rating = review.rating ?? null;
  const title = review.title ?? null;
  const body = review.body ?? null;
  const ueVersion = review.compatibility?.ueVersion ?? null;
  const compatStatus = review.compatibility?.status ?? null;
  const platform = review.compatibility?.platform ?? null;

  await env.DB.prepare(
    `INSERT INTO reviews (
       at_uri, author_did, subject_url, rating, title, body,
       ue_version, compat_status, platform, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      pdsResult.uri,
      session.did,
      review.subjectUrl,
      rating,
      title,
      body,
      ueVersion,
      compatStatus,
      platform,
      review.createdAt,
    )
    .run();

  return json(
    {
      ok: true,
      atUri: pdsResult.uri,
      review: {
        atUri: pdsResult.uri,
        authorDid: session.did,
        subjectUrl: review.subjectUrl,
        rating,
        title,
        body,
        ueVersion,
        compatStatus,
        platform,
        createdAt: review.createdAt,
      },
    },
    { status: 201, headers: { 'cache-control': 'no-store' } },
  );
}

async function handleDeleteReview(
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

  const url = new URL(request.url);
  const atUri = url.searchParams.get('atUri')?.trim() ?? '';
  if (!atUri) {
    return apiError(400, 'invalid_parameter', { message: 'atUri query parameter is required' });
  }

  const row = await env.DB.prepare(
    `SELECT at_uri, author_did FROM reviews WHERE at_uri = ?`,
  )
    .bind(atUri)
    .first<{ at_uri: string; author_did: string }>();

  if (!row) {
    return apiError(404, 'not_found', { message: 'Review not found' });
  }

  const subject = await loadSubject(env.DB, session.did);
  const decision = evaluatePermission(subject, 'review:delete', { authorDid: row.author_did });
  if (!decision.allowed) {
    return apiError(
      403,
      decision.reason === 'account_suspended' ? 'account_suspended' : 'forbidden',
      { message: 'Not permitted to delete this review' },
    );
  }

  // Only delete from the user's PDS when the author is deleting their own review;
  // mods/admins only remove the AppView index row.
  if (row.author_did === session.did) {
    const parsedAtUri = parseAtUri(atUri);
    if (parsedAtUri) {
      try {
        await deletePdsRecord(
          env.DB,
          env,
          session,
          parsedAtUri.collection,
          parsedAtUri.rkey,
          outbound,
        );
      } catch (error) {
        if (error instanceof PdsClientError || error instanceof OAuthFlowError) {
          return apiError(error.status, error.code, { message: error.message });
        }
        throw error;
      }
    }
  }

  await env.DB.prepare(`DELETE FROM reviews WHERE at_uri = ?`).bind(atUri).run();

  return json({ ok: true }, { headers: { 'cache-control': 'no-store' } });
}

/**
 * Handles `GET /api/reviews`, `POST /api/reviews`, and `DELETE /api/reviews`.
 */
export async function handleReviewsRoute(
  request: Request,
  env: AuthEnv,
  outbound?: Outbound,
): Promise<Response> {
  if (isReadMethod(request)) {
    return handleGetReviews(request, env);
  }
  if (request.method === 'POST') {
    return handlePostReview(request, env, outbound);
  }
  if (request.method === 'DELETE') {
    return handleDeleteReview(request, env, outbound);
  }
  const response = apiError(405, 'method_not_allowed');
  response.headers.set('allow', 'GET, HEAD, POST, DELETE');
  return response;
}

/**
 * Handles `GET /api/ratings-summary?subjectUrl=...` or `?subjectUrls=url1,url2,...`.
 */
export async function handleRatingsSummaryRoute(
  request: Request,
  env: AuthEnv,
): Promise<Response> {
  if (!isReadMethod(request)) {
    return methodNotAllowed();
  }

  const url = new URL(request.url);
  const rawList: string[] = [];
  const single = url.searchParams.get('subjectUrl');
  if (single) rawList.push(single);

  const multi = url.searchParams.get('subjectUrls');
  if (multi) {
    for (const part of multi.split(',')) {
      rawList.push(part);
    }
  }

  const seen = new Set<string>();
  const subjectUrls: string[] = [];
  for (const raw of rawList) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const normalized = normalizeSubjectUrl(trimmed);
    if (!seen.has(normalized)) {
      seen.add(normalized);
      subjectUrls.push(normalized);
    }
  }

  if (subjectUrls.length === 0) {
    return apiError(400, 'invalid_parameter', {
      message: 'subjectUrl or subjectUrls query parameter is required',
    });
  }
  if (subjectUrls.length > MAX_SUMMARY_SUBJECTS) {
    return apiError(400, 'invalid_parameter', {
      message: `At most ${MAX_SUMMARY_SUBJECTS} subject URLs may be requested at once`,
    });
  }

  const summaries: Record<string, RatingSummary> = {};
  for (const subjectUrl of subjectUrls) {
    summaries[subjectUrl] = {
      ratingCount: 0,
      averageRating: null,
      reviewCount: 0,
      compat: {
        works: 0,
        'needs-patch': 0,
        broken: 0,
      },
    };
  }

  const placeholders = subjectUrls.map(() => '?').join(', ');
  const { results } = await env.DB.prepare(
    `SELECT
       r.subject_url,
       COUNT(r.rating) AS rating_count,
       AVG(r.rating) AS average_rating,
       COUNT(*) AS review_count,
       SUM(CASE WHEN r.compat_status = 'works' THEN 1 ELSE 0 END) AS compat_works,
       SUM(CASE WHEN r.compat_status = 'needs-patch' THEN 1 ELSE 0 END) AS compat_needs_patch,
       SUM(CASE WHEN r.compat_status = 'broken' THEN 1 ELSE 0 END) AS compat_broken
     FROM reviews r
     JOIN accounts a ON a.did = r.author_did AND a.status = 'active'
     WHERE r.subject_url IN (${placeholders})
     GROUP BY r.subject_url`,
  )
    .bind(...subjectUrls)
    .all<RawSummaryRow>();

  for (const row of results ?? []) {
    summaries[row.subject_url] = {
      ratingCount: Number(row.rating_count ?? 0),
      averageRating: row.average_rating === null ? null : Number(row.average_rating),
      reviewCount: Number(row.review_count ?? 0),
      compat: {
        works: Number(row.compat_works ?? 0),
        'needs-patch': Number(row.compat_needs_patch ?? 0),
        broken: Number(row.compat_broken ?? 0),
      },
    };
  }

  return json(
    { ok: true, summaries },
    { headers: { 'cache-control': 'public, max-age=60' } },
  );
}
