import type { AdminEnv } from '../admin/routes.js';
import type { AuthEnv } from '../auth/routes.js';
import { resolveSessionFromRequest } from '../auth/session.js';
import { loadSubject } from '../auth/subject.js';
import { apiError, isReadMethod, json, readBody } from '../http.js';
import { evaluatePermission } from '../permissions.js';

export const API_PETITIONS_ROUTE = '/api/petitions';
export const ADMIN_PETITIONS_PREFIX = '/api/admin/petitions';

const MAX_PETITION_BODY_BYTES = 16 * 1024;
const MAX_PETITION_ID_LENGTH = 128;
const NO_STORE = { 'cache-control': 'no-store' };

export type PetitionType = 'org_claim' | 'replacement_repo' | 'external_claim';
export type PetitionStatus = 'pending' | 'approved' | 'denied';

const PETITION_TYPES = new Set<PetitionType>(['org_claim', 'replacement_repo', 'external_claim']);
const ADMIN_STATUS_FILTERS = new Set(['pending', 'approved', 'denied', 'all']);

export interface PetitionEntry {
  id: string;
  itemId: string;
  type: PetitionType;
  githubOrgId: string | null;
  replacementRepoUrl: string | null;
  requesterDid: string;
  status: PetitionStatus;
  resolvedByDid: string | null;
}

export interface AdminPetitionEntry extends PetitionEntry {
  requesterHandle: string | null;
  requesterDisplayName: string | null;
  requesterGitHubLogin: string | null;
}

interface RawPetitionRow {
  id: string;
  item_id: string;
  type: PetitionType;
  github_org_id: string | null;
  replacement_repo_url: string | null;
  requester_did: string;
  status: PetitionStatus;
  resolved_by_did: string | null;
}

interface RawAdminPetitionRow extends RawPetitionRow {
  requester_handle: string | null;
  requester_display_name: string | null;
  requester_github_login: string | null;
}

function methodNotAllowed(allow: string): Response {
  const response = apiError(405, 'method_not_allowed');
  response.headers.set('allow', allow);
  return response;
}

function toPetitionEntry(row: RawPetitionRow): PetitionEntry {
  return {
    id: row.id,
    itemId: row.item_id,
    type: row.type,
    githubOrgId: row.github_org_id,
    replacementRepoUrl: row.replacement_repo_url,
    requesterDid: row.requester_did,
    status: row.status,
    resolvedByDid: row.resolved_by_did,
  };
}

function isValidHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

async function readJsonObject(request: Request): Promise<Record<string, unknown> | Response> {
  const rawBody = await readBody(request, MAX_PETITION_BODY_BYTES);
  if (rawBody === null) {
    return apiError(413, 'too_large', { message: 'Petition payload exceeds 16 KB limit' });
  }
  try {
    const parsed: unknown = JSON.parse(rawBody);
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Handled below.
  }
  return apiError(400, 'invalid_json', { message: 'Body must be a JSON object' });
}

async function handleGetPetitions(request: Request, env: AuthEnv): Promise<Response> {
  const session = await resolveSessionFromRequest(request, env.DB, env.SESSION_SECRET, {
    allowSuspended: true,
  });
  if (!session) {
    return apiError(401, 'unauthenticated', { message: 'Authentication required' });
  }

  const subject = await loadSubject(env.DB, session.did);
  if (!subject) {
    return apiError(401, 'unauthenticated', { message: 'Authentication required' });
  }
  if (subject.status === 'suspended') {
    return apiError(403, 'account_suspended', { message: 'This account is suspended.' });
  }

  const { results } = await env.DB.prepare(
    `SELECT id, item_id, type, github_org_id, replacement_repo_url, requester_did, status, resolved_by_did
     FROM petitions
     WHERE requester_did = ?
     ORDER BY rowid DESC`,
  )
    .bind(session.did)
    .all<RawPetitionRow>();

  return json(
    { ok: true, petitions: (results ?? []).map(toPetitionEntry) },
    { headers: NO_STORE },
  );
}

