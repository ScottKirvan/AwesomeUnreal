import { normalizeSubjectUrl } from '../../../app/src/lib/subjectUrl.js';
import type { AuthEnv } from '../auth/routes.js';
import { resolveSessionFromRequest } from '../auth/session.js';
import { apiError, isReadMethod, json, readBody } from '../http.js';

export const API_VOTES_ROUTE = '/api/votes';
export const API_IMPRESSIONS_ROUTE = '/api/impressions';

const MAX_BODY_BYTES = 16 * 1024;
const MAX_SUBJECT_KEYS = 50;
const MAX_SUBJECT_KEY_LENGTH = 512;

export interface VoteCounts {
  upvotes: number;
  downvotes: number;
}

function methodNotAllowedGetPost(): Response {
  const response = apiError(405, 'method_not_allowed');
  response.headers.set('allow', 'GET, HEAD, POST');
  return response;
}

function normalizeKey(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_SUBJECT_KEY_LENGTH) return null;
  const normalized = normalizeSubjectUrl(trimmed);
  return normalized.length > 0 && normalized.length <= MAX_SUBJECT_KEY_LENGTH ? normalized : null;
}

function parseSubjectKeysList(rawList: string[]): { ok: true; keys: string[] } | { ok: false; message: string } {
  const seen = new Set<string>();
  const keys: string[] = [];
  for (const raw of rawList) {
    const key = normalizeKey(raw);
    if (!key) continue;
    if (!seen.has(key)) {
      seen.add(key);
      keys.push(key);
    }
  }
  if (keys.length === 0) {
    return { ok: false, message: 'At least one valid subjectKey is required' };
  }
  if (keys.length > MAX_SUBJECT_KEYS) {
    return { ok: false, message: `At most ${MAX_SUBJECT_KEYS} subjectKeys may be requested at once` };
  }
  return { ok: true, keys };
}

function parseSubjectKeysQuery(url: URL): { ok: true; keys: string[] } | { ok: false; message: string } {
  const multi = url.searchParams.get('subjectKeys') ?? '';
  const parts = multi ? multi.split(',') : [];
  return parseSubjectKeysList(parts);
}

async function parseJsonObject(request: Request): Promise<
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; response: Response }
> {
  const rawBody = await readBody(request, MAX_BODY_BYTES);
  if (rawBody === null) {
    return { ok: false, response: apiError(413, 'payload_too_large', { message: 'Request body too large' }) };
  }
  try {
    const parsed = JSON.parse(rawBody) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, response: apiError(400, 'invalid_json', { message: 'JSON object body is required' }) };
    }
    return { ok: true, data: parsed as Record<string, unknown> };
  } catch {
    return { ok: false, response: apiError(400, 'invalid_json', { message: 'Invalid JSON body' }) };
  }
}

async function handleGetVotes(request: Request, env: AuthEnv): Promise<Response> {
  const parsed = parseSubjectKeysQuery(new URL(request.url));
  if (!parsed.ok) {
    return apiError(400, 'invalid_parameter', { parameter: 'subjectKeys', message: parsed.message });
  }
  const { keys } = parsed;

  const counts: Record<string, VoteCounts> = {};
  for (const key of keys) {
    counts[key] = { upvotes: 0, downvotes: 0 };
  }

  const placeholders = keys.map(() => '?').join(', ');
  const { results: countRows } = await env.DB.prepare(
    `SELECT
       subject_key,
       SUM(CASE WHEN vote = 1 THEN 1 ELSE 0 END) AS upvotes,
       SUM(CASE WHEN vote = -1 THEN 1 ELSE 0 END) AS downvotes
     FROM feed_votes
     WHERE subject_key IN (${placeholders})
     GROUP BY subject_key`,
  )
    .bind(...keys)
    .all<{ subject_key: string; upvotes: number | null; downvotes: number | null }>();

  for (const row of countRows) {
    counts[row.subject_key] = {
      upvotes: Number(row.upvotes ?? 0),
      downvotes: Number(row.downvotes ?? 0),
    };
  }

  const myVotes: Record<string, 1 | -1> = {};
  const session = await resolveSessionFromRequest(request, env.DB, env.SESSION_SECRET);
  if (session) {
    const { results: myRows } = await env.DB.prepare(
      `SELECT subject_key, vote
       FROM feed_votes
       WHERE author_did = ? AND subject_key IN (${placeholders})`,
    )
      .bind(session.did, ...keys)
      .all<{ subject_key: string; vote: number }>();

    for (const row of myRows) {
      if (row.vote === 1 || row.vote === -1) {
        myVotes[row.subject_key] = row.vote;
      }
    }
  }

  return json({ ok: true, counts, myVotes }, { headers: { 'cache-control': 'no-store' } });
}

