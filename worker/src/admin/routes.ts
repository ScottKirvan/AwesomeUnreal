import {
  type ActionResult,
  type AdminAction,
  type AdminActionEntry,
  canAccept,
  canReject,
  canUndoReject,
  type DeployOutcome,
  isListed,
  isQueueView,
  parseRejectReason,
  parseSubmissionEdit,
  QUEUE_LIMITS,
  type QueuePage,
  type QueueReason,
  type QueueSubmission,
  type QueueView,
  undoTarget,
  type SubmissionAction,
} from '../../../app/src/lib/adminQueue.js';
import { resourceIdFor } from '../../../app/src/lib/resourceId.js';
import type { NameSource } from '../../../app/src/lib/submissionForm.js';
import { LISTED_STATUSES } from '../../../app/src/lib/submittedListings.js';
import type { AuthEnv } from '../auth/routes.js';
import { resolveSessionFromRequest } from '../auth/session.js';
import { loadSubject } from '../auth/subject.js';
import type { Outbound } from '../github.js';
import { apiError, json, readBody } from '../http.js';
import { can } from '../permissions.js';
import { ADMIN_PETITIONS_PREFIX, handleAdminPetitionsRoute } from '../petitions/routes.js';
import { subjectKey } from '../submissions.js';
import { canStartDeploy, type DeployEnv, startDeploy } from './deploy.js';
import { handleAdminPermissionsRoute, isAdminPermissionsRoute } from './permissionsRoutes.js';

// The editor queue (cloudflare.md §3, "Admin Endpoints"; au_vetting.md step 6). Every admin
// request is made by a signed-in account whose permissions allow editor:curate
// (worker/src/permissions.ts). `[Proposed — unconfirmed]`

export const ADMIN_API_PREFIX = '/api/admin/';
export const ADMIN_BODY_BYTES = 8 * 1024;
const MAX_SUBMISSION_ID_LENGTH = 200;

export type AdminEnv = AuthEnv & DeployEnv;

interface Editor {
  did: string;
  handle: string | null;
}

const noStore = { 'cache-control': 'no-store' };

// The signed-in editor, or the refusal. A suspended account's session is read too, so it
// is told it is suspended rather than that it is signed out.
async function editorOf(request: Request, env: AdminEnv): Promise<Editor | Response> {
  const session = await resolveSessionFromRequest(request, env.DB, env.SESSION_SECRET, { allowSuspended: true });
  if (!session) return apiError(401, 'unauthenticated', { message: 'Sign in to use the editor queue.' });
  const subject = await loadSubject(env.DB, session.did);
  if (can(subject, 'editor:curate')) return { did: session.did, handle: session.handle };
  if (subject?.status === 'suspended') return apiError(403, 'account_suspended', { message: 'This account is suspended.' });
  return apiError(403, 'forbidden', { message: "This account isn't allowed to use the editor queue." });
}

const LISTED_SQL = LISTED_STATUSES.map((status) => `'${status}'`).join(', ');

// The README lists it: its listing's row exists without the submission's marks
// (applySubmittedListings takes them off once the README has the entry).
const IN_README = "EXISTS (SELECT 1 FROM resources r WHERE r.id = s.resource_id AND r.record_json -> '$.submission' IS NULL)";

// Every submission that needs a human. `[Proposed — unconfirmed]`
const needsEditor = (inReadme: string) =>
  `(s.status IN ('held', 'autoqa_failed') ` +
  `OR (s.status IN (${LISTED_SQL}) AND s.resource_id IS NOT NULL AND NOT ${inReadme}) ` +
  `OR (s.name_source = 'submitter' AND s.status <> 'unpublished' AND NOT ${inReadme}))`;

// autoQA's outcome and the code review's bucket scores, without the findings, so the
// Worker never parses a whole review.
const COLUMNS =
  's.id, s.name, s.name_source, s.submitted_url, s.subject_url, s.category, s.description, s.status, s.status_detail, ' +
  `s.resource_id, s.created_at, s.updated_at, ${IN_README} AS in_readme, s.autoqa_json -> '$.outcome' AS outcome, ` +
  "(SELECT json_group_array(json_object('id', b.value ->> '$.id', 'label', b.value ->> '$.label', 'score', b.value -> '$.score')) " +
  "FROM json_each(s.autoqa_json, '$.codeReview.buckets') b WHERE json_type(s.autoqa_json, '$.codeReview.buckets') = 'array') AS scores";

