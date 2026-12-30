import type { AuthEnv } from '../auth/routes.js';
import { resolveSessionFromRequest } from '../auth/session.js';
import { loadItemMaintainers, loadSubject } from '../auth/subject.js';
import { apiError, json, methodNotAllowed, readBody } from '../http.js';
import { evaluatePermission, type Subject } from '../permissions.js';
import type { Outbound } from '../submissions.js';
import { startWorkflow, type WorkflowEnv } from '../workflows.js';

export const API_HELP_REQUESTS_ROUTE = '/api/help-requests';
export const API_CODE_REVIEW_RUNS_ROUTE = '/api/code-review/runs';
export const CODE_REVIEW_WORKFLOW = 'code-review.yml';

export const VALID_HELP_STATUSES = ['open', 'resolved', 'dismissed'] as const;
export type HelpRequestStatus = (typeof VALID_HELP_STATUSES)[number];

export const VALID_TRIGGER_KINDS = ['submit', 'release', 'branch', 'manual'] as const;
export type CodeReviewTriggerKind = (typeof VALID_TRIGGER_KINDS)[number];

export const VALID_RUN_STATUSES = ['queued', 'running', 'completed', 'failed'] as const;
export type CodeReviewRunStatus = (typeof VALID_RUN_STATUSES)[number];

export const VALID_REVIEW_CHECKS = ['safety', 'quality', 'style', 'health'] as const;
export type CodeReviewCheckType = (typeof VALID_REVIEW_CHECKS)[number];

const MAX_BODY_BYTES = 16 * 1024;
const MAX_HELP_MESSAGE_LENGTH = 2000;
const MAX_RESOLUTION_LENGTH = 2000;
const NO_STORE = { 'cache-control': 'no-store' };

interface RawHelpRequestRow {
  id: string;
  resource_id: string;
  author_did: string;
  message: string;
  status: HelpRequestStatus;
  resolution: string | null;
  responder_did: string | null;
  created_at: string;
  updated_at: string;
}

export interface HelpRequestEntry {
  id: string;
  resourceId: string;
  authorDid: string;
  message: string;
  status: HelpRequestStatus;
  resolution: string | null;
  responderDid: string | null;
  createdAt: string;
  updatedAt: string;
}

interface RawCodeReviewRunRow {
  id: string;
  resource_id: string;
  trigger_kind: CodeReviewTriggerKind;
  ref: string;
  commit_sha: string | null;
  checks_json: string;
  status: CodeReviewRunStatus;
  progress_text: string | null;
  overall_score: number | null;
  summary_json: string | null;
  requested_by_did: string | null;
  created_at: string;
  updated_at: string;
}

export interface CodeReviewRunEntry {
  id: string;
  resourceId: string;
  triggerKind: CodeReviewTriggerKind;
  ref: string;
  commitSha: string | null;
  checks: string[];
  status: CodeReviewRunStatus;
  progressText: string | null;
  overallScore: number | null;
  summary: unknown;
  requestedByDid: string | null;
  createdAt: string;
  updatedAt: string;
}

interface RawResourceOwnerRow {
  id: string;
  subject_url: string;
  github_owner: string | null;
}