async function handlePostVote(request: Request, env: AuthEnv): Promise<Response> {
  const session = await resolveSessionFromRequest(request, env.DB, env.SESSION_SECRET);
  if (!session) {
    return apiError(401, 'unauthorized', { message: 'Sign in required to vote' });
  }

  const body = await parseJsonObject(request);
  if (!body.ok) return body.response;

  const rawKey = typeof body.data.subjectKey === 'string' ? body.data.subjectKey : '';
  const subjectKey = normalizeKey(rawKey);
  if (!subjectKey) {
    return apiError(400, 'invalid_parameter', {
      parameter: 'subjectKey',
      message: 'Valid subjectKey is required',
    });
  }

  const vote = body.data.vote;
  if (vote !== 1 && vote !== -1 && vote !== 0) {
    return apiError(400, 'invalid_parameter', {
      parameter: 'vote',
      message: 'vote must be 1, -1, or 0',
    });
  }

  const now = new Date().toISOString();
  if (vote === 0) {
    await env.DB.prepare(
      `DELETE FROM feed_votes WHERE subject_key = ? AND author_did = ?`,
    )
      .bind(subjectKey, session.did)
      .run();
  } else {
    await env.DB.prepare(
      `INSERT INTO feed_votes (subject_key, author_did, vote, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (subject_key, author_did) DO UPDATE SET
         vote = excluded.vote,
         updated_at = excluded.updated_at`,
    )
      .bind(subjectKey, session.did, vote, now, now)
      .run();
  }

  const row = await env.DB.prepare(
    `SELECT
       SUM(CASE WHEN vote = 1 THEN 1 ELSE 0 END) AS upvotes,
       SUM(CASE WHEN vote = -1 THEN 1 ELSE 0 END) AS downvotes
     FROM feed_votes
     WHERE subject_key = ?`,
  )
    .bind(subjectKey)
    .first<{ upvotes: number | null; downvotes: number | null }>();

  return json(
    {
      ok: true,
      subjectKey,
      upvotes: Number(row?.upvotes ?? 0),
      downvotes: Number(row?.downvotes ?? 0),
      myVote: vote,
    },
    { headers: { 'cache-control': 'no-store' } },
  );
}

export async function handleVotesRoute(request: Request, env: AuthEnv): Promise<Response> {
  if (isReadMethod(request)) {
    return handleGetVotes(request, env);
  }
  if (request.method === 'POST') {
    return handlePostVote(request, env);
  }
  return methodNotAllowedGetPost();
}

async function queryImpressions(env: AuthEnv, keys: string[]): Promise<Record<string, number>> {
  const impressions: Record<string, number> = {};
  for (const key of keys) {
    impressions[key] = 0;
  }

  const placeholders = keys.map(() => '?').join(', ');
  const { results } = await env.DB.prepare(
    `SELECT subject_key, view_count
     FROM feed_impressions
     WHERE subject_key IN (${placeholders})`,
  )
    .bind(...keys)
    .all<{ subject_key: string; view_count: number | null }>();

  for (const row of results) {
    impressions[row.subject_key] = Number(row.view_count ?? 0);
  }
  return impressions;
}

async function handleGetImpressions(request: Request, env: AuthEnv): Promise<Response> {
  const parsed = parseSubjectKeysQuery(new URL(request.url));
  if (!parsed.ok) {
    return apiError(400, 'invalid_parameter', { parameter: 'subjectKeys', message: parsed.message });
  }

  const impressions = await queryImpressions(env, parsed.keys);
  return json({ ok: true, impressions }, { headers: { 'cache-control': 'no-store' } });
}

async function handlePostImpressions(request: Request, env: AuthEnv): Promise<Response> {
  const body = await parseJsonObject(request);
  if (!body.ok) return body.response;

  const rawList = Array.isArray(body.data.subjectKeys)
    ? body.data.subjectKeys.filter((v): v is string => typeof v === 'string')
    : [];
  const parsed = parseSubjectKeysList(rawList);
  if (!parsed.ok) {
    return apiError(400, 'invalid_parameter', { parameter: 'subjectKeys', message: parsed.message });
  }

  const now = new Date().toISOString();
  const statements = parsed.keys.map((key) =>
    env.DB.prepare(
      `INSERT INTO feed_impressions (subject_key, view_count, updated_at)
       VALUES (?, 1, ?)
       ON CONFLICT (subject_key) DO UPDATE SET
         view_count = feed_impressions.view_count + 1,
         updated_at = excluded.updated_at`,
    ).bind(key, now),
  );
  await env.DB.batch(statements);

  const impressions = await queryImpressions(env, parsed.keys);
  return json({ ok: true, impressions }, { headers: { 'cache-control': 'no-store' } });
}

export async function handleImpressionsRoute(request: Request, env: AuthEnv): Promise<Response> {
  if (isReadMethod(request)) {
    return handleGetImpressions(request, env);
  }
  if (request.method === 'POST') {
    return handlePostImpressions(request, env);
  }
  return methodNotAllowedGetPost();
}