// What each view lists: the default one what needs an editor, the other the editors'
// rejections, so one can be undone. `[Proposed — unconfirmed]`
function viewSql(where: string) {
  const order = 'ORDER BY s.created_at DESC, s.id DESC LIMIT ?1 OFFSET ?2';
  return {
    page: `SELECT ${COLUMNS} FROM submissions s WHERE ${where} ${order}`,
    count: `SELECT count(*) AS total FROM submissions s WHERE ${where}`,
    history:
      'SELECT target_id, actor_did, actor_handle, action, detail_json, created_at FROM admin_actions ' +
      `WHERE target_id IN (SELECT s.id FROM submissions s WHERE ${where} ${order}) ORDER BY created_at, id`,
  };
}
const VIEW_SQL: Record<QueueView, ReturnType<typeof viewSql>> = {
  needs_action: viewSql(needsEditor(IN_README)),
  rejected: viewSql("s.status = 'unpublished'"),
};
const CATEGORIES_SQL = 'SELECT DISTINCT category FROM resources ORDER BY category';
const ONE_SQL = `SELECT ${COLUMNS}, ${needsEditor(IN_README)} AS in_queue FROM submissions s WHERE s.id = ?1`;
const ONE_HISTORY_SQL = 'SELECT target_id, actor_did, actor_handle, action, detail_json, created_at FROM admin_actions WHERE target_id = ?1 ORDER BY created_at, id';

type Row = Record<string, unknown>;

const parseJson = (value: unknown): unknown => (typeof value === 'string' ? JSON.parse(value) : null);

function historyEntry(row: Row): AdminActionEntry {
  return {
    action: String(row.action) as AdminAction,
    actorDid: String(row.actor_did),
    actorHandle: row.actor_handle === null ? null : String(row.actor_handle),
    createdAt: String(row.created_at),
    detail: parseJson(row.detail_json),
  };
}

function queueSubmission(row: Row, history: AdminActionEntry[]): QueueSubmission {
  const status = String(row.status);
  const inReadme = Boolean(row.in_readme);
  const nameSource = String(row.name_source) as NameSource;
  const reasons: QueueReason[] = [];
  if (status === 'held') reasons.push('held');
  if (status === 'autoqa_failed') reasons.push('autoqa_failed');
  if (isListed(status) && row.resource_id !== null && !inReadme) reasons.push('pending');
  if (nameSource === 'submitter' && status !== 'unpublished' && !inReadme) reasons.push('typed_name');
  if (status === 'unpublished') reasons.push('rejected');
  return {
    id: String(row.id),
    name: String(row.name),
    nameSource,
    url: String(row.submitted_url),
    subjectUrl: String(row.subject_url),
    category: String(row.category),
    description: String(row.description),
    status,
    statusDetail: row.status_detail === null ? null : String(row.status_detail),
    resourceId: row.resource_id === null ? null : String(row.resource_id),
    inReadme,
    reasons,
    autoqa: parseJson(row.outcome) as QueueSubmission['autoqa'],
    scores: (parseJson(row.scores) as QueueSubmission['scores'] | null) ?? [],
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    history,
  };
}

function historyByTarget(rows: Row[]): Map<string, AdminActionEntry[]> {
  const byTarget = new Map<string, AdminActionEntry[]>();
  for (const row of rows) {
    const target = String(row.target_id);
    byTarget.set(target, [...(byTarget.get(target) ?? []), historyEntry(row)]);
  }
  return byTarget;
}

function pageParameter(params: URLSearchParams, name: string, fallback: number, min: number, max: number): number | Response {
  const values = params.getAll(name);
  if (values.length === 0) return fallback;
  const value = Number(values[0]);
  if (values.length > 1 || !/^\d+$/.test(values[0]) || value < min || value > max) {
    return apiError(400, 'invalid_parameter', { parameter: name, message: `${name} must be a whole number from ${min} to ${max}` });
  }
  return value;
}

