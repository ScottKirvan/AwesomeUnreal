import {
  createStack,
  deleteStack,
  fetchStacks,
  updateStackVisibility,
  type CommunityStackItem,
} from './communityCollections.js';
import { badge, bindPendingAction, formatShortDate, resetList } from './collectionCards.js';
import { hydrateMemberStacks } from './memberProfileClient.js';
import { normalizeSubjectUrl } from './subjectUrl.js';
import { ueVersionLabel } from './ueVersionLabel.js';

export const STACK_STRIP_SLOTS = 5;

export function stackHref(base: string, atUri: string): string {
  return `${base}/stacks/?stack=${encodeURIComponent(atUri)}`;
}

/** The picture for each of the strip's slots, from the stack's first items that have one. */
export function stackStripImages(
  stack: Pick<CommunityStackItem, 'items'>,
  imagesBySubjectUrl: Record<string, string>,
): (string | undefined)[] {
  return Array.from({ length: STACK_STRIP_SLOTS }, (_, i) => {
    const item = stack.items[i];
    return item ? imagesBySubjectUrl[normalizeSubjectUrl(item.subjectUrl)] : undefined;
  });
}

export function stackVisibility(stack: Pick<CommunityStackItem, 'isPublic'>) {
  const isPublic = stack.isPublic !== false;
  return {
    isPublic,
    badgeText: isPublic ? 'Public' : 'Private',
    badgeClass: isPublic ? 'collection-badge collection-badge-green' : 'collection-badge stack-badge-private',
    toggleLabel: isPublic ? 'Make Private' : 'Make Public',
  };
}

export function stackMetaLine(stack: Pick<CommunityStackItem, 'items' | 'createdAt'>): string {
  const count = stack.items.length;
  const dateStr = formatShortDate(stack.createdAt);
  return `${count} item${count === 1 ? '' : 's'}${dateStr ? ` · Updated ${dateStr}` : ''}`;
}

export interface NewStackFields {
  name: string;
  targetUeVersion: string;
  description: string;
  isPublic: boolean;
}

export type NewStackRequest =
  | { ok: false; message: string }
  | { ok: true; input: Parameters<typeof createStack>[1] };

export function newStackRequest(fields: NewStackFields): NewStackRequest {
  const name = fields.name.trim();
  const targetUeVersion = fields.targetUeVersion.trim();
  const description = fields.description.trim();
  if (!name) return { ok: false, message: 'Stack name is required.' };
  return {
    ok: true,
    input: {
      name,
      ...(description ? { description } : {}),
      ...(targetUeVersion ? { targetUeVersion } : {}),
      isPublic: fields.isPublic,
      items: [],
    },
  };
}

function stackRow(
  base: string,
  stack: CommunityStackItem,
  stackImages: Record<string, string>,
  onRefresh: () => Promise<void>,
): HTMLElement {
  const href = stackHref(base, stack.atUri);
  const card = document.createElement('article');
  card.className = 'card stack-list-row';

  const stripLink = document.createElement('a');
  stripLink.href = href;
  stripLink.className = 'stack-row-strip';
  stripLink.setAttribute('aria-label', `View ${stack.name}`);
  for (const imgUrl of stackStripImages(stack, stackImages)) {
    const slot = document.createElement('div');
    slot.className = 'stack-row-slot';
    if (imgUrl) {
      const img = document.createElement('img');
      img.src = imgUrl;
      img.alt = '';
      img.loading = 'lazy';
      slot.appendChild(img);
    }
    stripLink.appendChild(slot);
  }
  card.appendChild(stripLink);

  const content = document.createElement('div');
  content.className = 'stack-row-body';

  const head = document.createElement('div');
  head.className = 'collection-card-head';

  const titleGroup = document.createElement('div');
  titleGroup.className = 'collection-card-title-group';
  const titleLink = document.createElement('a');
  titleLink.href = href;
  titleLink.className = 'collection-card-title stack-row-title-link';
  titleLink.textContent = stack.name;
  titleGroup.appendChild(titleLink);

  const visibility = stackVisibility(stack);
  titleGroup.appendChild(badge(visibility.badgeText, visibility.badgeClass));
  if (stack.targetUeVersion) titleGroup.appendChild(badge(ueVersionLabel(stack.targetUeVersion)));
  head.appendChild(titleGroup);

  const actions = document.createElement('div');
  actions.className = 'collection-card-actions';

  const viewLink = document.createElement('a');
  viewLink.href = href;
  viewLink.className = 'stack-visibility-btn';
  viewLink.textContent = 'View Cards';
  actions.appendChild(viewLink);

  const toggleBtn = document.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.className = 'stack-visibility-btn';
  toggleBtn.textContent = visibility.toggleLabel;
  bindPendingAction(
    toggleBtn,
    { label: visibility.toggleLabel },
    () => updateStackVisibility(base, stack.atUri, !visibility.isPublic),
    onRefresh,
  );
  actions.appendChild(toggleBtn);

  const delBtn = document.createElement('button');
  delBtn.type = 'button';
  delBtn.className = 'collection-delete-btn';
  delBtn.textContent = 'Delete';
  bindPendingAction(delBtn, { label: 'Delete', pending: 'Deleting…' }, () => deleteStack(base, stack.atUri), onRefresh);
  actions.appendChild(delBtn);

  head.appendChild(actions);
  content.appendChild(head);

  const metaLine = document.createElement('div');
  metaLine.className = 'collection-date';
  metaLine.textContent = stackMetaLine(stack);
  content.appendChild(metaLine);

  if (stack.description) {
    const desc = document.createElement('p');
    desc.className = 'collection-body';
    desc.textContent = stack.description;
    content.appendChild(desc);
  }

  card.appendChild(content);
  return card;
}

