import { normalizeSubjectUrl } from '../../../app/src/lib/subjectUrl.js';
import { OAuthFlowError } from '../auth/atprotoOAuth.js';
import { createPdsRecord, deletePdsRecord, PdsClientError } from '../auth/pdsClient.js';
import type { AuthEnv } from '../auth/routes.js';
import { resolveSessionFromRequest } from '../auth/session.js';
import { loadSubject } from '../auth/subject.js';
import { apiError, isReadMethod, json, readBody } from '../http.js';
import { LEXICON_NSIDS } from '../lexicons/namespace.js';
import { validateRecord } from '../lexicons/validate.js';
import { evaluatePermission } from '../permissions.js';
import type { Outbound } from '../submissions.js';

export const API_WATCH_ROUTE = '/api/watch';

const MAX_WATCH_BODY_BYTES = 16 * 1024;

export interface WatchItem {
  atUri: string;
  subjectUrl: string;
  createdAt: string;
}

export interface WatchNotificationItem {
  id: string;
  kind: 'release' | 'update' | 'review';
  subjectUrl: string;
  resourceId?: string;
  resourceName: string;
  title: string;
  detail?: string;
  timestamp: string;
  url?: string;
}

interface RawWatchRow {
  at_uri: string;
  author_did: string;
  subject_url: string;
  created_at: string;
}

function parseAtUri(atUri: string): { did: string; collection: string; rkey: string } | null {
  if (!atUri.startsWith('at://')) return null;
  const parts = atUri.slice(5).split('/');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) return null;
  return { did: parts[0], collection: parts[1], rkey: parts[2] };
}

async function handleGetWatch(request: Request, env: AuthEnv): Promise<Response> {
  const url = new URL(request.url);
  const rawSubjectUrl = url.searchParams.get('subjectUrl')?.trim() ?? '';

  const session = await resolveSessionFromRequest(request, env.DB, env.SESSION_SECRET, {
    allowSuspended: true,
  });

  if (rawSubjectUrl) {
    const subjectUrl = normalizeSubjectUrl(rawSubjectUrl);
    const countRow = await env.DB.prepare(
      `SELECT COUNT(*) AS count
       FROM watches w
       JOIN accounts a ON a.did = w.author_did
       WHERE w.subject_url = ? AND a.status = 'active'`,
    )
      .bind(subjectUrl)
      .first<{ count: number }>();
    const watchCount = Number(countRow?.count ?? 0);

    if (!session) {
      return json(
        { ok: true, watching: false, watch: null, watchCount },
        { headers: { 'cache-control': 'no-store' } },
      );
    }

    const row = await env.DB.prepare(
      `SELECT at_uri, author_did, subject_url, created_at
       FROM watches
       WHERE author_did = ? AND subject_url = ?`,
    )
      .bind(session.did, subjectUrl)
      .first<RawWatchRow>();

    const watch: WatchItem | null = row
      ? {
          atUri: row.at_uri,
          subjectUrl: row.subject_url,
          createdAt: row.created_at,
        }
      : null;

    return json(
      { ok: true, watching: Boolean(watch), watch, watchCount },
      { headers: { 'cache-control': 'no-store' } },
    );
  }

  if (!session) {
    return apiError(401, 'unauthenticated', { message: 'Authentication required' });
  }

  const { results } = await env.DB.prepare(
    `SELECT at_uri, author_did, subject_url, created_at
     FROM watches
     WHERE author_did = ?
     ORDER BY created_at DESC`,
  )
    .bind(session.did)
    .all<RawWatchRow>();

  const watches: WatchItem[] = (results ?? []).map((row) => ({
    atUri: row.at_uri,
    subjectUrl: row.subject_url,
    createdAt: row.created_at,
  }));

  if (url.searchParams.get('notifications') === '1') {
    const notifications = await fetchWatchNotifications(env.DB, session.did);
    return json({ ok: true, watches, notifications }, { headers: { 'cache-control': 'no-store' } });
  }

  return json({ ok: true, watches }, { headers: { 'cache-control': 'no-store' } });
}