async function queue(request: Request, env: AdminEnv, editor: Editor): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const limit = pageParameter(params, 'limit', QUEUE_LIMITS.defaultPage, 1, QUEUE_LIMITS.maxPage);
  if (limit instanceof Response) return limit;
  const offset = pageParameter(params, 'offset', 0, 0, Number.MAX_SAFE_INTEGER);
  if (offset instanceof Response) return offset;
  const views = params.getAll('view');
  const view = views[0] ?? 'needs_action';
  if (views.length > 1 || !isQueueView(view)) {
    return apiError(400, 'invalid_parameter', { parameter: 'view', message: 'view must be needs_action or rejected' });
  }
  const sql = VIEW_SQL[view];
  const [page, count, history, categories] = await env.DB.batch<Row>([
    env.DB.prepare(sql.page).bind(limit, offset),
    env.DB.prepare(sql.count),
    env.DB.prepare(sql.history).bind(limit, offset),
    env.DB.prepare(CATEGORIES_SQL),
  ]);
  const histories = historyByTarget(history.results);
  const body: QueuePage = {
    editor,
    view,
    total: Number(count.results[0]?.total ?? 0),
    offset,
    limit,
    submissions: page.results.map((row) => queueSubmission(row, histories.get(String(row.id)) ?? [])),
    categories: categories.results.map((row) => String(row.category)),
    deploys: canStartDeploy(env),
  };
  return json(body, { headers: noStore });
}

async function current(env: AdminEnv, id: string): Promise<{ submission: QueueSubmission; inQueue: boolean } | null> {
  const [one, history] = await env.DB.batch<Row>([env.DB.prepare(ONE_SQL).bind(id), env.DB.prepare(ONE_HISTORY_SQL).bind(id)]);
  const row = one.results[0];
  return row ? { submission: queueSubmission(row, history.results.map(historyEntry)), inQueue: Boolean(row.in_queue) } : null;
}

async function result(env: AdminEnv, id: string, deploy: DeployOutcome): Promise<Response> {
  const now = await current(env, id);
  if (!now) return notFound();
  const body: ActionResult = { ...now, deploy };
  return json(body, { headers: noStore });
}

const notFound = () => apiError(404, 'not_found', { message: 'There is no such submission.' });
const conflict = () =>
  apiError(409, 'conflict', { message: 'The submission changed since it was loaded. Reload the queue and try again.' });
const UNIQUE_PENDING = /UNIQUE constraint failed: submissions\.subject_key/;

// The audit row is written in the same batch (one transaction) as the change, and only if
// the change landed: its guard is the row's new state, including the updated_at just set.
function audit(env: AdminEnv, editor: Editor, action: AdminAction, id: string, detail: unknown, now: string, guard: string, binds: unknown[]) {
  return env.DB.prepare(
    'INSERT INTO admin_actions (id, actor_did, actor_handle, action, target_id, detail_json, created_at) ' +
      `SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7 WHERE EXISTS (SELECT 1 FROM submissions WHERE id = ?5 AND ${guard})`,
  ).bind(crypto.randomUUID(), editor.did, editor.handle, action, id, JSON.stringify(detail), now, ...binds);
}

interface StoredSubmission {
  id: string;
  name: string;
  description: string;
  category: string;
  subject_url: string;
  status: string;
  status_detail: string | null;
  resource_id: string | null;
  updated_at: string;
}

const stored = (env: AdminEnv, id: string) =>
  env.DB.prepare('SELECT id, name, description, category, subject_url, status, status_detail, resource_id, updated_at FROM submissions WHERE id = ?1')
    .bind(id)
    .first<StoredSubmission>();