function mapHelpRequest(row: RawHelpRequestRow): HelpRequestEntry {
  return {
    id: row.id,
    resourceId: row.resource_id,
    authorDid: row.author_did,
    message: row.message,
    status: row.status,
    resolution: row.resolution,
    responderDid: row.responder_did,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function safeParseJson<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapCodeReviewRun(row: RawCodeReviewRunRow): CodeReviewRunEntry {
  const checks = safeParseJson<unknown>(row.checks_json, []);
  return {
    id: row.id,
    resourceId: row.resource_id,
    triggerKind: row.trigger_kind,
    ref: row.ref,
    commitSha: row.commit_sha,
    checks: Array.isArray(checks) ? checks.filter((c): c is string => typeof c === 'string') : [],
    status: row.status,
    progressText: row.progress_text,
    overallScore: row.overall_score,
    summary: safeParseJson<unknown>(row.summary_json, null),
    requestedByDid: row.requested_by_did,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function isStaffSubject(subject: Subject): boolean {
  if (subject.cohorts?.includes('staff')) return true;
  return Boolean(
    subject.roles?.some((r) => r === 'admin' || r === 'owner' || r === 'ops' || r === 'mod'),
  );
}

async function resolveActiveSubject(
  request: Request,
  env: AuthEnv,
): Promise<{ did: string; subject: Subject } | Response> {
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
  return { did: session.did, subject };
}

async function parseJsonObject(request: Request): Promise<Record<string, unknown> | Response> {
  const rawBody = await readBody(request, MAX_BODY_BYTES);
  if (rawBody === null) {
    return apiError(413, 'too_large', { message: 'Request payload exceeds 16 KB limit' });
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
  return parsed as Record<string, unknown>;
}

async function canMaintainResource(
  env: AuthEnv,
  subject: Subject,
  did: string,
  resource: RawResourceOwnerRow,
): Promise<boolean> {
  if (isStaffSubject(subject)) return true;
  const maintainers = await loadItemMaintainers(env.DB, resource.id);
  const hasExplicit = maintainers.some((entry) => entry.did === did && entry.acceptedAt !== null);
  const githubLogin = subject.githubLink?.githubLogin?.trim().toLowerCase() ?? '';
  const githubOwner = resource.github_owner?.trim().toLowerCase() ?? '';
  if (!hasExplicit && githubLogin && githubOwner && githubLogin === githubOwner) {
    maintainers.push({
      did,
      role: 'owner',
      acceptedAt: new Date().toISOString(),
    });
  }
  return evaluatePermission(subject, 'maintainer:edit_item', {
    itemId: resource.id,
    maintainers,
  }).allowed;
}

/**
 * Handles `GET`, `POST`, and `PATCH` on `/api/help-requests`.
 */
export async function handleHelpRequestsRoute(request: Request, env: AuthEnv): Promise<Response> {
  const auth = await resolveActiveSubject(request, env);
  if (auth instanceof Response) return auth;
  const { did, subject } = auth;
  const staff = isStaffSubject(subject);

  if (request.method === 'GET' || request.method === 'HEAD') {
    const url = new URL(request.url);
    const resourceId = url.searchParams.get('resourceId')?.trim() ?? '';

    if (staff && !resourceId) {
      const { results } = await env.DB.prepare(
        `SELECT id, resource_id, author_did, message, status, resolution, responder_did, created_at, updated_at
         FROM plugin_help_requests
         WHERE status = 'open'
         ORDER BY created_at DESC, rowid DESC`,
      ).all<RawHelpRequestRow>();
      return json({ ok: true, helpRequests: (results ?? []).map(mapHelpRequest) }, { headers: NO_STORE });
    }

    if (!resourceId) {
      return apiError(400, 'invalid_parameter', {
        parameter: 'resourceId',
        message: 'resourceId query parameter is required',
      });
    }

    const query = staff
      ? env.DB.prepare(
          `SELECT id, resource_id, author_did, message, status, resolution, responder_did, created_at, updated_at
           FROM plugin_help_requests
           WHERE resource_id = ?
           ORDER BY created_at DESC, rowid DESC`,
        ).bind(resourceId)
      : env.DB.prepare(
          `SELECT id, resource_id, author_did, message, status, resolution, responder_did, created_at, updated_at
           FROM plugin_help_requests
           WHERE resource_id = ? AND author_did = ?
           ORDER BY created_at DESC, rowid DESC`,
        ).bind(resourceId, did);

    const { results } = await query.all<RawHelpRequestRow>();
    return json({ ok: true, helpRequests: (results ?? []).map(mapHelpRequest) }, { headers: NO_STORE });
  }

  if (request.method === 'POST') {
    const body = await parseJsonObject(request);
    if (body instanceof Response) return body;

    const resourceId = typeof body.resourceId === 'string' ? body.resourceId.trim() : '';
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    if (!resourceId) {
      return apiError(400, 'invalid_parameter', {
        parameter: 'resourceId',
        message: 'resourceId is required',
      });
    }
    if (!message || message.length > MAX_HELP_MESSAGE_LENGTH) {
      return apiError(400, 'invalid_parameter', {
        parameter: 'message',
        message: `message must be 1 to ${MAX_HELP_MESSAGE_LENGTH} characters`,
      });
    }

    const resource = await env.DB.prepare('SELECT id FROM resources WHERE id = ?')
      .bind(resourceId)
      .first<{ id: string }>();
    if (!resource) {
      return apiError(404, 'not_found', { message: 'Listing not found' });
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    await env.DB.prepare(
      `INSERT INTO plugin_help_requests (id, resource_id, author_did, message, status, resolution, responder_did, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'open', NULL, NULL, ?, ?)`,
    )
      .bind(id, resourceId, did, message, now, now)
      .run();

    const helpRequest: HelpRequestEntry = {
      id,
      resourceId,
      authorDid: did,
      message,
      status: 'open',
      resolution: null,
      responderDid: null,
      createdAt: now,
      updatedAt: now,
    };
    return json({ ok: true, helpRequest }, { status: 201, headers: NO_STORE });
  }

  if (request.method === 'PATCH') {
    if (!staff) {
      return apiError(403, 'forbidden', { message: 'Staff permissions required to update help requests' });
    }
    const body = await parseJsonObject(request);
    if (body instanceof Response) return body;

    const id = typeof body.id === 'string' ? body.id.trim() : '';
    const status = typeof body.status === 'string' ? body.status.trim() : '';
    const resolutionRaw = typeof body.resolution === 'string' ? body.resolution.trim() : '';
    const resolution = resolutionRaw ? resolutionRaw.slice(0, MAX_RESOLUTION_LENGTH) : null;

    if (!id) {
      return apiError(400, 'invalid_parameter', { parameter: 'id', message: 'id is required' });
    }
    if (!VALID_HELP_STATUSES.includes(status as HelpRequestStatus)) {
      return apiError(400, 'invalid_parameter', {
        parameter: 'status',
        message: `status must be one of: ${VALID_HELP_STATUSES.join(', ')}`,
      });
    }

    const now = new Date().toISOString();
    const updated = await env.DB.prepare(
      `UPDATE plugin_help_requests
       SET status = ?, resolution = ?, responder_did = ?, updated_at = ?
       WHERE id = ?`,
    )
      .bind(status, resolution, did, now, id)
      .run();

    if ((updated.meta?.changes ?? 0) === 0) {
      return apiError(404, 'not_found', { message: 'Help request not found' });
    }

    const row = await env.DB.prepare(
      `SELECT id, resource_id, author_did, message, status, resolution, responder_did, created_at, updated_at
       FROM plugin_help_requests
       WHERE id = ?`,
    )
      .bind(id)
      .first<RawHelpRequestRow>();

    return json(
      { ok: true, helpRequest: row ? mapHelpRequest(row) : null },
      { headers: NO_STORE },
    );
  }

  return methodNotAllowed();
}

/**
 * Handles `GET`, `POST`, and `PATCH` on `/api/code-review/runs`.
 */
export async function handleCodeReviewRunsRoute(
  request: Request,
  env: AuthEnv & Partial<WorkflowEnv>,
  outbound?: Outbound,
): Promise<Response> {
  const auth = await resolveActiveSubject(request, env);
  if (auth instanceof Response) return auth;
  const { did, subject } = auth;

  if (request.method === 'GET' || request.method === 'HEAD') {
    const url = new URL(request.url);
    const resourceId = url.searchParams.get('resourceId')?.trim() ?? '';
    if (!resourceId) {
      return apiError(400, 'invalid_parameter', {
        parameter: 'resourceId',
        message: 'resourceId query parameter is required',
      });
    }

    const { results } = await env.DB.prepare(
      `SELECT id, resource_id, trigger_kind, ref, commit_sha, checks_json, status, progress_text,
              overall_score, summary_json, requested_by_did, created_at, updated_at
       FROM code_review_runs
       WHERE resource_id = ?
       ORDER BY created_at DESC, rowid DESC`,
    )
      .bind(resourceId)
      .all<RawCodeReviewRunRow>();

    return json({ ok: true, runs: (results ?? []).map(mapCodeReviewRun) }, { headers: NO_STORE });
  }

  if (request.method === 'POST') {
    const body = await parseJsonObject(request);
    if (body instanceof Response) return body;

    const resourceId = typeof body.resourceId === 'string' ? body.resourceId.trim() : '';
    const triggerKind = typeof body.triggerKind === 'string' ? body.triggerKind.trim() : 'manual';
    const rawRef = typeof body.ref === 'string' ? body.ref.trim() : '';

    if (!resourceId) {
      return apiError(400, 'invalid_parameter', {
        parameter: 'resourceId',
        message: 'resourceId is required',
      });
    }
    if (!VALID_TRIGGER_KINDS.includes(triggerKind as CodeReviewTriggerKind)) {
      return apiError(400, 'invalid_parameter', {
        parameter: 'triggerKind',
        message: `triggerKind must be one of: ${VALID_TRIGGER_KINDS.join(', ')}`,
      });
    }

    let checks: CodeReviewCheckType[] = [...VALID_REVIEW_CHECKS];
    if (body.checks !== undefined) {
      if (!Array.isArray(body.checks) || body.checks.length === 0) {
        return apiError(400, 'invalid_parameter', {
          parameter: 'checks',
          message: 'checks must be a non-empty array of check names',
        });
      }
      const normalized: CodeReviewCheckType[] = [];
      for (const item of body.checks) {
        if (typeof item !== 'string' || !VALID_REVIEW_CHECKS.includes(item as CodeReviewCheckType)) {
          return apiError(400, 'invalid_parameter', {
            parameter: 'checks',
            message: `Each check must be one of: ${VALID_REVIEW_CHECKS.join(', ')}`,
          });
        }
        if (!normalized.includes(item as CodeReviewCheckType)) {
          normalized.push(item as CodeReviewCheckType);
        }
      }
      checks = normalized;
    }

    const resource = await env.DB.prepare(
      `SELECT id, subject_url, record_json ->> '$.githubOwner' AS github_owner
       FROM resources
       WHERE id = ?`,
    )
      .bind(resourceId)
      .first<RawResourceOwnerRow>();

    if (!resource) {
      return apiError(404, 'not_found', { message: 'Listing not found' });
    }

    if (!(await canMaintainResource(env, subject, did, resource))) {
      return apiError(403, 'forbidden', {
        message: 'Maintainer or staff permissions required to queue code review runs',
      });
    }

    const ref = rawRef || (triggerKind === 'release' ? 'latest-release' : 'main');
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const progressText =
      triggerKind === 'release'
        ? 'Checking for new releases and queuing scan'
        : `Queued ${checks.join(', ')} checks for ${ref}`;

    await env.DB.prepare(
      `INSERT INTO code_review_runs (
         id, resource_id, trigger_kind, ref, commit_sha, checks_json, status, progress_text,
         overall_score, summary_json, requested_by_did, created_at, updated_at
       )
       VALUES (?, ?, ?, ?, NULL, ?, 'queued', ?, NULL, NULL, ?, ?, ?)`,
    )
      .bind(id, resourceId, triggerKind, ref, JSON.stringify(checks), progressText, did, now, now)
      .run();

    const workflow = outbound
      ? await startWorkflow(
          {
            SITE_ENV: env.SITE_ENV ?? 'staging',
            GITHUB_REFRESH_APP_CLIENT_ID: env.GITHUB_REFRESH_APP_CLIENT_ID,
            GITHUB_REFRESH_APP_PRIVATE_KEY: env.GITHUB_REFRESH_APP_PRIVATE_KEY,
            DEPLOY_REF: env.DEPLOY_REF,
          },
          outbound,
          CODE_REVIEW_WORKFLOW,
          {
            target: resourceId,
            ref: triggerKind === 'release' && !rawRef ? '' : ref,
            checks: checks.join(','),
            deploy_target: env.SITE_ENV ?? 'staging',
          },
        )
      : { status: 'not_configured' as const };

    const run: CodeReviewRunEntry = {
      id,
      resourceId,
      triggerKind: triggerKind as CodeReviewTriggerKind,
      ref,
      commitSha: null,
      checks,
      status: 'queued',
      progressText,
      overallScore: null,
      summary: null,
      requestedByDid: did,
      createdAt: now,
      updatedAt: now,
    };

    return json({ ok: true, run, workflow }, { status: 201, headers: NO_STORE });
  }

  if (request.method === 'PATCH') {
    const body = await parseJsonObject(request);
    if (body instanceof Response) return body;

    const id = typeof body.id === 'string' ? body.id.trim() : '';
    if (!id) {
      return apiError(400, 'invalid_parameter', { parameter: 'id', message: 'id is required' });
    }

    const existing = await env.DB.prepare(
      `SELECT id, resource_id, trigger_kind, ref, commit_sha, checks_json, status, progress_text,
              overall_score, summary_json, requested_by_did, created_at, updated_at
       FROM code_review_runs
       WHERE id = ?`,
    )
      .bind(id)
      .first<RawCodeReviewRunRow>();

    if (!existing) {
      return apiError(404, 'not_found', { message: 'Code review run not found' });
    }

    const resource = await env.DB.prepare(
      `SELECT id, subject_url, record_json ->> '$.githubOwner' AS github_owner
       FROM resources
       WHERE id = ?`,
    )
      .bind(existing.resource_id)
      .first<RawResourceOwnerRow>();

    const allowed =
      isStaffSubject(subject) ||
      (resource ? await canMaintainResource(env, subject, did, resource) : false);
    if (!allowed) {
      return apiError(403, 'forbidden', {
        message: 'Staff or maintainer permissions required to update code review runs',
      });
    }

    let nextStatus = existing.status;
    if (body.status !== undefined) {
      const s = typeof body.status === 'string' ? body.status.trim() : '';
      if (!VALID_RUN_STATUSES.includes(s as CodeReviewRunStatus)) {
        return apiError(400, 'invalid_parameter', {
          parameter: 'status',
          message: `status must be one of: ${VALID_RUN_STATUSES.join(', ')}`,
        });
      }
      nextStatus = s as CodeReviewRunStatus;
    }

    const nextProgressText =
      body.progressText !== undefined
        ? typeof body.progressText === 'string'
          ? body.progressText.trim() || null
          : null
        : existing.progress_text;
    const nextCommitSha =
      body.commitSha !== undefined
        ? typeof body.commitSha === 'string'
          ? body.commitSha.trim() || null
          : null
        : existing.commit_sha;
    const nextOverallScore =
      body.overallScore !== undefined
        ? typeof body.overallScore === 'number' && Number.isFinite(body.overallScore)
          ? Math.round(body.overallScore)
          : null
        : existing.overall_score;
    const nextSummaryJson =
      body.summary !== undefined
        ? body.summary === null
          ? null
          : JSON.stringify(body.summary)
        : existing.summary_json;

    const now = new Date().toISOString();
    await env.DB.prepare(
      `UPDATE code_review_runs
       SET status = ?, progress_text = ?, commit_sha = ?, overall_score = ?, summary_json = ?, updated_at = ?
       WHERE id = ?`,
    )
      .bind(
        nextStatus,
        nextProgressText,
        nextCommitSha,
        nextOverallScore,
        nextSummaryJson,
        now,
        id,
      )
      .run();

    const updated = await env.DB.prepare(
      `SELECT id, resource_id, trigger_kind, ref, commit_sha, checks_json, status, progress_text,
              overall_score, summary_json, requested_by_did, created_at, updated_at
       FROM code_review_runs
       WHERE id = ?`,
    )
      .bind(id)
      .first<RawCodeReviewRunRow>();

    return json(
      { ok: true, run: updated ? mapCodeReviewRun(updated) : null },
      { headers: NO_STORE },
    );
  }

  return methodNotAllowed();
}
