import { normalizeSubjectUrl } from '../../../app/src/lib/subjectUrl.js';
import { OAuthFlowError } from '../auth/atprotoOAuth.js';
import { createPdsRecord, deletePdsRecord, PdsClientError } from '../auth/pdsClient.js';
import type { AuthEnv } from '../auth/routes.js';
import { resolveSessionFromRequest } from '../auth/session.js';
import { loadSubject } from '../auth/subject.js';
import { apiError, isReadMethod, json, readBody } from '../http.js';
import { LEXICON_NSIDS } from '../lexicons/namespace.js';
import type { StackItem } from '../lexicons/types.js';
import { validateRecord } from '../lexicons/validate.js';
import { evaluatePermission } from '../permissions.js';
import type { Outbound } from '../submissions.js';

export const API_STACKS_ROUTE = '/api/stacks';

const MAX_STACK_BODY_BYTES = 64 * 1024;
const MAX_STACKS_LIMIT = 50;

export interface EnrichedStack {
  atUri: string;
  authorDid: string;
  authorHandle: string | null;
  authorDisplayName: string | null;
  authorAvatarUrl: string | null;
  authorGithubLogin: string | null;
  name: string;
  description: string | null;
  targetUeVersion: string | null;
  items: StackItem[];
  isPublic: boolean;
  createdAt: string;
}

interface RawStackRow {
  at_uri: string;
  author_did: string;
  author_handle: string | null;
  profile_json: string | null;
  author_github_login: string | null;
  name: string;
  description: string | null;
  target_ue_version: string | null;
  items_json: string;
  is_public: number;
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

function parseItemsJson(itemsJson: string): StackItem[] {
  try {
    const parsed = JSON.parse(itemsJson);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is StackItem =>
        Boolean(item) &&
        typeof item === 'object' &&
        !Array.isArray(item) &&
        typeof (item as Record<string, unknown>).subjectUrl === 'string',
    );
  } catch {
    return [];
  }
}

function parseAtUri(atUri: string): { did: string; collection: string; rkey: string } | null {
  if (!atUri.startsWith('at://')) return null;
  const parts = atUri.slice(5).split('/');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) return null;
  return { did: parts[0], collection: parts[1], rkey: parts[2] };
}

async function handleGetStacks(request: Request, env: AuthEnv): Promise<Response> {
  const url = new URL(request.url);
  const authorDid = url.searchParams.get('authorDid')?.trim() ?? '';
  const atUri = url.searchParams.get('atUri')?.trim() ?? '';
  const includePrivate = url.searchParams.get('includePrivate') === '1';

  const conditions = [`a.status = 'active'`];
  const bindings: Array<string | number> = [];

  if (includePrivate) {
    const session = await resolveSessionFromRequest(request, env.DB, env.SESSION_SECRET);
    if (session?.did) {
      conditions.push('(s.is_public = 1 OR s.author_did = ?)');
      bindings.push(session.did);
    } else {
      conditions.push('s.is_public = 1');
    }
  } else {
    conditions.push('s.is_public = 1');
  }

  if (atUri) {
    conditions.push('s.at_uri = ?');
    bindings.push(atUri);
  }
  if (authorDid) {
    conditions.push('s.author_did = ?');
    bindings.push(authorDid);
  }
  bindings.push(MAX_STACKS_LIMIT);

  const { results } = await env.DB.prepare(
    `SELECT
       s.at_uri,
       s.author_did,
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
       s.name,
       s.description,
       s.target_ue_version,
       s.items_json,
       s.is_public,
       s.created_at
     FROM stacks s
     JOIN accounts a ON a.did = s.author_did
     LEFT JOIN profiles p ON p.author_did = s.author_did
     LEFT JOIN github_links g ON g.author_did = s.author_did
     WHERE ${conditions.join(' AND ')}
     ORDER BY s.created_at DESC
     LIMIT ?`,
  )
    .bind(...bindings)
    .all<RawStackRow>();

  const stacks: EnrichedStack[] = (results ?? []).map((row) => {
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
      targetUeVersion: row.target_ue_version,
      items: parseItemsJson(row.items_json),
      isPublic: row.is_public !== 0,
      createdAt: row.created_at,
    };
  });

  return json({ ok: true, stacks }, { headers: { 'cache-control': 'no-store' } });
}

