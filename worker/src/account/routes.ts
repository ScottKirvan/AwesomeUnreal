import type { AuthEnv } from '../auth/routes.js';
import { resolveSessionFromRequest } from '../auth/session.js';
import { apiError, isReadMethod, json, readBody } from '../http.js';

export const API_ACTIVITY_ROUTE = '/api/activity';
export const API_ACTIVITY_PING_ROUTE = '/api/activity/ping';
export const API_KEYS_ROUTE = '/api/keys';

const MAX_KEY_BODY_BYTES = 8 * 1024;
const MAX_KEY_LABEL_LENGTH = 80;
const ACTIVITY_WINDOW_DAYS = 365;
const MAX_FEED_ITEMS = 30;
const API_KEY_PREFIX = 'au_live_';

export interface ActivityDayItem {
  date: string;
  visitCount: number;
  apiCount: number;
  total: number;
}

export interface ActivityFeedItem {
  id: string;
  kind: 'review' | 'watch' | 'stack' | 'submission';
  title: string;
  subjectUrl?: string;
  detail?: string;
  createdAt: string;
}

export interface ApiKeyMetadata {
  id: string;
  label: string;
  keyPrefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

interface RawActivityDayRow {
  activity_date: string;
  visit_count: number;
  api_count: number;
}

interface RawApiKeyRow {
  id: string;
  label: string;
  key_prefix: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

export function formatUtcDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function addUtcDays(dateStr: string, deltaDays: number): string {
  const ms = Date.parse(`${dateStr}T00:00:00Z`) + deltaDays * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Computes current and longest consecutive-day streaks from sorted or unsorted active YYYY-MM-DD dates.
 */
export function computeStreaks(
  activeDates: readonly string[],
  todayUtc = formatUtcDate(new Date()),
): { currentStreak: number; longestStreak: number } {
  const unique = Array.from(new Set(activeDates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))).sort();
  if (unique.length === 0) {
    return { currentStreak: 0, longestStreak: 0 };
  }

  let longestStreak = 1;
  let run = 1;
  for (let i = 1; i < unique.length; i++) {
    if (addUtcDays(unique[i - 1], 1) === unique[i]) {
      run += 1;
      if (run > longestStreak) longestStreak = run;
    } else {
      run = 1;
    }
  }

  const activeSet = new Set(unique);
  const yesterdayUtc = addUtcDays(todayUtc, -1);
  let cursor = activeSet.has(todayUtc) ? todayUtc : activeSet.has(yesterdayUtc) ? yesterdayUtc : null;
  let currentStreak = 0;
  while (cursor && activeSet.has(cursor)) {
    currentStreak += 1;
    cursor = addUtcDays(cursor, -1);
  }

  return { currentStreak, longestStreak };
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function generateApiKeySecret(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${API_KEY_PREFIX}${hex}`;
}

function extractBearerOrApiKey(request: Request): string | null {
  const authHeader = request.headers.get('authorization')?.trim() ?? '';
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token.startsWith(API_KEY_PREFIX)) return token;
  }
  const headerKey = request.headers.get('x-api-key')?.trim() ?? '';
  if (headerKey.startsWith(API_KEY_PREFIX)) return headerKey;
  return null;
}

/**
 * Increments today's API activity counter for an author DID.
 */
export async function recordApiActivity(
  db: D1Database,
  authorDid: string,
  now = new Date(),
): Promise<void> {
  if (!authorDid) return;
  const activityDate = formatUtcDate(now);
  const updatedAt = now.toISOString();
  await db
    .prepare(
      `INSERT INTO user_activity_days (author_did, activity_date, visit_count, api_count, updated_at)
       VALUES (?, ?, 0, 1, ?)
       ON CONFLICT(author_did, activity_date) DO UPDATE SET
         api_count = api_count + 1,
         updated_at = excluded.updated_at`,
    )
    .bind(authorDid, activityDate, updatedAt)
    .run();
}

/**
 * Resolves an active API key from Authorization Bearer or x-api-key headers, updates last_used_at,
 * and returns the owning author DID.
 */
export async function resolveApiKeyAuthor(
  request: Request,
  db: D1Database,
  now = new Date(),
): Promise<string | null> {
  const secret = extractBearerOrApiKey(request);
  if (!secret) return null;
  const keyHash = await sha256Hex(secret);
  const row = await db
    .prepare(
      `SELECT k.id, k.author_did
       FROM api_keys k
       JOIN accounts a ON a.did = k.author_did
       WHERE k.key_hash = ? AND k.revoked_at IS NULL AND a.status = 'active'`,
    )
    .bind(keyHash)
    .first<{ id: string; author_did: string }>();
  if (!row) return null;

  await db
    .prepare(`UPDATE api_keys SET last_used_at = ? WHERE id = ?`)
    .bind(now.toISOString(), row.id)
    .run();
  return row.author_did;
}

/**
 * Records API activity when a request carries a valid API key or authenticated session.
 */
export async function recordRequestApiActivity(
  request: Request,
  db: D1Database,
  sessionSecret?: string,
): Promise<string | null> {
  const apiKeyDid = await resolveApiKeyAuthor(request, db);
  if (apiKeyDid) {
    await recordApiActivity(db, apiKeyDid);
    return apiKeyDid;
  }
  const session = await resolveSessionFromRequest(request, db, sessionSecret, {
    allowSuspended: true,
  });
  if (session) {
    await recordApiActivity(db, session.did);
    return session.did;
  }
  return null;
}

async function fetchUserActivityFeed(db: D1Database, authorDid: string): Promise<ActivityFeedItem[]> {
  const [reviewsRes, watchesRes, stacksRes, submissionsRes] = await Promise.all([
    db
      .prepare(
        `SELECT at_uri, subject_url, rating, title, created_at
         FROM reviews
         WHERE author_did = ?
         ORDER BY created_at DESC
         LIMIT 15`,
      )
      .bind(authorDid)
      .all<{
        at_uri: string;
        subject_url: string;
        rating: number | null;
        title: string | null;
        created_at: string;
      }>(),
    db
      .prepare(
        `SELECT at_uri, subject_url, created_at
         FROM watches
         WHERE author_did = ?
         ORDER BY created_at DESC
         LIMIT 15`,
      )
      .bind(authorDid)
      .all<{
        at_uri: string;
        subject_url: string;
        created_at: string;
      }>(),
    db
      .prepare(
        `SELECT at_uri, name, is_public, created_at
         FROM stacks
         WHERE author_did = ?
         ORDER BY created_at DESC
         LIMIT 15`,
      )
      .bind(authorDid)
      .all<{
        at_uri: string;
        name: string;
        is_public: number;
        created_at: string;
      }>(),
    db
      .prepare(
        `SELECT id, name, subject_url, status, created_at
         FROM submissions
         WHERE submitter_did = ?
         ORDER BY created_at DESC
         LIMIT 15`,
      )
      .bind(authorDid)
      .all<{
        id: string;
        name: string;
        subject_url: string;
        status: string;
        created_at: string;
      }>(),
  ]);

  const items: ActivityFeedItem[] = [];

  for (const r of reviewsRes.results ?? []) {
    const stars = typeof r.rating === 'number' ? `${r.rating}/5` : '';
    const detail = [stars, r.title?.trim() ?? ''].filter(Boolean).join(' · ') || undefined;
    items.push({
      id: `review:${r.at_uri}`,
      kind: 'review',
      title: 'Reviewed a resource',
      subjectUrl: r.subject_url,
      detail,
      createdAt: r.created_at,
    });
  }

  for (const w of watchesRes.results ?? []) {
    items.push({
      id: `watch:${w.at_uri}`,
      kind: 'watch',
      title: 'Added to Watchlist / Bookmarks',
      subjectUrl: w.subject_url,
      createdAt: w.created_at,
    });
  }

  for (const s of stacksRes.results ?? []) {
    items.push({
      id: `stack:${s.at_uri}`,
      kind: 'stack',
      title: `Created project stack "${s.name}"`,
      detail: s.is_public ? 'Public' : 'Private',
      createdAt: s.created_at,
    });
  }

  for (const sub of submissionsRes.results ?? []) {
    items.push({
      id: `submission:${sub.id}`,
      kind: 'submission',
      title: `Submitted "${sub.name}"`,
      subjectUrl: sub.subject_url,
      detail: sub.status,
      createdAt: sub.created_at,
    });
  }

  items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return items.slice(0, MAX_FEED_ITEMS);
}

async function handleGetActivity(request: Request, env: AuthEnv): Promise<Response> {
  let authorDid: string | null = null;
  const session = await resolveSessionFromRequest(request, env.DB, env.SESSION_SECRET, {
    allowSuspended: true,
  });
  if (session) {
    authorDid = session.did;
  } else {
    authorDid = await resolveApiKeyAuthor(request, env.DB);
    if (authorDid) {
      await recordApiActivity(env.DB, authorDid);
    }
  }

  if (!authorDid) {
    return apiError(401, 'unauthenticated', { message: 'Authentication required' });
  }

  const todayUtc = formatUtcDate(new Date());
  const startUtc = addUtcDays(todayUtc, -(ACTIVITY_WINDOW_DAYS - 1));

  const [daysResult, feed] = await Promise.all([
    env.DB.prepare(
      `SELECT activity_date, visit_count, api_count
       FROM user_activity_days
       WHERE author_did = ? AND activity_date >= ?
       ORDER BY activity_date ASC`,
    )
      .bind(authorDid, startUtc)
      .all<RawActivityDayRow>(),
    fetchUserActivityFeed(env.DB, authorDid),
  ]);

  const days: ActivityDayItem[] = (daysResult.results ?? []).map((row) => {
    const visitCount = Number(row.visit_count ?? 0);
    const apiCount = Number(row.api_count ?? 0);
    return {
      date: row.activity_date,
      visitCount,
      apiCount,
      total: visitCount + apiCount,
    };
  });

  const activeDates = days.filter((d) => d.total > 0).map((d) => d.date);
  const { currentStreak, longestStreak } = computeStreaks(activeDates, todayUtc);

  return json(
    { ok: true, days, currentStreak, longestStreak, feed },
    { headers: { 'cache-control': 'no-store' } },
  );
}

async function handlePostActivityPing(request: Request, env: AuthEnv): Promise<Response> {
  const session = await resolveSessionFromRequest(request, env.DB, env.SESSION_SECRET, {
    allowSuspended: true,
  });
  if (!session) {
    return apiError(401, 'unauthenticated', { message: 'Authentication required' });
  }

  const now = new Date();
  const activityDate = formatUtcDate(now);
  const updatedAt = now.toISOString();

  await env.DB.prepare(
    `INSERT INTO user_activity_days (author_did, activity_date, visit_count, api_count, updated_at)
     VALUES (?, ?, 1, 0, ?)
     ON CONFLICT(author_did, activity_date) DO UPDATE SET
       visit_count = visit_count + 1,
       updated_at = excluded.updated_at`,
  )
    .bind(session.did, activityDate, updatedAt)
    .run();

  const row = await env.DB.prepare(
    `SELECT activity_date, visit_count, api_count
     FROM user_activity_days
     WHERE author_did = ? AND activity_date = ?`,
  )
    .bind(session.did, activityDate)
    .first<RawActivityDayRow>();

  const visitCount = Number(row?.visit_count ?? 1);
  const apiCount = Number(row?.api_count ?? 0);

  return json(
    {
      ok: true,
      date: activityDate,
      visitCount,
      apiCount,
      total: visitCount + apiCount,
    },
    { headers: { 'cache-control': 'no-store' } },
  );
}

export async function handleActivityRoute(request: Request, env: AuthEnv): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname === API_ACTIVITY_PING_ROUTE) {
    if (request.method === 'POST') return handlePostActivityPing(request, env);
    return apiError(405, 'method_not_allowed');
  }
  if (isReadMethod(request)) return handleGetActivity(request, env);
  return apiError(405, 'method_not_allowed');
}

function mapApiKeyRow(row: RawApiKeyRow): ApiKeyMetadata {
  return {
    id: row.id,
    label: row.label,
    keyPrefix: row.key_prefix,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    revokedAt: row.revoked_at,
  };
}

async function handleGetKeys(request: Request, env: AuthEnv): Promise<Response> {
  const session = await resolveSessionFromRequest(request, env.DB, env.SESSION_SECRET, {
    allowSuspended: true,
  });
  if (!session) {
    return apiError(401, 'unauthenticated', { message: 'Authentication required' });
  }

  const { results } = await env.DB.prepare(
    `SELECT id, label, key_prefix, created_at, last_used_at, revoked_at
     FROM api_keys
     WHERE author_did = ?
     ORDER BY created_at DESC`,
  )
    .bind(session.did)
    .all<RawApiKeyRow>();

  const keys = (results ?? []).map(mapApiKeyRow);
  return json({ ok: true, keys }, { headers: { 'cache-control': 'no-store' } });
}

async function handlePostKey(request: Request, env: AuthEnv): Promise<Response> {
  const session = await resolveSessionFromRequest(request, env.DB, env.SESSION_SECRET, {
    allowSuspended: true,
  });
  if (!session) {
    return apiError(401, 'unauthenticated', { message: 'Authentication required' });
  }

  const rawBody = await readBody(request, MAX_KEY_BODY_BYTES);
  if (rawBody === null) {
    return apiError(413, 'too_large', { message: 'Request body exceeds 8 KB limit' });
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

  const input = parsed as Record<string, unknown>;
  const label = typeof input.label === 'string' ? input.label.trim() : '';
  if (!label || label.length > MAX_KEY_LABEL_LENGTH) {
    return apiError(400, 'invalid_parameter', {
      parameter: 'label',
      message: `label must be 1 to ${MAX_KEY_LABEL_LENGTH} characters`,
    });
  }

  const nowIso = new Date().toISOString();
  const reissueId = typeof input.reissueId === 'string' ? input.reissueId.trim() : '';
  if (reissueId) {
    const existing = await env.DB.prepare(
      `SELECT id FROM api_keys WHERE id = ? AND author_did = ?`,
    )
      .bind(reissueId, session.did)
      .first<{ id: string }>();
    if (!existing) {
      return apiError(404, 'not_found', { message: 'API key to reissue was not found' });
    }
    await env.DB.prepare(
      `UPDATE api_keys SET revoked_at = COALESCE(revoked_at, ?) WHERE id = ? AND author_did = ?`,
    )
      .bind(nowIso, reissueId, session.did)
      .run();
  }

  const secret = generateApiKeySecret();
  const keyPrefix = secret.slice(0, 16);
  const keyHash = await sha256Hex(secret);
  const id = crypto.randomUUID();

  await env.DB.prepare(
    `INSERT INTO api_keys (id, author_did, label, key_prefix, key_hash, created_at, last_used_at, revoked_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL, NULL)`,
  )
    .bind(id, session.did, label, keyPrefix, keyHash, nowIso)
    .run();

  const key: ApiKeyMetadata = {
    id,
    label,
    keyPrefix,
    createdAt: nowIso,
    lastUsedAt: null,
    revokedAt: null,
  };

  return json({ ok: true, key, secret }, { status: 201, headers: { 'cache-control': 'no-store' } });
}

async function handleDeleteKey(request: Request, env: AuthEnv): Promise<Response> {
  const session = await resolveSessionFromRequest(request, env.DB, env.SESSION_SECRET, {
    allowSuspended: true,
  });
  if (!session) {
    return apiError(401, 'unauthenticated', { message: 'Authentication required' });
  }

  const url = new URL(request.url);
  const id = url.searchParams.get('id')?.trim() ?? '';
  if (!id) {
    return apiError(400, 'invalid_parameter', {
      parameter: 'id',
      message: 'id query parameter is required',
    });
  }

  const existing = await env.DB.prepare(
    `SELECT id, revoked_at FROM api_keys WHERE id = ? AND author_did = ?`,
  )
    .bind(id, session.did)
    .first<{ id: string; revoked_at: string | null }>();
  if (!existing) {
    return apiError(404, 'not_found', { message: 'API key not found' });
  }

  const revokedAt = existing.revoked_at ?? new Date().toISOString();
  if (!existing.revoked_at) {
    await env.DB.prepare(
      `UPDATE api_keys SET revoked_at = ? WHERE id = ? AND author_did = ?`,
    )
      .bind(revokedAt, id, session.did)
      .run();
  }

  return json({ ok: true, id, revokedAt }, { headers: { 'cache-control': 'no-store' } });
}

export async function handleKeysRoute(request: Request, env: AuthEnv): Promise<Response> {
  if (isReadMethod(request)) return handleGetKeys(request, env);
  if (request.method === 'POST') return handlePostKey(request, env);
  if (request.method === 'DELETE') return handleDeleteKey(request, env);
  return apiError(405, 'method_not_allowed');
}
