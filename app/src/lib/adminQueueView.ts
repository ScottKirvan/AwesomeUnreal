import {
  type ActionResult,
  type AdminActionEntry,
  canUndoReject,
  type QueuePage,
  type QueueReason,
  type QueueSubmission,
  type QueueView,
  undoTarget,
} from './adminQueue.js';
import type { StatusKind } from './adminStatus.js';
import type { AutoqaRuleResult } from './types.js';

const REASON_BADGES: Record<QueueReason, string> = {
  held: 'badge-amber',
  autoqa_failed: 'badge-red',
  pending: 'badge-accent',
  typed_name: 'badge-amber',
  rejected: 'badge-red',
};

const NAME_SOURCES: Record<string, string> = {
  github: 'GitHub',
  url_path: 'The URL (GitHub could not be read)',
  submitter: 'Typed by the submitter',
};

const ACTION_LABELS: Record<string, string> = {
  submission_accept: 'Accepted',
  submission_reject: 'Rejected',
  submission_undo_reject: 'Rejection undone',
  submission_edit: 'Edited',
};

export function refusalMessage(status: number, answer: unknown): string {
  const body = answer as { error?: string; message?: string } | null;
  if (status === 0) return 'The admin API could not be reached. Check your connection and reload the page.';
  if (status === 401) return 'Your session has ended. Sign in again to use the editor queue.';
  if (body?.error === 'account_suspended') return 'This account is suspended.';
  if (status === 403 && body?.error === 'forbidden') return "This account isn't allowed to use the editor queue.";
  return body?.message ?? `The admin API answered ${status}.`;
}

export function queueLoadFailure(status: number, body: unknown, loaded: number): { message: string; kind: StatusKind; offerSignIn: boolean } {
  const offerSignIn = status === 401 && loaded === 0;
  return {
    message: offerSignIn ? 'Sign in to use the editor queue.' : refusalMessage(status, body),
    kind: status === 401 ? 'info' : 'error',
    offerSignIn,
  };
}

export function queueSummary(view: QueueView, total: number, editor: QueuePage['editor']): string {
  return `${total} ${view === 'rejected' ? 'rejected' : 'waiting'} · signed in as ${editor.handle ?? editor.did}`;
}

export function queueNotes(view: QueueView, total: number, deploys: boolean): string {
  return [
    total === 0 ? (view === 'rejected' ? 'Nothing has been rejected.' : 'Nothing is waiting for an editor.') : '',
    deploys ? '' : 'This site cannot start a deploy itself: changes are saved at once and show on the site at the next deploy.',
  ]
    .filter(Boolean)
    .join(' ');
}

export function reasonBadgeClass(reason: QueueReason): string {
  return `badge ${REASON_BADGES[reason]}`;
}

export function nameSourceLabel(source: string): string {
  return NAME_SOURCES[source] ?? source;
}

export const formatQueueTime = (iso: string) => new Date(iso).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });

export function autoqaRuleLine(rule: AutoqaRuleResult): string {
  return `${rule.outcome === 'hold' ? 'Holds' : 'Allows'} (${rule.rule}${rule.needs ? `, needs ${rule.needs}` : ''}): ${rule.detail}`;
}

export function autoqaLines(item: QueueSubmission) {
  const outcome = item.autoqa;
  const safety = !outcome
    ? 'Safety: not recorded (autoQA left no outcome).'
    : outcome.safety.verdict === 'not_scanned'
      ? 'Safety: not scanned.'
      : `Safety: ${outcome.safety.verdict}${outcome.safety.failedChecks.length ? ` (failed: ${outcome.safety.failedChecks.join(', ')})` : ''}${
          typeof outcome.safety.overallScore === 'number' ? `, overall score ${outcome.safety.overallScore}` : ''
        }.`;
  const blacklist = !outcome
    ? 'Blacklist: not checked.'
    : outcome.blacklist.checked
      ? outcome.blacklist.matches.length
        ? `Blacklist: matches ${outcome.blacklist.matches
            .map((m) => `${m.subjectUrl} (${m.relation}${m.reason ? `: ${m.reason}` : ''})`)
            .join('; ')}.`
        : `Blacklist: no match among ${outcome.blacklist.rejectionsChecked} rejections.`
      : `Blacklist: not checked. ${outcome.blacklist.reason}`;
  const scores = item.scores.length ? `Scores: ${item.scores.map((s) => `${s.label} ${s.score}`).join(', ')}.` : '';
  return { safety, blacklist, scores };
}

export function historyLine(entry: AdminActionEntry): string {
  const detail = entry.detail as { reason?: string; changes?: Record<string, unknown>; confirmed?: string; to?: { status?: string } } | null;
  const extra = detail?.reason
    ? `: ${detail.reason}`
    : detail?.changes
      ? ` ${Object.keys(detail.changes).join(', ')}`
      : detail?.confirmed
        ? ' (kept as it was)'
        : entry.action === 'submission_undo_reject' && detail?.to?.status
          ? ` (back to ${detail.to.status})`
          : '';
  return `${ACTION_LABELS[entry.action] ?? entry.action}${extra}, by ${entry.actorHandle ?? entry.actorDid} on ${formatQueueTime(entry.createdAt)}`;
}

export function categoryOptions(categories: readonly string[], current: string): string[] {
  return categories.includes(current) ? [...categories] : [current, ...categories];
}

export function undoQuestion(item: Pick<QueueSubmission, 'history'>): string {
  const latestRejection = [...item.history].reverse().find((entry) => entry.action === 'submission_reject');
  const restored = latestRejection ? undoTarget(latestRejection.detail) : null;
  return `Undo this rejection? It goes back to ${restored ?? 'the status it had before'}.`;
}

// What an action's outcome means for the view the editor is looking at, appended to the
// deploy message.
export function actionOutcomeNote(view: QueueView, result: ActionResult): string {
  if (view === 'needs_action') return result.inQueue ? '' : ' It has left the queue.';
  if (canUndoReject(result.submission.status)) return '';
  return result.inQueue ? ' It is back in the editor queue.' : ' It is no longer rejected.';
}