export interface MyStacksOptions {
  base: string;
  did: string;
  /** Catalog pictures keyed by normalized subject URL. */
  stackImages: Record<string, string>;
}

const boundForms = new WeakSet<HTMLFormElement>();

/**
 * Fills the My Stacks view (`section`: its list, empty state and New Stack form) with the
 * member's public and private stacks, and wires the form and each row's actions.
 */
export async function hydrateMyStacks(section: ParentNode, { base, did, stackImages }: MyStacksOptions): Promise<void> {
  if (!did) return;

  const render = (stacks: CommunityStackItem[]) => {
    const listEl = section.querySelector<HTMLElement>('#my-stacks-list');
    const emptyEl = section.querySelector<HTMLElement>('#my-stacks-empty');
    if (!listEl || !emptyEl) return;
    if (!resetList(listEl, emptyEl, stacks.length)) return;
    for (const stack of stacks) listEl.appendChild(stackRow(base, stack, stackImages, refreshAll));
  };

  const refreshAll = async () => {
    const [stacks] = await Promise.all([
      fetchStacks(base, did, fetch, { includePrivate: true }),
      hydrateMemberStacks(base, did),
    ]);
    render(stacks);
  };

  const form = section.querySelector<HTMLFormElement>('#my-stacks-form');
  if (form && !boundForms.has(form)) {
    boundForms.add(form);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const nameInput = form.querySelector<HTMLInputElement>('#my-stack-name-input');
      const ueInput = form.querySelector<HTMLInputElement>('#my-stack-ue-input');
      const descInput = form.querySelector<HTMLInputElement>('#my-stack-desc-input');
      const publicInput = form.querySelector<HTMLInputElement>('#my-stack-public-input');
      const submitBtn = form.querySelector<HTMLButtonElement>('#my-stack-submit-btn');
      const statusEl = form.querySelector<HTMLElement>('#my-stack-form-status');

      const request = newStackRequest({
        name: nameInput?.value ?? '',
        targetUeVersion: ueInput?.value ?? '',
        description: descInput?.value ?? '',
        isPublic: publicInput ? publicInput.checked : true,
      });
      if (!request.ok) {
        if (statusEl) statusEl.textContent = request.message;
        return;
      }

      if (submitBtn) submitBtn.disabled = true;
      if (statusEl) statusEl.textContent = 'Creating stack…';

      try {
        const result = await createStack(base, request.input);
        if (!result.ok) {
          if (statusEl) statusEl.textContent = result.message || result.error || 'Failed to create stack.';
          return;
        }
        form.reset();
        if (publicInput) publicInput.checked = true;
        if (statusEl) statusEl.textContent = 'Stack created!';
        await refreshAll();
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    });
  }

  render(await fetchStacks(base, did, fetch, { includePrivate: true }));
}
