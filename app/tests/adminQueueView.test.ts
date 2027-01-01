import { describe, expect, it } from 'vitest';
import type { ActionResult, AdminActionEntry, QueueSubmission } from '../src/lib/adminQueue.js';
import {
  actionOutcomeNote,
  autoqaLines,
  autoqaRuleLine,
  categoryOptions,
  formatQueueTime,
  historyLine,
  nameSourceLabel,
  queueLoadFailure,
  queueNotes,
  queueSummary,
  reasonBadgeClass,
  refusalMessage,
  undoQuestion,
} from '../src/lib/adminQueueView.js';

const ITEM: QueueSubmission = {
  id: 'held-1',
  name: 'Rope-Physics',
  nameSource: 'github',
  url: 'https://github.com/someone/rope-physics',
  subjectUrl: 'https://github.com/someone/rope-physics',
  category: 'AI',
  description: 'Verlet rope.',
  status: 'held',
  statusDetail: null,
  resourceId: null,
  inReadme: false,
  reasons: ['held'],
  autoqa: {
    version: 1,
    runId: 1,
    evaluatedAt: '2026-12-27T10:00:00.000Z',
    rules: [],
    safety: { verdict: 'safe', failedChecks: [], overallScore: 81 },
    blacklist: { checked: true, against: 'submissions', rejectionsChecked: 3, matches: [] },
  },
  scores: [],
  createdAt: '2026-12-27T05:00:00.000Z',
  updatedAt: '2026-12-27T05:00:00.000Z',
  history: [],
};

const entry = (action: AdminActionEntry['action'], detail: unknown, actorHandle: string | null = 'editor.example.com'): AdminActionEntry => ({
  action,
  actorDid: 'did:plc:editor1',
  actorHandle,
  createdAt: '2026-12-28T09:00:00.000Z',
  detail,
});

describe('given an admin API answer that is not a success', () => {
  it('when nothing answered, then it says the API could not be reached', () => {
    expect(refusalMessage(0, null)).toBe('The admin API could not be reached. Check your connection and reload the page.');
  });

  it('when the session has ended, then it says to sign in again', () => {
    expect(refusalMessage(401, { error: 'unauthenticated', message: 'ignored' })).toBe('Your session has ended. Sign in again to use the editor queue.');
  });

  it('when the account is suspended or not allowed, then it says so', () => {
    expect(refusalMessage(403, { error: 'account_suspended' })).toBe('This account is suspended.');
    expect(refusalMessage(403, { error: 'forbidden' })).toBe("This account isn't allowed to use the editor queue.");
  });

  it("when anything else fails, then it shows the API's message, else its status", () => {
    expect(refusalMessage(409, { error: 'duplicate', message: 'Already pending.' })).toBe('Already pending.');
    expect(refusalMessage(500, null)).toBe('The admin API answered 500.');
    expect(refusalMessage(403, { error: 'other' })).toBe('The admin API answered 403.');
  });
});

describe('given a page of the queue that failed to load', () => {
  it('when the first page is refused for a signed-out visitor, then it offers sign-in as information', () => {
    expect(queueLoadFailure(401, null, 0)).toEqual({ message: 'Sign in to use the editor queue.', kind: 'info', offerSignIn: true });
  });

  it('when a later page is refused for an ended session, then it says so without offering sign-in', () => {
    expect(queueLoadFailure(401, null, 3)).toEqual({
      message: 'Your session has ended. Sign in again to use the editor queue.',
      kind: 'info',
      offerSignIn: false,
    });
  });

  it('when it fails otherwise, then it is an error with the refusal message', () => {
    expect(queueLoadFailure(403, { error: 'forbidden' }, 0)).toEqual({
      message: "This account isn't allowed to use the editor queue.",
      kind: 'error',
      offerSignIn: false,
    });
  });
});