async function handlePostPetition(request: Request, env: AuthEnv): Promise<Response> {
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
      { message: 'Account is not permitted to submit petitions' },
    );
  }

  const body = await readJsonObject(request);
  if (body instanceof Response) return body;

  const itemId = typeof body.itemId === 'string' ? body.itemId.trim() : '';
  if (!itemId) {
    return apiError(400, 'invalid_field', {
      field: 'itemId',
      message: 'itemId must be a non-empty string',
    });
  }

  const rawType = body.type;
  if (typeof rawType !== 'string' || !PETITION_TYPES.has(rawType as PetitionType)) {
    return apiError(400, 'invalid_field', {
      field: 'type',
      message: 'type must be org_claim, replacement_repo, or external_claim',
    });
  }
  const type = rawType as PetitionType;

  const githubOrgId =
    typeof body.githubOrgId === 'string' && body.githubOrgId.trim().length > 0
      ? body.githubOrgId.trim()
      : null;
  if (type === 'org_claim' && !githubOrgId) {
    return apiError(400, 'invalid_field', {
      field: 'githubOrgId',
      message: 'githubOrgId is required for org_claim petitions',
    });
  }

  const replacementRepoUrl =
    typeof body.replacementRepoUrl === 'string' && body.replacementRepoUrl.trim().length > 0
      ? body.replacementRepoUrl.trim()
      : null;
  if (type === 'replacement_repo' && (!replacementRepoUrl || !isValidHttpUrl(replacementRepoUrl))) {
    return apiError(400, 'invalid_field', {
      field: 'replacementRepoUrl',
      message: 'replacementRepoUrl must be a valid http or https URL for replacement_repo petitions',
    });
  }
  if (replacementRepoUrl && !isValidHttpUrl(replacementRepoUrl)) {
    return apiError(400, 'invalid_field', {
      field: 'replacementRepoUrl',
      message: 'replacementRepoUrl must be a valid http or https URL',
    });
  }

  const resource = await env.DB.prepare('SELECT id FROM resources WHERE id = ?')
    .bind(itemId)
    .first<{ id: string }>();
  if (!resource) {
    return apiError(404, 'not_found', { message: 'Listing not found' });
  }

  const existing = await env.DB.prepare(
    `SELECT id
     FROM petitions
     WHERE item_id = ? AND requester_did = ? AND type = ? AND status = 'pending'`,
  )
    .bind(itemId, session.did, type)
    .first<{ id: string }>();
  if (existing) {
    return apiError(409, 'conflict', {
      message: 'A pending petition of this type already exists for this listing',
    });
  }

  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO petitions (id, item_id, type, github_org_id, replacement_repo_url, requester_did, status, resolved_by_did)
     VALUES (?, ?, ?, ?, ?, ?, 'pending', NULL)`,
  )
    .bind(id, itemId, type, githubOrgId, replacementRepoUrl, session.did)
    .run();

  const petition: PetitionEntry = {
    id,
    itemId,
    type,
    githubOrgId,
    replacementRepoUrl,
    requesterDid: session.did,
    status: 'pending',
    resolvedByDid: null,
  };

  return json({ ok: true, petition }, { status: 201, headers: NO_STORE });
}

/**
 * Handles `GET /api/petitions` and `POST /api/petitions`.
 */
export async function handlePetitionsRoute(request: Request, env: AuthEnv): Promise<Response> {
  if (isReadMethod(request)) {
    return handleGetPetitions(request, env);
  }
  if (request.method === 'POST') {
    return handlePostPetition(request, env);
  }
  return methodNotAllowed('GET, HEAD, POST');
}

/**
 * Handles `GET /api/admin/petitions` and `POST /api/admin/petitions/:id/resolve`.
 */
export async function handleAdminPetitionsRoute(
  request: Request,
  env: AdminEnv,
  nowMs: number = Date.now(),
): Promise<Response> {
  const session = await resolveSessionFromRequest(request, env.DB, env.SESSION_SECRET, {
    allowSuspended: true,
  });
  if (!session) {
    return apiError(401, 'unauthenticated', { message: 'Sign in to use the petitions API.' });
  }

  const subject = await loadSubject(env.DB, session.did);
  if (!subject) {
    return apiError(401, 'unauthenticated', { message: 'Sign in to use the petitions API.' });
  }
  if (subject.status === 'suspended') {
    return apiError(403, 'account_suspended', { message: 'This account is suspended.' });
  }

  const decision = evaluatePermission(subject, 'ops:petitions');
  if (!decision.allowed) {
    return apiError(403, 'forbidden', {
      message: "This account isn't allowed to manage petitions.",
    });
  }

  const url = new URL(request.url);
  if (url.pathname === ADMIN_PETITIONS_PREFIX) {
    if (!isReadMethod(request)) {
      return methodNotAllowed('GET, HEAD');
    }

    const statusParam = url.searchParams.get('status')?.trim() || 'pending';
    if (!ADMIN_STATUS_FILTERS.has(statusParam)) {
      return apiError(400, 'invalid_parameter', {
        parameter: 'status',
        message: 'status must be pending, approved, denied, or all',
      });
    }

    const { results } = await env.DB.prepare(
      `SELECT
         pt.id,
         pt.item_id,
         pt.type,
         pt.github_org_id,
         pt.replacement_repo_url,
         pt.requester_did,
         pt.status,
         pt.resolved_by_did,
         a.handle AS requester_handle,
         p.profile_json ->> '$.displayName' AS requester_display_name,
         g.github_login AS requester_github_login
       FROM petitions pt
       LEFT JOIN accounts a ON a.did = pt.requester_did
       LEFT JOIN profiles p ON p.author_did = pt.requester_did
       LEFT JOIN github_links g ON g.author_did = pt.requester_did
       WHERE (?1 = 'all' OR pt.status = ?1)
       ORDER BY pt.rowid DESC`,
    )
      .bind(statusParam)
      .all<RawAdminPetitionRow>();

    const petitions: AdminPetitionEntry[] = (results ?? []).map((row) => ({
      ...toPetitionEntry(row),
      requesterHandle: row.requester_handle,
      requesterDisplayName: row.requester_display_name,
      requesterGitHubLogin: row.requester_github_login,
    }));

    return json({ ok: true, petitions }, { headers: NO_STORE });
  }

  const resolveMatch = /^\/api\/admin\/petitions\/([^/]+)\/resolve$/.exec(url.pathname);
  if (!resolveMatch) {
    return apiError(404, 'not_found');
  }

  if (request.method !== 'POST') {
    return methodNotAllowed('POST');
  }
  if (request.headers.get('origin') !== url.origin) {
    return apiError(403, 'cross_origin', { message: 'Send changes from the dashboard itself.' });
  }

  let petitionId: string;
  try {
    petitionId = decodeURIComponent(resolveMatch[1]);
  } catch {
    return apiError(400, 'invalid_parameter', {
      parameter: 'id',
      message: 'The petition id is not valid.',
    });
  }
  if (!petitionId || petitionId.length > MAX_PETITION_ID_LENGTH) {
    return apiError(400, 'invalid_parameter', {
      parameter: 'id',
      message: 'The petition id is not valid.',
    });
  }

  const body = await readJsonObject(request);
  if (body instanceof Response) return body;

  const resolution = body.decision;
  if (resolution !== 'approved' && resolution !== 'denied') {
    return apiError(400, 'invalid_field', {
      field: 'decision',
      message: 'decision must be approved or denied',
    });
  }

  const petition = await env.DB.prepare(
    `SELECT id, item_id, type, github_org_id, replacement_repo_url, requester_did, status, resolved_by_did
     FROM petitions
     WHERE id = ?`,
  )
    .bind(petitionId)
    .first<RawPetitionRow>();

  if (!petition) {
    return apiError(404, 'not_found', { message: 'Petition not found' });
  }
  if (petition.status !== 'pending') {
    return apiError(409, 'conflict', { message: 'Petition has already been resolved' });
  }

  const nowIso = new Date(nowMs).toISOString();
  const statements: D1PreparedStatement[] = [
    env.DB.prepare(
      `UPDATE petitions
       SET status = ?1, resolved_by_did = ?2
       WHERE id = ?3 AND status = 'pending'`,
    ).bind(resolution, session.did, petitionId),
  ];

  if (
    resolution === 'approved' &&
    (petition.type === 'org_claim' || petition.type === 'external_claim')
  ) {
    statements.push(
      env.DB.prepare(
        `INSERT INTO item_maintainers (item_id, did, role, invited_by_did, accepted_at)
         VALUES (?1, ?2, 'owner', ?3, ?4)
         ON CONFLICT(item_id, did) DO UPDATE SET
           role = 'owner',
           invited_by_did = excluded.invited_by_did,
           accepted_at = COALESCE(item_maintainers.accepted_at, excluded.accepted_at)`,
      ).bind(petition.item_id, petition.requester_did, session.did, nowIso),
      env.DB.prepare(
        `INSERT INTO role_grants (did, role, granted_by_did, granted_at)
         VALUES (?1, 'maintainer', ?2, ?3)
         ON CONFLICT(did, role) DO NOTHING`,
      ).bind(petition.requester_did, session.did, nowIso),
    );
  }

  statements.push(
    env.DB.prepare(
      `INSERT INTO admin_actions (id, actor_did, actor_handle, action, target_id, detail_json, created_at)
       VALUES (?1, ?2, ?3, 'resolve_petition', ?4, ?5, ?6)`,
    ).bind(
      crypto.randomUUID(),
      session.did,
      session.handle,
      petitionId,
      JSON.stringify({
        targetType: 'petition',
        decision: resolution,
        itemId: petition.item_id,
        type: petition.type,
        requesterDid: petition.requester_did,
      }),
      nowIso,
    ),
  );

  await env.DB.batch(statements);

  return json({ ok: true, id: petitionId, status: resolution }, { headers: NO_STORE });
}