async function handlePostStack(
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

  const rawBody = await readBody(request, MAX_STACK_BODY_BYTES);
  if (rawBody === null) {
    return apiError(413, 'too_large', { message: 'Stack payload exceeds 64 KB limit' });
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
  const isPublic = typeof inputObj.isPublic === 'boolean' ? inputObj.isPublic : true;
  const { isPublic: _ignoredIsPublic, ...recordFields } = inputObj;
  const normalizedItems = Array.isArray(inputObj.items)
    ? inputObj.items.map((item) => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
        const itemObj = item as Record<string, unknown>;
        const normalizedSubjectUrl =
          typeof itemObj.subjectUrl === 'string' && itemObj.subjectUrl.trim().length > 0
            ? normalizeSubjectUrl(itemObj.subjectUrl)
            : itemObj.subjectUrl;
        return {
          ...itemObj,
          subjectUrl: normalizedSubjectUrl,
        };
      })
    : inputObj.items;

  const createdAt = new Date().toISOString();
  const collection = LEXICON_NSIDS.stack;
  const payload = {
    ...recordFields,
    $type: inputObj.$type ?? collection,
    items: normalizedItems,
    createdAt,
  };

  const validation = validateRecord('stack', payload);
  if (!validation.ok) {
    return json(
      { error: 'validation_error', issues: validation.errors },
      { status: 400, headers: { 'cache-control': 'no-store' } },
    );
  }
  const stack = validation.value;

  let pdsResult: { uri: string; cid: string };
  try {
    pdsResult = await createPdsRecord(env.DB, env, session, collection, stack, outbound);
  } catch (error) {
    if (error instanceof PdsClientError || error instanceof OAuthFlowError) {
      return apiError(error.status, error.code, { message: error.message });
    }
    throw error;
  }

  const description = stack.description ?? null;
  const targetUeVersion = stack.targetUeVersion ?? null;
  const itemsJson = JSON.stringify(stack.items);

  await env.DB.prepare(
    `INSERT INTO stacks (
       at_uri, author_did, name, description, target_ue_version, items_json, is_public, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      pdsResult.uri,
      session.did,
      stack.name,
      description,
      targetUeVersion,
      itemsJson,
      isPublic ? 1 : 0,
      stack.createdAt,
    )
    .run();

  return json(
    {
      ok: true,
      atUri: pdsResult.uri,
      stack: {
        atUri: pdsResult.uri,
        authorDid: session.did,
        name: stack.name,
        description,
        targetUeVersion,
        items: stack.items,
        isPublic,
        createdAt: stack.createdAt,
      },
    },
    { status: 201, headers: { 'cache-control': 'no-store' } },
  );
}

async function handleDeleteStack(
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

  const row = await env.DB.prepare(`SELECT at_uri, author_did FROM stacks WHERE at_uri = ?`)
    .bind(atUri)
    .first<{ at_uri: string; author_did: string }>();

  if (!row) {
    return apiError(404, 'not_found', { message: 'Stack not found' });
  }

  const subject = await loadSubject(env.DB, session.did);
  const decision = evaluatePermission(subject, 'stack:delete', { authorDid: row.author_did });
  if (!decision.allowed) {
    return apiError(
      403,
      decision.reason === 'account_suspended' ? 'account_suspended' : 'forbidden',
      { message: 'Not permitted to delete this stack' },
    );
  }

  // Only delete from the user's PDS when the author is deleting their own stack;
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

  await env.DB.prepare(`DELETE FROM stacks WHERE at_uri = ?`).bind(atUri).run();

  return json({ ok: true }, { headers: { 'cache-control': 'no-store' } });
}

async function handlePatchStack(request: Request, env: AuthEnv): Promise<Response> {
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
      { message: 'Account is not permitted to update stacks' },
    );
  }

  const rawBody = await readBody(request, MAX_STACK_BODY_BYTES);
  if (rawBody === null) {
    return apiError(413, 'too_large', { message: 'Stack payload exceeds 64 KB limit' });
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

  const body = parsed as Record<string, unknown>;
  const url = new URL(request.url);
  const atUri =
    typeof body.atUri === 'string' && body.atUri.trim()
      ? body.atUri.trim()
      : (url.searchParams.get('atUri')?.trim() ?? '');
  if (!atUri) {
    return apiError(400, 'invalid_parameter', { message: 'atUri is required' });
  }
  const hasIsPublic = typeof body.isPublic === 'boolean';
  const hasItems = Array.isArray(body.items);
  if (!hasIsPublic && !hasItems) {
    return apiError(400, 'invalid_parameter', {
      message: 'isPublic boolean or items array is required',
    });
  }

  let normalizedItems: StackItem[] | null = null;
  if (hasItems) {
    const rawItems = body.items as unknown[];
    const seen = new Set<string>();
    const collected: StackItem[] = [];
    for (const raw of rawItems) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const obj = raw as Record<string, unknown>;
      if (typeof obj.subjectUrl !== 'string' || !obj.subjectUrl.trim()) continue;
      const normalizedUrl = normalizeSubjectUrl(obj.subjectUrl);
      if (seen.has(normalizedUrl)) continue;
      seen.add(normalizedUrl);
      const note = typeof obj.note === 'string' && obj.note.trim() ? obj.note.trim() : undefined;
      collected.push({ subjectUrl: normalizedUrl, ...(note ? { note } : {}) });
    }
    normalizedItems = collected;
  }

  const row = await env.DB.prepare(
    `SELECT at_uri, author_did, is_public, items_json FROM stacks WHERE at_uri = ?`,
  )
    .bind(atUri)
    .first<{ at_uri: string; author_did: string; is_public: number; items_json: string }>();

  if (!row) {
    return apiError(404, 'not_found', { message: 'Stack not found' });
  }

  if (row.author_did !== session.did) {
    return apiError(403, 'forbidden', { message: 'Not permitted to update this stack' });
  }

  const nextPublic = hasIsPublic ? Boolean(body.isPublic) : row.is_public === 1;
  const nextItemsJson = normalizedItems ? JSON.stringify(normalizedItems) : row.items_json;

  await env.DB.prepare(
    `UPDATE stacks SET is_public = ?, items_json = ? WHERE at_uri = ? AND author_did = ?`,
  )
    .bind(nextPublic ? 1 : 0, nextItemsJson, atUri, session.did)
    .run();

  return json(
    {
      ok: true,
      atUri,
      isPublic: nextPublic,
      ...(normalizedItems ? { items: normalizedItems } : {}),
    },
    { headers: { 'cache-control': 'no-store' } },
  );
}

/**
 * Handles `GET /api/stacks`, `POST /api/stacks`, `PATCH /api/stacks`, and `DELETE /api/stacks`.
 */
export async function handleStacksRoute(
  request: Request,
  env: AuthEnv,
  outbound?: Outbound,
): Promise<Response> {
  if (isReadMethod(request)) {
    return handleGetStacks(request, env);
  }
  if (request.method === 'POST') {
    return handlePostStack(request, env, outbound);
  }
  if (request.method === 'PATCH') {
    return handlePatchStack(request, env);
  }
  if (request.method === 'DELETE') {
    return handleDeleteStack(request, env, outbound);
  }
  const response = apiError(405, 'method_not_allowed');
  response.headers.set('allow', 'GET, HEAD, POST, PATCH, DELETE');
  return response;
}