// Accept: a held or failed submission is published under the id autoQA would give it (the
// catalog's listing of the same subject, else makeResourceId's rule), so the next deploy
// lists it and a README entry takes it over, as for one autoQA published. A listed one
// stays as it is; accepting it records that an editor confirmed it. `[Proposed — unconfirmed]`
async function accept(env: AdminEnv, editor: Editor, id: string, now: string, outbound: Outbound): Promise<Response> {
  const row = await stored(env, id);
  if (!row) return notFound();
  if (!canAccept(row.status)) {
    return apiError(409, 'invalid_status', { message: `A submission that is ${row.status} can't be accepted.` });
  }
  if (isListed(row.status)) {
    const confirmed = await audit(env, editor, 'submission_accept', id, { confirmed: row.status }, now, 'status = ?8', [row.status]).run();
    if (confirmed.meta.changes === 0) return conflict();
    return result(env, id, { status: 'not_needed' });
  }
  const listing = await env.DB.prepare(
    `SELECT id FROM resources WHERE curation_status IS NOT 'rejected' AND ${subjectKey('subject_url')} = ${subjectKey('?1')} ORDER BY catalog_order LIMIT 1`,
  )
    .bind(row.subject_url)
    .first<{ id: string }>();
  const resourceId = listing?.id ?? (await resourceIdFor(row.subject_url, row.name));
  const detail = { from: { status: row.status, statusDetail: row.status_detail }, to: { status: 'published', resourceId } };
  let changed: D1Result[];
  try {
    changed = await env.DB.batch([
      env.DB.prepare(
        "UPDATE submissions SET status = 'published', status_detail = NULL, resource_id = ?1, updated_at = ?2 WHERE id = ?3 AND status = ?4",
      ).bind(resourceId, now, id, row.status),
      audit(env, editor, 'submission_accept', id, detail, now, "status = 'published' AND updated_at = ?8 AND resource_id = ?9", [now, resourceId]),
    ]);
  } catch (error) {
    if (error instanceof Error && UNIQUE_PENDING.test(error.message)) {
      return apiError(409, 'duplicate', { message: 'Another submission for this resource is already pending.' });
    }
    throw error;
  }
  if (changed[0].meta.changes === 0) return conflict();
  return result(env, id, await startDeploy(env, outbound));
}

// Reject: the blacklist is the submissions table itself (the author's decision): status
// 'unpublished' with the editor's reason in status_detail, which autoQA's pass 2 checks.
async function reject(request: Request, env: AdminEnv, editor: Editor, id: string, now: string, outbound: Outbound): Promise<Response> {
  const body = await jsonBody(request);
  if (body instanceof Response) return body;
  const reason = parseRejectReason((body as Record<string, unknown>).reason);
  if (!reason.ok) return apiError(400, 'invalid_field', { field: 'reason', message: reason.message });
  const row = await stored(env, id);
  if (!row) return notFound();
  if (!canReject(row.status)) return apiError(409, 'invalid_status', { message: 'The submission is already rejected.' });
  const detail = {
    from: { status: row.status, statusDetail: row.status_detail, resourceId: row.resource_id },
    to: { status: 'unpublished' },
    reason: reason.reason,
  };
  const [changed] = await env.DB.batch([
    env.DB.prepare("UPDATE submissions SET status = 'unpublished', status_detail = ?1, updated_at = ?2 WHERE id = ?3 AND status = ?4").bind(
      reason.reason,
      now,
      id,
      row.status,
    ),
    audit(env, editor, 'submission_reject', id, detail, now, "status = 'unpublished' AND updated_at = ?8", [now]),
  ]);
  if (changed.meta.changes === 0) return conflict();
  return result(env, id, isListed(row.status) ? await startDeploy(env, outbound) : { status: 'not_needed' });
}

interface PriorState {
  status: string;
  statusDetail: string | null;
  resourceId: string | null;
  rejection: { createdAt: string; actorDid: string };
}

// The state a rejection's audit record says the submission had before it, or null when the
// record doesn't say. A record from before reject kept resourceId means the reject left
// resource_id in place (reject never writes it), so the row's own is the prior one.
function priorState(record: Row, row: StoredSubmission): PriorState | null {
  const detail = parseJson(record.detail_json) as { from?: Record<string, unknown> } | null;
  const status = undoTarget(detail);
  const from = detail?.from;
  if (status === null || !from) return null;
  const statusDetail = status === 'received' ? null : from.statusDetail;
  if (statusDetail !== null && typeof statusDetail !== 'string') return null;
  const resourceId = 'resourceId' in from ? from.resourceId : row.resource_id;
  if (resourceId !== null && typeof resourceId !== 'string') return null;
  return { status, statusDetail, resourceId, rejection: { createdAt: String(record.created_at), actorDid: String(record.actor_did) } };
}

