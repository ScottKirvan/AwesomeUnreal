import { OAuthFlowError } from '../auth/atprotoOAuth.js';
import { createPdsRecord, deletePdsRecord, PdsClientError } from '../auth/pdsClient.js';
import type { AuthEnv } from '../auth/routes.js';
import { resolveSessionFromRequest } from '../auth/session.js';
import { loadSubject } from '../auth/subject.js';
import { apiError, isReadMethod, json, readBody } from '../http.js';
import { LEXICON_NSIDS } from '../lexicons/namespace.js';
import type { FeedQuery } from '../lexicons/types.js';
import { validateRecord } from '../lexicons/validate.js';
import { evaluatePermission } from '../permissions.js';
import type { Outbound } from '../submissions.js';

export const API_FEEDS_ROUTE = '/api/feeds';

const MAX_FEED_BODY_BYTES = 32 * 1024;
const MAX_FEEDS_LIMIT = 50;

export interface EnrichedFeed {
  atUri: string;
  authorDid: string;
  authorHandle: string | null;
  authorDisplayName: string | null;
  authorAvatarUrl: string | null;
  authorGithubLogin: string | null;
  name: string;
  description: string | null;
  query: FeedQuery;
  createdAt: string;
}

interface RawFeedRow {
  at_uri: string;
  author_did: string;
  author_handle: string | null;
  profile_json: string | null;
  author_github_login: string | null;
  name: string;
  description: string | null;
  query_json: string;
  created_at: string;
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

function parseQueryJson(queryJson: string): FeedQuery {
  try {
    const parsed = JSON.parse(queryJson);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    return parsed as FeedQuery;
  } catch {
    return {};
  }
}

function parseAtUri(atUri: string): { did: string; collection: string; rkey: string } | null {
  if (!atUri.startsWith('at://')) return null;
  const parts = atUri.slice(5).split('/');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) return null;
  return { did: parts[0], collection: parts[1], rkey: parts[2] };
}

async function handleGetFeeds(request: Request, env: AuthEnv): Promise<Response> {
  const url = new URL(request.url);
  const authorDid = url.searchParams.get('authorDid')?.trim() ?? '';
  const atUri = url.searchParams.get('atUri')?.trim() ?? '';

  const conditions = [`a.status = 'active'`];
  const bindings: Array<string | number> = [];

  if (atUri) {
    conditions.push('f.at_uri = ?');
    bindings.push(atUri);
  }
  if (authorDid) {
    conditions.push('f.author_did = ?');
    bindings.push(authorDid);
  }
  bindings.push(MAX_FEEDS_LIMIT);

  const { results } = await env.DB.prepare(
    `SELECT
       f.at_uri,
       f.author_did,
       COALESCE(
         NULLIF(a.handle, ''),
         (
           SELECT os.handle
           FROM oauth_sessions os
           WHERE os.did = a.did
           ORDER BY os.updated_at DESC
           LIMIT 1
         )
       ) AS author_handle,
       p.profile_json,
       g.github_login AS author_github_login,
       f.name,
       f.description,
       f.query_json,
       f.created_at
     FROM feeds f
     JOIN accounts a ON a.did = f.author_did
     LEFT JOIN profiles p ON p.author_did = f.author_did
     LEFT JOIN github_links g ON g.author_did = f.author_did
     WHERE ${conditions.join(' AND ')}
     ORDER BY f.created_at DESC
     LIMIT ?`,
  )
    .bind(...bindings)
    .all<RawFeedRow>();

  const feeds: EnrichedFeed[] = (results ?? []).map((row) => {
    const profile = parseProfileFields(row.profile_json);
    return {
      atUri: row.at_uri,
      authorDid: row.author_did,
      authorHandle: asNonEmptyString(row.author_handle),
      authorDisplayName: profile.displayName,
      authorAvatarUrl: profile.avatarUrl,
      authorGithubLogin: asNonEmptyString(row.author_github_login),
      name: row.name,
      description: row.description,
      query: parseQueryJson(row.query_json),
      createdAt: row.created_at,
    };
  });

  return json({ ok: true, feeds }, { headers: { 'cache-control': 'no-store' } });
}

async function handlePostFeed(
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

  const rawBody = await readBody(request, MAX_FEED_BODY_BYTES);
  if (rawBody === null) {
    return apiError(413, 'too_large', { message: 'Feed payload exceeds 32 KB limit' });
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
  const createdAt = new Date().toISOString();
  const collection = LEXICON_NSIDS.feed;
  const payload = {
    ...inputObj,
    $type: inputObj.$type ?? collection,
    createdAt,
  };

  const validation = validateRecord('feed', payload);
  if (!validation.ok) {
    return json(
      { error: 'validation_error', issues: validation.errors },
      { status: 400, headers: { 'cache-control': 'no-store' } },
    );
  }
  const feed = validation.value;

  let pdsResult: { uri: string; cid: string };
  try {
    pdsResult = await createPdsRecord(env.DB, env, session, collection, feed, outbound);
  } catch (error) {
    if (error instanceof PdsClientError || error instanceof OAuthFlowError) {
      return apiError(error.status, error.code, { message: error.message });
    }
    throw error;
  }

  const description = feed.description ?? null;
  const queryJson = JSON.stringify(feed.query);

  await env.DB.prepare(
    `INSERT INTO feeds (
       at_uri, author_did, name, description, query_json, created_at
     ) VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(pdsResult.uri, session.did, feed.name, description, queryJson, feed.createdAt)
    .run();

  return json(
    {
      ok: true,
      atUri: pdsResult.uri,
      feed: {
        atUri: pdsResult.uri,
        authorDid: session.did,
        name: feed.name,
        description,
        query: feed.query,
        createdAt: feed.createdAt,
      },
    },
    { status: 201, headers: { 'cache-control': 'no-store' } },
  );
}

async function handleDeleteFeed(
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

  const row = await env.DB.prepare(`SELECT at_uri, author_did FROM feeds WHERE at_uri = ?`)
    .bind(atUri)
    .first<{ at_uri: string; author_did: string }>();

  if (!row) {
    return apiError(404, 'not_found', { message: 'Feed not found' });
  }

  const subject = await loadSubject(env.DB, session.did);
  const decision = evaluatePermission(subject, 'feed:delete', { authorDid: row.author_did });
  if (!decision.allowed) {
    return apiError(
      403,
      decision.reason === 'account_suspended' ? 'account_suspended' : 'forbidden',
      { message: 'Not permitted to delete this feed' },
    );
  }

  // Only delete from the user's PDS when the author is deleting their own feed;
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

  await env.DB.prepare(`DELETE FROM feeds WHERE at_uri = ?`).bind(atUri).run();

  return json({ ok: true }, { headers: { 'cache-control': 'no-store' } });
}

/**
 * Handles `GET /api/feeds`, `POST /api/feeds`, and `DELETE /api/feeds`.
 */
export async function handleFeedsRoute(
  request: Request,
  env: AuthEnv,
  outbound?: Outbound,
): Promise<Response> {
  if (isReadMethod(request)) {
    return handleGetFeeds(request, env);
  }
  if (request.method === 'POST') {
    return handlePostFeed(request, env, outbound);
  }
  if (request.method === 'DELETE') {
    return handleDeleteFeed(request, env, outbound);
  }
  const response = apiError(405, 'method_not_allowed');
  response.headers.set('allow', 'GET, HEAD, POST, DELETE');
  return response;
}