async function fetchWatchNotifications(
  db: D1Database,
  authorDid: string,
): Promise<WatchNotificationItem[]> {
  const [resourcesRes, reviewsRes] = await Promise.all([
    db
      .prepare(
        `SELECT r.id, r.name, r.subject_url, r.last_pushed_at, r.default_branch_committed_at,
                r.record_json ->> '$.latestRelease.tagName' AS release_tag,
                r.record_json ->> '$.latestRelease.name' AS release_name,
                r.record_json ->> '$.latestRelease.publishedAt' AS release_published_at,
                r.record_json ->> '$.latestRelease.url' AS release_url
         FROM watches w
         JOIN resources r ON r.subject_url = w.subject_url
         WHERE w.author_did = ?
         LIMIT 50`,
      )
      .bind(authorDid)
      .all<{
        id: string;
        name: string;
        subject_url: string;
        last_pushed_at: string | null;
        default_branch_committed_at: string | null;
        release_tag: string | null;
        release_name: string | null;
        release_published_at: string | null;
        release_url: string | null;
      }>(),
    db
      .prepare(
        `SELECT rv.at_uri, rv.subject_url, rv.rating, rv.title, rv.created_at,
                r.id AS resource_id, r.name AS resource_name
         FROM watches w
         JOIN reviews rv ON rv.subject_url = w.subject_url
         LEFT JOIN resources r ON r.subject_url = w.subject_url
         WHERE w.author_did = ? AND rv.author_did != ?
         ORDER BY rv.created_at DESC
         LIMIT 25`,
      )
      .bind(authorDid, authorDid)
      .all<{
        at_uri: string;
        subject_url: string;
        rating: number | null;
        title: string | null;
        created_at: string;
        resource_id: string | null;
        resource_name: string | null;
      }>(),
  ]);

  const notifications: WatchNotificationItem[] = [];

  for (const row of resourcesRes.results ?? []) {
    if (row.release_published_at && row.release_tag) {
      notifications.push({
        id: `release:${row.id}:${row.release_tag}`,
        kind: 'release',
        subjectUrl: row.subject_url,
        resourceId: row.id,
        resourceName: row.name,
        title: `New release ${row.release_tag} for ${row.name}`,
        detail: row.release_name?.trim() || undefined,
        timestamp: row.release_published_at,
        url: row.release_url ?? undefined,
      });
    }
    const pushedAt = row.default_branch_committed_at ?? row.last_pushed_at;
    if (pushedAt) {
      notifications.push({
        id: `update:${row.id}:${pushedAt}`,
        kind: 'update',
        subjectUrl: row.subject_url,
        resourceId: row.id,
        resourceName: row.name,
        title: `${row.name} repository updated`,
        timestamp: pushedAt,
      });
    }
  }

  for (const rv of reviewsRes.results ?? []) {
    const resourceName = rv.resource_name ?? rv.subject_url;
    const stars = typeof rv.rating === 'number' ? `${rv.rating}/5` : '';
    const detail = [stars, rv.title?.trim() ?? ''].filter(Boolean).join(' · ') || undefined;
    notifications.push({
      id: `review:${rv.at_uri}`,
      kind: 'review',
      subjectUrl: rv.subject_url,
      resourceId: rv.resource_id ?? undefined,
      resourceName,
      title: `New review on ${resourceName}`,
      detail,
      timestamp: rv.created_at,
    });
  }

  notifications.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  return notifications.slice(0, 30);
}