describe('given a loaded page of the queue', () => {
  it('then the summary counts the view and names the editor by handle, else DID', () => {
    expect(queueSummary('needs_action', 3, { did: 'did:plc:e', handle: 'editor.example.com' })).toBe('3 waiting · signed in as editor.example.com');
    expect(queueSummary('rejected', 1, { did: 'did:plc:e', handle: null })).toBe('1 rejected · signed in as did:plc:e');
  });

  it('when the view is empty, then the notes say so; when deploys cannot start, they say when changes show', () => {
    expect(queueNotes('needs_action', 0, true)).toBe('Nothing is waiting for an editor.');
    expect(queueNotes('rejected', 0, true)).toBe('Nothing has been rejected.');
    expect(queueNotes('needs_action', 2, true)).toBe('');
    expect(queueNotes('needs_action', 2, false)).toBe(
      'This site cannot start a deploy itself: changes are saved at once and show on the site at the next deploy.',
    );
    expect(queueNotes('rejected', 0, false)).toBe(
      'Nothing has been rejected. This site cannot start a deploy itself: changes are saved at once and show on the site at the next deploy.',
    );
  });
});

describe("given a submission's card", () => {
  it('then each reason has its badge colour', () => {
    expect(reasonBadgeClass('held')).toBe('badge badge-amber');
    expect(reasonBadgeClass('autoqa_failed')).toBe('badge badge-red');
    expect(reasonBadgeClass('pending')).toBe('badge badge-accent');
    expect(reasonBadgeClass('typed_name')).toBe('badge badge-amber');
    expect(reasonBadgeClass('rejected')).toBe('badge badge-red');
  });

  it('then the name source reads in words, or as stored when unknown', () => {
    expect(nameSourceLabel('github')).toBe('GitHub');
    expect(nameSourceLabel('url_path')).toBe('The URL (GitHub could not be read)');
    expect(nameSourceLabel('submitter')).toBe('Typed by the submitter');
    expect(nameSourceLabel('other')).toBe('other');
  });

  it("then an autoQA rule reads as its outcome, id, who it needs and detail", () => {
    expect(autoqaRuleLine({ rule: 'questionable-license', outcome: 'hold', needs: 'petition', detail: 'No license.' })).toBe(
      'Holds (questionable-license, needs petition): No license.',
    );
    expect(autoqaRuleLine({ rule: 'fork-of-listed', outcome: 'allow', detail: 'Fine.' })).toBe('Allows (fork-of-listed): Fine.');
  });

  it('when autoQA left no outcome, then safety and blacklist say so and there are no scores', () => {
    expect(autoqaLines({ ...ITEM, autoqa: null })).toEqual({
      safety: 'Safety: not recorded (autoQA left no outcome).',
      blacklist: 'Blacklist: not checked.',
      scores: '',
    });
  });

  it("when autoQA ran, then safety, blacklist and scores read its outcome", () => {
    expect(autoqaLines({ ...ITEM, scores: [{ id: 'safety', label: 'Safety', score: 100 }, { id: 'style', label: 'UE Style', score: 62 }] })).toEqual({
      safety: 'Safety: safe, overall score 81.',
      blacklist: 'Blacklist: no match among 3 rejections.',
      scores: 'Scores: Safety 100, UE Style 62.',
    });
    const outcome = ITEM.autoqa!;
    expect(autoqaLines({ ...ITEM, autoqa: { ...outcome, safety: { verdict: 'not_scanned', failedChecks: [] } } }).safety).toBe('Safety: not scanned.');
    expect(autoqaLines({ ...ITEM, autoqa: { ...outcome, safety: { verdict: 'unsafe', failedChecks: ['a', 'b'] } } }).safety).toBe(
      'Safety: unsafe (failed: a, b).',
    );
    expect(
      autoqaLines({
        ...ITEM,
        autoqa: {
          ...outcome,
          blacklist: {
            checked: true,
            against: 'submissions',
            rejectionsChecked: 2,
            matches: [
              { submissionId: 's1', subjectUrl: 'https://x/y', relation: 'same', reason: 'Spam.' },
              { submissionId: 's2', subjectUrl: 'https://x/z', relation: 'fork-of-rejected', reason: null },
            ],
          },
        },
      }).blacklist,
    ).toBe('Blacklist: matches https://x/y (same: Spam.); https://x/z (fork-of-rejected).');
    expect(autoqaLines({ ...ITEM, autoqa: { ...outcome, blacklist: { checked: false, reason: 'D1 down.' } } }).blacklist).toBe(
      'Blacklist: not checked. D1 down.',
    );
  });

  it('then each history entry says what, with its detail, by whom and when', () => {
    const when = formatQueueTime('2026-12-28T09:00:00.000Z');
    expect(historyLine(entry('submission_reject', { reason: 'Spam.' }))).toBe(`Rejected: Spam., by editor.example.com on ${when}`);
    expect(historyLine(entry('submission_edit', { changes: { name: 1, category: 2 } }))).toBe(`Edited name, category, by editor.example.com on ${when}`);
    expect(historyLine(entry('submission_accept', { confirmed: 'published' }))).toBe(`Accepted (kept as it was), by editor.example.com on ${when}`);
    expect(historyLine(entry('submission_undo_reject', { to: { status: 'held' } }))).toBe(`Rejection undone (back to held), by editor.example.com on ${when}`);
    expect(historyLine(entry('submission_accept', null, null))).toBe(`Accepted, by did:plc:editor1 on ${when}`);
    expect(historyLine({ ...entry('submission_accept', null), action: 'something_new' as AdminActionEntry['action'] })).toBe(
      `something_new, by editor.example.com on ${when}`,
    );
  });

  it('then times read as a medium date and short time', () => {
    expect(formatQueueTime('2026-12-28T09:00:00.000Z')).toBe(
      new Date('2026-12-28T09:00:00.000Z').toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }),
    );
  });

  it("when its category is the site's, then the options are the site's; otherwise its own comes first", () => {
    expect(categoryOptions(['AI', 'Audio'], 'AI')).toEqual(['AI', 'Audio']);
    expect(categoryOptions(['AI', 'Audio'], 'Legacy')).toEqual(['Legacy', 'AI', 'Audio']);
  });

  it("then the undo question names the status the latest rejection's record restores, else a generic one", () => {
    const rejectedFrom = (status: string) => entry('submission_reject', { from: { status } });
    expect(undoQuestion({ ...ITEM, history: [rejectedFrom('autoqa_failed'), rejectedFrom('held')] })).toBe('Undo this rejection? It goes back to held.');
    expect(undoQuestion({ ...ITEM, history: [rejectedFrom('autoqa')] })).toBe('Undo this rejection? It goes back to received.');
    expect(undoQuestion({ ...ITEM, history: [rejectedFrom('held'), entry('submission_edit', { changes: {} })] })).toBe(
      'Undo this rejection? It goes back to held.',
    );
    expect(undoQuestion(ITEM)).toBe('Undo this rejection? It goes back to the status it had before.');
  });
});

describe('given the answer to an editor action', () => {
  const answer = (status: string, inQueue: boolean): ActionResult => ({ submission: { ...ITEM, status }, inQueue, deploy: { status: 'not_needed' } });

  it('when looking at what needs action, then it says only whether the card left the queue', () => {
    expect(actionOutcomeNote('needs_action', answer('held', true))).toBe('');
    expect(actionOutcomeNote('needs_action', answer('unpublished', false))).toBe(' It has left the queue.');
  });

  it('when looking at rejected submissions, then it says where an undone one went', () => {
    expect(actionOutcomeNote('rejected', answer('unpublished', false))).toBe('');
    expect(actionOutcomeNote('rejected', answer('held', true))).toBe(' It is back in the editor queue.');
    expect(actionOutcomeNote('rejected', answer('published', false))).toBe(' It is no longer rejected.');
  });
});
