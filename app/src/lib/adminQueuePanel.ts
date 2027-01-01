import {
  ADMIN_QUEUE_ENDPOINT,
  type ActionResult,
  adminSubmissionUrl,
  canAccept,
  canReject,
  canUndoReject,
  deployMessage,
  QUEUE_LIMITS,
  QUEUE_REASON_LABELS,
  type QueuePage,
  type QueueSubmission,
  type QueueView,
} from './adminQueue.js';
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
} from './adminQueueView.js';
import { showStatus } from './adminStatus.js';
import { characterCount, joinLines, lengthProblem, SUBMISSION_LIMITS } from './submissionForm.js';

export interface EditorQueueElements {
  list: HTMLOListElement;
  summary: HTMLElement;
  status: HTMLElement;
  signIn: HTMLButtonElement;
  more: HTMLButtonElement;
  template: HTMLTemplateElement;
  viewButtons: HTMLButtonElement[];
}

export interface EditorQueue {
  load(): Promise<void>;
}

async function request(url: string, init: RequestInit = {}): Promise<{ status: number; body: unknown }> {
  try {
    const response = await fetch(url, {
      ...init,
      credentials: 'same-origin',
      headers: { accept: 'application/json', ...(init.body ? { 'content-type': 'application/json' } : {}) },
    });
    return { status: response.status, body: await response.json().catch(() => null) };
  } catch {
    return { status: 0, body: null };
  }
}

function text(root: Element, selector: string, value: string) {
  (root.querySelector(selector) as HTMLElement).textContent = value;
}

function refreshCounts(form: HTMLFormElement) {
  for (const field of ['name', 'description'] as const) {
    const input = form.elements.namedItem(field) as HTMLInputElement | HTMLTextAreaElement;
    const count = form.querySelector(`.char-count[data-for="${field}"]`) as HTMLSpanElement;
    const problem = lengthProblem(field, input.value);
    count.textContent = `${characterCount(input.value)} / ${SUBMISSION_LIMITS[field]}`;
    count.dataset.over = problem ? 'true' : 'false';
    input.setCustomValidity(problem);
  }
}

function listItems<T>(items: readonly T[], line: (item: T) => string): HTMLLIElement[] {
  return items.map((item) => {
    const li = document.createElement('li');
    li.textContent = line(item);
    return li;
  });
}

function fillCard(node: HTMLElement, item: QueueSubmission, categories: readonly string[], inQueue: boolean) {
  node.dataset.id = item.id;
  const link = node.querySelector('.item-link') as HTMLAnchorElement;
  link.textContent = item.name;
  link.href = item.url;
  (node.querySelector('.item-badges') as HTMLDivElement).replaceChildren(
    ...item.reasons.map((reason) => {
      const badge = document.createElement('span');
      badge.className = reasonBadgeClass(reason);
      badge.dataset.reason = reason;
      badge.textContent = QUEUE_REASON_LABELS[reason];
      return badge;
    }),
  );
  text(node, '.item-description', item.description);
  text(node, '.fact-url', item.url);
  text(node, '.fact-category', item.category);
  text(node, '.fact-name-source', nameSourceLabel(item.nameSource));
  text(node, '.fact-status', item.status);
  text(node, '.fact-resource', item.resourceId ?? '—');
  text(node, '.fact-created', formatQueueTime(item.createdAt));
  text(node, '.fact-updated', formatQueueTime(item.updatedAt));

  text(node, '.autoqa-detail', item.status === 'unpublished' && item.statusDetail ? `Rejected: ${item.statusDetail}` : (item.statusDetail ?? ''));
  (node.querySelector('.autoqa-rules') as HTMLUListElement).replaceChildren(...listItems(item.autoqa?.rules ?? [], autoqaRuleLine));
  const lines = autoqaLines(item);
  text(node, '.autoqa-safety', lines.safety);
  text(node, '.autoqa-blacklist', lines.blacklist);
  text(node, '.autoqa-scores', lines.scores);

  (node.querySelector('.item-history') as HTMLElement).hidden = item.history.length === 0;
  (node.querySelector('.history-list') as HTMLUListElement).replaceChildren(...listItems(item.history, historyLine));

  const form = node.querySelector('.edit-form') as HTMLFormElement;
  (form.elements.namedItem('name') as HTMLInputElement).value = item.name;
  (form.elements.namedItem('description') as HTMLTextAreaElement).value = item.description;
  const select = form.elements.namedItem('category') as HTMLSelectElement;
  select.replaceChildren(
    ...categoryOptions(categories, item.category).map((name) => {
      const option = document.createElement('option');
      option.value = name;
      option.textContent = name;
      return option;
    }),
  );
  select.value = item.category;
  refreshCounts(form);

  (node.querySelector('.accept-btn') as HTMLButtonElement).hidden = !inQueue || !canAccept(item.status);
  (node.querySelector('.reject-form') as HTMLFormElement).hidden = !canReject(item.status);
  (node.querySelector('.undo-reject') as HTMLElement).hidden = !canUndoReject(item.status);
  (node.querySelector('.undo-confirm') as HTMLElement).hidden = true;
  (node.querySelector('.undo-btn') as HTMLButtonElement).hidden = false;
  text(node, '.undo-question', undoQuestion(item));
  node.dataset.inQueue = String(inQueue);
}

