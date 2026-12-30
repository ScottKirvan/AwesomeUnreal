import { describe, expect, it } from 'vitest';
import {
  adminSubmissionUrl,
  canAccept,
  canReject,
  canUndoReject,
  deployMessage,
  isQueueView,
  parseRejectReason,
  parseSubmissionEdit,
  QUEUE_VIEWS,
  REJECT_REASON_LIMIT,
  undoTarget,
} from '../src/lib/adminQueue.js';
import { SUBMISSION_LIMITS } from '../src/lib/submissionForm.js';

describe("given an editor's correction of a submission", () => {
  it('when it changes the name, description and category, then each is trimmed and kept', () => {
    expect(parseSubmissionEdit({ name: '  Rope Physics ', description: ' Verlet rope. ', category: ' AI ' })).toEqual({
      ok: true,
      edit: { name: 'Rope Physics', description: 'Verlet rope.', category: 'AI' },
    });
  });

  it('when it changes only some fields, then only those are kept', () => {
    expect(parseSubmissionEdit({ description: 'New text.' })).toEqual({ ok: true, edit: { description: 'New text.' } });
  });

  it("when the description has line breaks, then they become single spaces, as the form's do", () => {
    expect(parseSubmissionEdit({ description: 'One\n\n two' })).toEqual({ ok: true, edit: { description: 'One two' } });
  });

  it('when the description is over the shared 300-character rule, counted in code points, then it is refused', () => {
    expect(SUBMISSION_LIMITS.description).toBe(300);
    expect(parseSubmissionEdit({ description: '🚀'.repeat(300) })).toMatchObject({ ok: true });
    expect(parseSubmissionEdit({ description: '🚀'.repeat(301) })).toEqual({
      ok: false,
      field: 'description',
      message: 'description must be at most 300 characters',
    });
  });

  it('when the name is over 100 characters, empty or not a single line, then it is refused', () => {
    expect(parseSubmissionEdit({ name: 'x'.repeat(101) })).toMatchObject({ ok: false, field: 'name' });
    expect(parseSubmissionEdit({ name: '   ' })).toMatchObject({ ok: false, field: 'name' });
    expect(parseSubmissionEdit({ name: 'a\nb' })).toMatchObject({ ok: false, field: 'name' });
  });

  it('when it names no field, an unknown field, or is not an object, then it is refused', () => {
    expect(parseSubmissionEdit({})).toMatchObject({ ok: false });
    expect(parseSubmissionEdit({ url: 'https://example.com' })).toMatchObject({ ok: false, field: 'url' });
    expect(parseSubmissionEdit(['name'])).toMatchObject({ ok: false });
    expect(parseSubmissionEdit({ category: 7 })).toMatchObject({ ok: false, field: 'category' });
  });
});

describe("given an editor's reason for a rejection", () => {
  it('when it is given, then it is trimmed with its lines joined', () => {
    expect(parseRejectReason('  Malware in\nthe installer ')).toEqual({ ok: true, reason: 'Malware in the installer' });
  });

  it('when it is missing, blank or too long, then it is refused: the reason is required', () => {
    expect(parseRejectReason(undefined)).toMatchObject({ ok: false });
    expect(parseRejectReason('  ')).toMatchObject({ ok: false });
    expect(parseRejectReason('x'.repeat(REJECT_REASON_LIMIT + 1))).toMatchObject({ ok: false });
  });
});

describe('given the statuses an editor can act on', () => {
  it('then held, failed and listed submissions can be accepted, and nothing still with autoQA or already rejected', () => {
    for (const status of ['held', 'autoqa_failed', 'published', 'pr_rejected']) expect(canAccept(status)).toBe(true);
    for (const status of ['received', 'autoqa', 'unpublished']) expect(canAccept(status)).toBe(false);
  });

  it('then anything not already rejected can be rejected', () => {
    for (const status of ['received', 'autoqa', 'held', 'autoqa_failed', 'published']) expect(canReject(status)).toBe(true);
    expect(canReject('unpublished')).toBe(false);
  });
});

describe('given what happened to the deploy after a change', () => {
  it('when one started, then the editor is told the change shows when it finishes', () => {
    expect(deployMessage({ status: 'started' })).toMatch(/deploy has started/);
  });

  it('when the Worker cannot start one, or starting it failed, then the editor is told it shows at the next deploy', () => {
    expect(deployMessage({ status: 'not_configured' })).toMatch(/shows on the site at the next deploy/);
    expect(deployMessage({ status: 'failed', message: 'GitHub answered 502' })).toMatch(/at the next deploy.*GitHub answered 502/);
  });

  it('when the site does not change, then it says only that the change is saved', () => {
    expect(deployMessage({ status: 'not_needed' })).toBe('Saved.');
  });
});

describe('given a submission id', () => {
  it('then its admin URLs encode it', () => {
    expect(adminSubmissionUrl('a/b')).toBe('/api/admin/submissions/a%2Fb');
    expect(adminSubmissionUrl('x', 'accept')).toBe('/api/admin/submissions/x/accept');
  });
});

describe('given a rejected submission', () => {
  it('then only an unpublished one has a rejection to undo', () => {
    expect(canUndoReject('unpublished')).toBe(true);
    for (const status of ['received', 'autoqa', 'held', 'autoqa_failed', 'published', 'merged']) expect(canUndoReject(status)).toBe(false);
  });

  it("then the status it goes back to is the one its rejection's audit record names, and nothing else", () => {
    expect(undoTarget({ from: { status: 'held', statusDetail: null }, to: { status: 'unpublished' } })).toBe('held');
    for (const detail of [null, {}, { from: {} }, { from: { status: 7 } }, { from: { status: 'unpublished' } }, 'held']) {
      expect(undoTarget(detail)).toBeNull();
    }
  });

  it('then one rejected while autoQA was vetting it goes back to received, since that autoQA run has ended', () => {
    expect(undoTarget({ from: { status: 'autoqa', statusDetail: null } })).toBe('received');
    expect(undoTarget({ from: { status: 'received', statusDetail: null } })).toBe('received');
  });

  it('then its undo URL is the undo-reject action', () => {
    expect(adminSubmissionUrl('a/b', 'undo-reject')).toBe('/api/admin/submissions/a%2Fb/undo-reject');
  });
});

describe('given the queue views', () => {
  it('then only needs_action and rejected are views', () => {
    expect(QUEUE_VIEWS).toEqual(['needs_action', 'rejected']);
    expect(isQueueView('rejected')).toBe(true);
    expect(isQueueView('everything')).toBe(false);
  });
});