async function handlePostWatch(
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

  const rawBody = await readBody(request, MAX_WATCH_BODY_BYTES);
  if (rawBody === null) {
    return apiError(413, 'too_large', { message: 'Watch payload exceeds 16 KB limit' });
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
  const collection = LEXICON_NSIDS.watch;
  const payload = {
    ...inputObj,
    $type: inputObj.$type ?? collection,
    subjectUrl: normalizedSubjectUrl,
    createdAt,
  };

  const validation = validateRecord('watch', payload);
  if (!validation.ok) {
    return json(
      { error: 'validation_error', issues: validation.errors },
      { status: 400, headers: { 'cache-control': 'no-store' } },
    );
  }
  const watch = validation.value;

  const existing = await env.DB.prepare(
    `SELECT at_uri, author_did, subject_url, created_at
     FROM watches
     WHERE author_did = ? AND subject_url = ?`,
  )
    .bind(session.did, watch.subjectUrl)
    .first<RawWatchRow>();

  if (existing) {
    return json(
      {
        ok: true,
        atUri: existing.at_uri,
        watch: {
          atUri: existing.at_uri,
          authorDid: existing.author_did,
          subjectUrl: existing.subject_url,
          createdAt: existing.created_at,
        },
      },
      { status: 200, headers: { 'cache-control': 'no-store' } },
    );
  }

  let pdsResult: { uri: string; cid: string };
  try {
    pdsResult = await createPdsRecord(env.DB, env, session, collection, watch, outbound);
  } catch (error) {
    if (error instanceof PdsClientError || error instanceof OAuthFlowError) {
      return apiError(error.status, error.code, { message: error.message });
    }
    throw error;
  }

  await env.DB.prepare(
    `INSERT INTO watches (at_uri, author_did, subject_url, created_at)
     VALUES (?, ?, ?, ?)`,
  )
    .bind(pdsResult.uri, session.did, watch.subjectUrl, watch.createdAt)
    .run();

  return json(
    {
      ok: true,
      atUri: pdsResult.uri,
      watch: {
        atUri: pdsResult.uri,
        authorDid: session.did,
        subjectUrl: watch.subjectUrl,
        createdAt: watch.createdAt,
      },
    },
    { status: 201, headers: { 'cache-control': 'no-store' } },
  );
}

async function handleDeleteWatch(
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
  const rawSubjectUrl = url.searchParams.get('subjectUrl')?.trim() ?? '';

  if (!atUri && !rawSubjectUrl) {
    return apiError(400, 'invalid_parameter', {
      message: 'atUri or subjectUrl query parameter is required',
    });
  }

  const row = atUri
    ? await env.DB.prepare(
        `SELECT at_uri, author_did, subject_url, created_at FROM watches WHERE at_uri = ?`,
      )
        .bind(atUri)
        .first<RawWatchRow>()
    : await env.DB.prepare(
        `SELECT at_uri, author_did, subject_url, created_at FROM watches WHERE author_did = ? AND subject_url = ?`,
      )
        .bind(session.did, normalizeSubjectUrl(rawSubjectUrl))
        .first<RawWatchRow>();

  if (!row) {
    return apiError(404, 'not_found', { message: 'Watch not found' });
  }

  const subject = await loadSubject(env.DB, session.did);
  const decision = evaluatePermission(subject, 'watch:delete', { authorDid: row.author_did });
  if (!decision.allowed) {
    return apiError(
      403,
      decision.reason === 'account_suspended' ? 'account_suspended' : 'forbidden',
      { message: 'Not permitted to delete this watch' },
    );
  }

  const parsedAtUri = parseAtUri(row.at_uri);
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

  await env.DB.prepare(`DELETE FROM watches WHERE at_uri = ?`).bind(row.at_uri).run();

  return json({ ok: true }, { headers: { 'cache-control': 'no-store' } });
}

/**
 * Handles `GET /api/watch`, `POST /api/watch`, and `DELETE /api/watch`.
 */
export async function handleWatchRoute(
  request: Request,
  env: AuthEnv,
  outbound?: Outbound,
): Promise<Response> {
  if (isReadMethod(request)) {
    return handleGetWatch(request, env);
  }
  if (request.method === 'POST') {
    return handlePostWatch(request, env, outbound);
  }
  if (request.method === 'DELETE') {
    return handleDeleteWatch(request, env, outbound);
  }
  const response = apiError(405, 'method_not_allowed');
  response.headers.set('allow', 'GET, HEAD, POST, DELETE');
  return response;
}