// rowid breaks a tie between two records written in the same millisecond: it grows with
// each insert, since nothing deletes from admin_actions.
const LATEST_REJECTION_SQL =
  "SELECT actor_did, detail_json, created_at FROM admin_actions WHERE target_id = ?1 AND action = 'submission_reject' " +
  'ORDER BY created_at DESC, rowid DESC LIMIT 1';

// Undo a rejection: the submission gets back the status, status_detail and resource_id its
// latest rejection's audit record names, so it leaves the blacklist and is queued or listed
// as it was. Without that record nothing is guessed. `[Proposed — unconfirmed]`
async function undoReject(env: AdminEnv, editor: Editor, id: string, now: string, outbound: Outbound): Promise<Response> {
  const row = await stored(env, id);
  if (!row) return notFound();
  if (!canUndoReject(row.status)) {
    return apiError(409, 'invalid_status', { message: `A submission that is ${row.status} isn't rejected, so there is nothing to undo.` });
  }
  const record = await env.DB.prepare(LATEST_REJECTION_SQL).bind(id).first<Row>();
  const prior = record ? priorState(record, row) : null;
  if (!prior) {
    return apiError(409, 'rejection_not_found', {
      message: "No record of this rejection says what the submission was before it, so it can't be undone.",
    });
  }
  const detail = {
    from: { status: row.status, statusDetail: row.status_detail },
    to: { status: prior.status, statusDetail: prior.statusDetail, resourceId: prior.resourceId },
    rejection: prior.rejection,
  };
  let changed: D1Result[];
  try {
    changed = await env.DB.batch([
      env.DB.prepare(
        "UPDATE submissions SET status = ?1, status_detail = ?2, resource_id = ?3, updated_at = ?4 WHERE id = ?5 AND status = 'unpublished' AND updated_at = ?6",
      ).bind(prior.status, prior.statusDetail, prior.resourceId, now, id, row.updated_at),
      audit(env, editor, 'submission_undo_reject', id, detail, now, 'status = ?8 AND updated_at = ?9 AND resource_id IS ?10', [
        prior.status,
        now,
        prior.resourceId,
      ]),
    ]);
  } catch (error) {
    if (error instanceof Error && UNIQUE_PENDING.test(error.message)) {
      return apiError(409, 'duplicate', { message: 'Another submission for this resource is pending, so this one stays rejected.' });
    }
    throw error;
  }
  if (changed[0].meta.changes === 0) return conflict();
  return result(env, id, isListed(prior.status) ? await startDeploy(env, outbound) : { status: 'not_needed' });
}

async function edit(request: Request, env: AdminEnv, editor: Editor, id: string, now: string, outbound: Outbound): Promise<Response> {
  const body = await jsonBody(request);
  if (body instanceof Response) return body;
  const parsed = parseSubmissionEdit(body);
  if (!parsed.ok) return apiError(400, 'invalid_field', { ...(parsed.field && { field: parsed.field }), message: parsed.message });
  const row = await stored(env, id);
  if (!row) return notFound();
  const changes: Record<string, { from: string; to: string }> = {};
  for (const field of ['name', 'description', 'category'] as const) {
    const value = parsed.edit[field];
    if (value !== undefined && value !== row[field]) changes[field] = { from: row[field], to: value };
  }
  if (Object.keys(changes).length === 0) return result(env, id, { status: 'not_needed' });
  if (changes.category) {
    const known = await env.DB.prepare('SELECT EXISTS (SELECT 1 FROM resources WHERE category = ?1) AS known').bind(changes.category.to).first<{ known: number }>();
    if (!known?.known) return apiError(400, 'invalid_field', { field: 'category', message: 'category must be one of the catalog categories' });
  }
  const next = { name: row.name, description: row.description, category: row.category, ...parsed.edit };
  const [changed] = await env.DB.batch([
    env.DB.prepare('UPDATE submissions SET name = ?1, description = ?2, category = ?3, updated_at = ?4 WHERE id = ?5 AND updated_at = ?6').bind(
      next.name,
      next.description,
      next.category,
      now,
      id,
      row.updated_at,
    ),
    audit(env, editor, 'submission_edit', id, { status: row.status, changes }, now, 'updated_at = ?8', [now]),
  ]);
  if (changed.meta.changes === 0) return conflict();
  return result(env, id, isListed(row.status) ? await startDeploy(env, outbound) : { status: 'not_needed' });
}