function setBusy(node: HTMLElement, busy: boolean) {
  for (const control of node.querySelectorAll('button, input, select, textarea')) (control as HTMLButtonElement).disabled = busy;
}

/** Wires the Editor Queue panel: its views, Load more, sign-in, and each card's actions. */
export function initEditorQueue(elements: EditorQueueElements, openLoginDialog: () => void): EditorQueue {
  const { list, summary, status: statusEl, signIn, more, template, viewButtons } = elements;
  let categories: string[] = [];
  let loaded = 0;
  let total = 0;
  let view: QueueView = 'needs_action';

  async function act(node: HTMLElement, url: string, init: RequestInit) {
    const status = node.querySelector('.item-status') as HTMLParagraphElement;
    setBusy(node, true);
    showStatus(status, 'Saving…', 'info');
    const answer = await request(url, init);
    setBusy(node, false);
    if (answer.status !== 200) {
      showStatus(status, refusalMessage(answer.status, answer.body), 'error');
      return;
    }
    const result = answer.body as ActionResult;
    fillCard(node, result.submission, categories, result.inQueue);
    showStatus(status, `${deployMessage(result.deploy)}${actionOutcomeNote(view, result)}`, 'success');
  }

  function renderCard(item: QueueSubmission): HTMLElement {
    const node = (template.content.firstElementChild as HTMLElement).cloneNode(true) as HTMLElement;
    fillCard(node, item, categories, true);
    const id = () => node.dataset.id as string;
    node.querySelector('.accept-btn')!.addEventListener('click', () => act(node, adminSubmissionUrl(id(), 'accept'), { method: 'POST', body: '{}' }));

    const rejectForm = node.querySelector('.reject-form') as HTMLFormElement;
    rejectForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const reason = rejectForm.elements.namedItem('reason') as HTMLInputElement;
      if (reason.value.trim() === '') {
        showStatus(node.querySelector('.item-status') as HTMLElement, 'Give a reason for rejecting it.', 'error');
        reason.focus();
        return;
      }
      act(node, adminSubmissionUrl(id(), 'reject'), { method: 'POST', body: JSON.stringify({ reason: reason.value }) });
    });

    const undoButton = node.querySelector('.undo-btn') as HTMLButtonElement;
    const undoConfirm = node.querySelector('.undo-confirm') as HTMLElement;
    const askUndo = (asking: boolean) => {
      undoConfirm.hidden = !asking;
      undoButton.hidden = asking;
    };
    undoButton.addEventListener('click', () => askUndo(true));
    node.querySelector('.undo-cancel-btn')!.addEventListener('click', () => askUndo(false));
    node.querySelector('.undo-confirm-btn')!.addEventListener('click', () => {
      askUndo(false);
      act(node, adminSubmissionUrl(id(), 'undo-reject'), { method: 'POST', body: '{}' });
    });

    const editForm = node.querySelector('.edit-form') as HTMLFormElement;
    const description = editForm.elements.namedItem('description') as HTMLTextAreaElement;
    editForm.addEventListener('input', () => {
      if (description.value !== joinLines(description.value)) description.value = joinLines(description.value);
      refreshCounts(editForm);
    });
    editForm.addEventListener('submit', (event) => {
      event.preventDefault();
      if (!editForm.reportValidity()) return;
      const field = (name: string) => (editForm.elements.namedItem(name) as HTMLInputElement).value;
      act(node, adminSubmissionUrl(id()), {
        method: 'PATCH',
        body: JSON.stringify({ name: field('name'), description: field('description'), category: field('category') }),
      });
    });
    return node;
  }

  async function load() {
    more.disabled = true;
    const requested = view;
    const answer = await request(`${ADMIN_QUEUE_ENDPOINT}?${new URLSearchParams({ view, offset: String(loaded), limit: String(QUEUE_LIMITS.defaultPage) })}`);
    if (requested !== view) return;
    more.disabled = false;
    if (answer.status !== 200) {
      const failure = queueLoadFailure(answer.status, answer.body, loaded);
      showStatus(statusEl, failure.message, failure.kind);
      signIn.hidden = !failure.offerSignIn;
      more.hidden = true;
      return;
    }
    signIn.hidden = true;
    const page = answer.body as QueuePage;
    categories = page.categories;
    total = page.total;
    list.append(...page.submissions.map(renderCard));
    loaded += page.submissions.length;
    summary.textContent = queueSummary(view, total, page.editor);
    showStatus(statusEl, queueNotes(view, total, page.deploys), 'info');
    more.hidden = loaded >= total;
  }

  signIn.addEventListener('click', openLoginDialog);
  more.addEventListener('click', load);
  for (const button of viewButtons) {
    button.addEventListener('click', () => {
      const next = button.dataset.queueView as QueueView;
      if (next === view) return;
      view = next;
      for (const other of viewButtons) other.setAttribute('aria-pressed', String(other === button));
      list.replaceChildren();
      summary.textContent = '';
      loaded = 0;
      total = 0;
      void load();
    });
  }

  return { load };
}
