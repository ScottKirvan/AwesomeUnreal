// The editor queue's contract (cloudflare.md §3, "Admin Endpoints"): the dashboard at
// /admin/ and the Worker (worker/src/admin/) both use this module. `[Proposed — unconfirmed]`
import { characterCount, joinLines, type NameSource, SUBMISSION_LIMITS } from './submissionForm.js';
import { LISTED_STATUSES } from './submittedListings.js';
import type { AutoqaOutcome } from './types.js';

export const ADMIN_QUEUE_ENDPOINT = '/api/admin/queue';
export const ADMIN_SUBMISSIONS_ENDPOINT = '/api/admin/submissions/';
export const QUEUE_LIMITS = { defaultPage: 50, maxPage: 100 } as const;
export const REJECT_REASON_LIMIT = 500;

export type SubmissionAction = 'accept' | 'reject' | 'undo-reject';

export function adminSubmissionUrl(id: string, action?: SubmissionAction): string {
  return `${ADMIN_SUBMISSIONS_ENDPOINT}${encodeURIComponent(id)}${action ? `/${action}` : ''}`;
}

// The default view holds what needs an editor; the rejected one holds the blacklist, so a
// rejection can be undone. `[Proposed — unconfirmed]`
export const QUEUE_VIEWS = ['needs_action', 'rejected'] as const;
export type QueueView = (typeof QUEUE_VIEWS)[number];

export function isQueueView(value: string): value is QueueView {
  return (QUEUE_VIEWS as readonly string[]).includes(value);
}

// Why a submission is listed: held or failed by autoQA, published but not yet in the
// README, named by its submitter rather than by GitHub, or rejected by an editor.
export type QueueReason = 'held' | 'autoqa_failed' | 'pending' | 'typed_name' | 'rejected';

export const QUEUE_REASON_LABELS: Record<QueueReason, string> = {
  held: 'Held by autoQA',
  autoqa_failed: 'autoQA could not finish',
  pending: 'Published, not yet in the README',
  typed_name: 'Name typed by the submitter',
  rejected: 'Rejected by an editor',
};

export type AdminAction = 'submission_accept' | 'submission_reject' | 'submission_undo_reject' | 'submission_edit';

export interface AdminActionEntry {
  action: AdminAction;
  actorDid: string;
  actorHandle: string | null;
  createdAt: string;
  detail: unknown;
}

export interface BucketScore {
  id: string;
  label: string;
  score: number;
}

export interface QueueSubmission {
  id: string;
  name: string;
  nameSource: NameSource;
  url: string;
  subjectUrl: string;
  category: string;
  description: string;
  status: string;
  statusDetail: string | null;
  resourceId: string | null;
  inReadme: boolean;
  reasons: QueueReason[];
  autoqa: AutoqaOutcome | null;
  scores: BucketScore[];
  createdAt: string;
  updatedAt: string;
  history: AdminActionEntry[];
}

export interface QueuePage {
  editor: { did: string; handle: string | null };
  view: QueueView;
  total: number;
  offset: number;
  limit: number;
  submissions: QueueSubmission[];
  categories: string[];
  // Whether this Worker can start a deploy itself (the refresh GitHub App is configured).
  deploys: boolean;
}

export type DeployOutcome =
  | { status: 'started' }
  | { status: 'not_needed' }
  | { status: 'not_configured' }
  | { status: 'failed'; message: string };

export interface ActionResult {
  submission: QueueSubmission;
  inQueue: boolean;
  deploy: DeployOutcome;
}

export function canAccept(status: string): boolean {
  return status === 'held' || status === 'autoqa_failed' || isListed(status);
}

export function canReject(status: string): boolean {
  return status !== 'unpublished';
}

export function canUndoReject(status: string): boolean {
  return status === 'unpublished';
}

// The status a rejection's audit record says the submission had before it, if it names one.
// The status undoing a rejection restores: the one its audit record says the submission had,
// except that one rejected while autoQA was vetting it goes back to received, because that
// autoQA run has ended and a restored claim would wait for the stale-claim sweep.
export function undoTarget(detail: unknown): string | null {
  const from = (detail as { from?: { status?: unknown } } | null)?.from?.status;
  if (typeof from !== 'string' || from === 'unpublished') return null;
  return from === 'autoqa' ? 'received' : from;
}

export function isListed(status: string): boolean {
  return (LISTED_STATUSES as readonly string[]).includes(status);
}

export interface SubmissionEdit {
  name?: string;
  description?: string;
  category?: string;
}

export type EditParse = { ok: true; edit: SubmissionEdit } | { ok: false; field?: string; message: string };

const EDITABLE = ['name', 'description', 'category'] as const;

// The intake's rules (worker/src/submissions.ts, singleLine): trimmed, single-line text
// within the shared limit, counted in code points.
function singleLine(value: unknown, field: string, max: number): string | { field: string; message: string } {
  if (typeof value !== 'string') return { field, message: `${field} must be text` };
  const text = value.trim();
  if (text.length === 0) return { field, message: `${field} is required` };
  if (characterCount(text) > max) return { field, message: `${field} must be at most ${max} characters` };
  if (/\p{Cc}/u.test(text)) return { field, message: `${field} must be a single line of text` };
  return text;
}

export function parseSubmissionEdit(body: unknown): EditParse {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { ok: false, message: 'The edit must be a JSON object.' };
  const record = body as Record<string, unknown>;
  const unknown = Object.keys(record).find((key) => !(EDITABLE as readonly string[]).includes(key));
  if (unknown !== undefined) return { ok: false, field: unknown, message: `${unknown} can't be edited here` };
  const edit: SubmissionEdit = {};
  const limits = { name: SUBMISSION_LIMITS.name, description: SUBMISSION_LIMITS.description, category: SUBMISSION_LIMITS.name };
  for (const field of EDITABLE) {
    if (!(field in record)) continue;
    const raw = field === 'description' && typeof record[field] === 'string' ? joinLines(record[field] as string) : record[field];
    const parsed = singleLine(raw, field, limits[field]);
    if (typeof parsed !== 'string') return { ok: false, ...parsed };
    edit[field] = parsed;
  }
  if (Object.keys(edit).length === 0) return { ok: false, message: 'Name at least one of name, description and category.' };
  return { ok: true, edit };
}

export function parseRejectReason(value: unknown): { ok: true; reason: string } | { ok: false; message: string } {
  if (typeof value !== 'string') return { ok: false, message: 'reason is required' };
  const parsed = singleLine(joinLines(value), 'reason', REJECT_REASON_LIMIT);
  return typeof parsed === 'string' ? { ok: true, reason: parsed } : { ok: false, message: parsed.message };
}

export function deployMessage(outcome: DeployOutcome): string {
  switch (outcome.status) {
    case 'started':
      return 'Saved. A deploy has started; the change shows on the site when it finishes.';
    case 'not_needed':
      return 'Saved.';
    case 'not_configured':
      return 'Saved. It shows on the site at the next deploy.';
    case 'failed':
      return `Saved. It shows on the site at the next deploy (starting one failed: ${outcome.message}).`;
  }
}