async function jsonBody(request: Request): Promise<unknown | Response> {
  const mediaType = (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (mediaType !== 'application/json') return apiError(415, 'unsupported_media_type', { message: 'Send application/json.' });
  const text = await readBody(request, ADMIN_BODY_BYTES);
  if (text === null) return apiError(413, 'too_large', { message: `The body is over ${ADMIN_BODY_BYTES} bytes.` });
  try {
    const body: unknown = JSON.parse(text);
    if (typeof body === 'object' && body !== null && !Array.isArray(body)) return body;
  } catch {
    // Answered below.
  }
  return apiError(400, 'invalid_json', { message: 'The body must be a JSON object.' });
}

function methodNotAllowed(allow: string): Response {
  const response = apiError(405, 'method_not_allowed');
  response.headers.set('allow', allow);
  return response;
}

type AdminRoute = { kind: 'queue' } | { kind: 'submission'; id: string; action: SubmissionAction | null } | { kind: 'badId' };

function matchAdminRoute(pathname: string): AdminRoute | null {
  if (pathname === `${ADMIN_API_PREFIX}queue`) return { kind: 'queue' };
  const match = /^\/api\/admin\/submissions\/([^/]+)(?:\/(accept|reject|undo-reject))?$/.exec(pathname);
  if (!match) return null;
  let id: string;
  try {
    id = decodeURIComponent(match[1]);
  } catch {
    return { kind: 'badId' };
  }
  if (id.length === 0 || id.length > MAX_SUBMISSION_ID_LENGTH) return { kind: 'badId' };
  return { kind: 'submission', id, action: (match[2] as SubmissionAction | undefined) ?? null };
}

// Every /api/admin/* request: the session and its permission, then the route, so nothing
// about the API answers anyone but an editor (or permissions/moderation routes handled by
// handleAdminPermissionsRoute).
export async function handleAdminApi(request: Request, env: AdminEnv, outbound: Outbound = fetch, nowMs: number = Date.now()): Promise<Response> {
  const url = new URL(request.url);
  if (isAdminPermissionsRoute(url.pathname)) {
    return handleAdminPermissionsRoute(request, env, outbound, nowMs);
  }
  if (url.pathname === ADMIN_PETITIONS_PREFIX || url.pathname.startsWith(`${ADMIN_PETITIONS_PREFIX}/`)) {
    return handleAdminPetitionsRoute(request, env, nowMs);
  }
  const editor = await editorOf(request, env);
  if (editor instanceof Response) return editor;
  const route = matchAdminRoute(url.pathname);
  if (!route) return apiError(404, 'not_found');
  if (route.kind === 'badId') return apiError(400, 'invalid_parameter', { parameter: 'id', message: 'The submission id is not valid.' });
  if (route.kind === 'queue') {
    if (request.method !== 'GET' && request.method !== 'HEAD') return methodNotAllowed('GET, HEAD');
    return queue(request, env, editor);
  }
  const allowed = route.action ? 'POST' : 'PATCH';
  if (request.method !== allowed) return methodNotAllowed(allowed);
  // A browser always sends Origin on these methods; one from another site is refused.
  if (request.headers.get('origin') !== url.origin) return apiError(403, 'cross_origin', { message: 'Send changes from the dashboard itself.' });
  const now = new Date(nowMs).toISOString();
  if (route.action === 'accept') return accept(env, editor, route.id, now, outbound);
  if (route.action === 'reject') return reject(request, env, editor, route.id, now, outbound);
  if (route.action === 'undo-reject') return undoReject(env, editor, route.id, now, outbound);
  return edit(request, env, editor, route.id, now, outbound);
}
