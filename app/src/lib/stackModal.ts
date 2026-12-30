import { fetchCurrentUser } from './authLoginUi.js';
import {
  createStack,
  fetchStacks,
  updateStackItems,
  type CommunityStackItem,
} from './communityCollections.js';
import { normalizeSubjectUrl } from './subjectUrl.js';

export interface StackModalTarget {
  title: string;
  subjectUrl: string;
}

export function mountAddToStackModal(base: string) {
  const dialogEl = document.getElementById('add-to-stack-dialog');
  if (!(dialogEl instanceof HTMLDialogElement)) return;
  const dialog: HTMLDialogElement = dialogEl;

  const titleEl = document.getElementById('stack-modal-title');
  const closeBtn = document.getElementById('stack-modal-close');
  const pubTab = document.getElementById('stack-modal-tab-public') as HTMLButtonElement | null;
  const privTab = document.getElementById('stack-modal-tab-private') as HTMLButtonElement | null;
  const newToggleBtn = document.getElementById('stack-modal-new-toggle') as HTMLButtonElement | null;
  const newRow = document.getElementById('stack-modal-new-row');
  const newNameInput = document.getElementById('stack-modal-new-name') as HTMLInputElement | null;
  const newCreateBtn = document.getElementById('stack-modal-new-create') as HTMLButtonElement | null;
  const searchInput = document.getElementById('stack-modal-search') as HTMLInputElement | null;
  const listEl = document.getElementById('stack-modal-list');
  const statusEl = document.getElementById('stack-modal-status');
  const addBtn = document.getElementById('stack-modal-add-btn') as HTMLButtonElement | null;

  let currentTarget: StackModalTarget | null = null;
  let allUserStacks: CommunityStackItem[] = [];
  let selectedVisibility: 'public' | 'private' = 'public';
  let selectedUris = new Set<string>();
  let initialUris = new Set<string>();

  function setStatus(text: string) {
    if (statusEl) statusEl.textContent = text;
  }

  function renderList() {
    if (!listEl) return;
    listEl.replaceChildren();
    const query = (searchInput?.value ?? '').trim().toLowerCase();
    const filtered = allUserStacks.filter((s) => {
      const isPub = s.isPublic !== false;
      if (selectedVisibility === 'public' && !isPub) return false;
      if (selectedVisibility === 'private' && isPub) return false;
      if (query && !s.name.toLowerCase().includes(query)) return false;
      return true;
    });

    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'stack-modal-empty';
      empty.textContent = allUserStacks.length === 0
        ? 'No stacks yet — click "+ New stack…" above to create one.'
        : 'No matching stacks in this view.';
      listEl.appendChild(empty);
      return;
    }

    for (const stack of filtered) {
      const row = document.createElement('button');
      row.type = 'button';
      const checked = selectedUris.has(stack.atUri);
      row.className = `stack-modal-row${checked ? ' is-checked' : ''}`;
      row.setAttribute('aria-pressed', String(checked));

      const left = document.createElement('span');
      left.className = 'stack-modal-row-left';
      const check = document.createElement('span');
      check.className = 'stack-modal-check';
      check.textContent = checked ? '✓' : '';
      const name = document.createElement('span');
      name.className = 'stack-modal-row-name';
      name.textContent = stack.name;
      left.append(check, name);

      const count = document.createElement('span');
      count.className = 'stack-modal-row-count';
      count.textContent = `${stack.items.length} item${stack.items.length === 1 ? '' : 's'}`;

      row.append(left, count);
      row.addEventListener('click', () => {
        if (selectedUris.has(stack.atUri)) {
          selectedUris.delete(stack.atUri);
        } else {
          selectedUris.add(stack.atUri);
        }
        renderList();
      });
      listEl.appendChild(row);
    }
  }

  async function openForTarget(target: StackModalTarget) {
    currentTarget = target;
    if (titleEl) titleEl.textContent = `Add '${target.title}' to stacks`;
    if (newRow) newRow.hidden = true;
    if (newNameInput) newNameInput.value = '';
    if (searchInput) searchInput.value = '';
    setStatus('Loading your stacks…');
    if (addBtn) addBtn.disabled = true;
    dialog.showModal();

    const me = await fetchCurrentUser(base).catch(() => null);
    if (!me?.authenticated || !me.did) {
      allUserStacks = [];
      selectedUris = new Set();
      initialUris = new Set();
      renderList();
      setStatus('Sign in with ATProto to add items to your stacks.');
      return;
    }

    allUserStacks = await fetchStacks(base, me.did, fetch, { includePrivate: true }).catch(
      () => [] as CommunityStackItem[],
    );
    const normalizedTarget = normalizeSubjectUrl(target.subjectUrl);
    selectedUris = new Set(
      allUserStacks
        .filter((s) => s.items.some((i) => normalizeSubjectUrl(i.subjectUrl) === normalizedTarget))
        .map((s) => s.atUri),
    );
    initialUris = new Set(selectedUris);
    setStatus('');
    if (addBtn) addBtn.disabled = false;
    renderList();
  }

  closeBtn?.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close();
  });

  pubTab?.addEventListener('click', () => {
    selectedVisibility = 'public';
    pubTab.classList.add('is-active');
    privTab?.classList.remove('is-active');
    renderList();
  });

  privTab?.addEventListener('click', () => {
    selectedVisibility = 'private';
    privTab.classList.add('is-active');
    pubTab?.classList.remove('is-active');
    renderList();
  });

  searchInput?.addEventListener('input', renderList);

  newToggleBtn?.addEventListener('click', () => {
    if (!newRow) return;
    newRow.hidden = !newRow.hidden;
    if (!newRow.hidden) newNameInput?.focus();
  });

  newCreateBtn?.addEventListener('click', async () => {
    const name = newNameInput?.value.trim() ?? '';
    if (!name || !currentTarget) return;
    newCreateBtn.disabled = true;
    setStatus('Creating stack…');
    const res = await createStack(base, {
      name,
      isPublic: selectedVisibility === 'public',
      items: [{ subjectUrl: currentTarget.subjectUrl }],
    });
    newCreateBtn.disabled = false;
    if (!res.ok) {
      setStatus(res.message || 'Could not create stack.');
      return;
    }
    if (newNameInput) newNameInput.value = '';
    if (newRow) newRow.hidden = true;
    setStatus(`Added to "${name}".`);
    const me = await fetchCurrentUser(base).catch(() => null);
    if (me?.did) {
      allUserStacks = await fetchStacks(base, me.did, fetch, { includePrivate: true }).catch(
        () => allUserStacks,
      );
      if (res.atUri) {
        selectedUris.add(res.atUri);
        initialUris.add(res.atUri);
      }
      renderList();
    }
  });

  addBtn?.addEventListener('click', async () => {
    if (!currentTarget) return;
    const normalizedTarget = normalizeSubjectUrl(currentTarget.subjectUrl);
    const toAdd = allUserStacks.filter(
      (s) => selectedUris.has(s.atUri) && !initialUris.has(s.atUri),
    );
    const toRemove = allUserStacks.filter(
      (s) => !selectedUris.has(s.atUri) && initialUris.has(s.atUri),
    );

    if (toAdd.length === 0 && toRemove.length === 0) {
      dialog.close();
      return;
    }

    addBtn.disabled = true;
    setStatus('Saving…');

    for (const stack of toAdd) {
      const nextItems = [...stack.items, { subjectUrl: currentTarget.subjectUrl }];
      const res = await updateStackItems(base, stack.atUri, nextItems);
      if (!res.ok) {
        addBtn.disabled = false;
        setStatus(res.message || `Failed to update "${stack.name}".`);
        return;
      }
      stack.items = nextItems;
      initialUris.add(stack.atUri);
    }

    for (const stack of toRemove) {
      const nextItems = stack.items.filter(
        (i) => normalizeSubjectUrl(i.subjectUrl) !== normalizedTarget,
      );
      const res = await updateStackItems(base, stack.atUri, nextItems);
      if (!res.ok) {
        addBtn.disabled = false;
        setStatus(res.message || `Failed to update "${stack.name}".`);
        return;
      }
      stack.items = nextItems;
      initialUris.delete(stack.atUri);
    }

    addBtn.disabled = false;
    setStatus('Saved!');
    setTimeout(() => dialog.close(), 350);
  });

  window.addEventListener('au:add-to-stack', (event) => {
    const detail = (event as CustomEvent<StackModalTarget>).detail;
    if (!detail?.subjectUrl) return;
    void openForTarget(detail);
  });
}
