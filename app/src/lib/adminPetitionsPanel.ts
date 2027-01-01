import { showStatus } from './adminStatus.js';
import { fetchAdminPetitions, resolveAdminPetition, type AdminPetitionEntry, type PetitionDecision } from './maintainerControls.js';

export function petitionTitle(petition: Pick<AdminPetitionEntry, 'type' | 'itemId'>): string {
  return `${petition.type} · ${petition.itemId}`;
}

/** The petition's known details as label and value pairs, in display order. */
export function petitionMetaRows(petition: AdminPetitionEntry): [string, string][] {
  const rows: [string, string | null | undefined][] = [
    ['Listing ID', petition.itemId],
    ['Requester Handle', petition.requesterHandle ? `@${petition.requesterHandle.replace(/^@/, '')}` : null],
    ['Requester DID', petition.requesterDid],
    ['GitHub Login', petition.requesterGitHubLogin ? `@${petition.requesterGitHubLogin}` : null],
    ['GitHub Org ID', petition.githubOrgId],
    ['Replacement Repo', petition.replacementRepoUrl],
  ];
  return rows.filter((row): row is [string, string] => Boolean(row[1]));
}

export function petitionsStatus(count: number): string {
  return count === 0 ? 'No pending petitions.' : `Showing ${count} pending petition(s).`;
}

export function decisionProgress(decision: PetitionDecision): string {
  return decision === 'approved' ? 'Approving…' : 'Denying…';
}

export interface PetitionsPanel {
  load(): Promise<void>;
}

/** Wires Petitions: the pending list and each petition's Approve and Deny. */
export function initPetitionsPanel(elements: { status: HTMLElement; list: HTMLElement }, base: string): PetitionsPanel {
  const { status, list } = elements;

  function petitionCard(petition: AdminPetitionEntry): HTMLElement {
    const card = document.createElement('article');
    card.className = 'admin-petition-card';

    const head = document.createElement('div');
    head.className = 'admin-petition-head';

    const titleWrap = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = petitionTitle(petition);
    titleWrap.append(title);

    const typeBadge = document.createElement('span');
    typeBadge.className = 'badge badge-accent';
    typeBadge.textContent = petition.type;
    head.append(titleWrap, typeBadge);

    const meta = document.createElement('dl');
    meta.className = 'admin-petition-meta';
    for (const [label, value] of petitionMetaRows(petition)) {
      const dt = document.createElement('dt');
      dt.textContent = label;
      const dd = document.createElement('dd');
      dd.textContent = value;
      meta.append(dt, dd);
    }

    const actions = document.createElement('div');
    actions.className = 'admin-petition-actions';

    const approveBtn = document.createElement('button');
    approveBtn.type = 'button';
    approveBtn.className = 'btn btn-primary btn-sm';
    approveBtn.textContent = 'Approve';

    const denyBtn = document.createElement('button');
    denyBtn.type = 'button';
    denyBtn.className = 'btn btn-danger btn-sm';
    denyBtn.textContent = 'Deny';

    const rowStatus = document.createElement('p');
    rowStatus.className = 'status-msg row-status';
    rowStatus.setAttribute('role', 'status');
    rowStatus.setAttribute('aria-live', 'polite');

    const handleDecision = async (decision: PetitionDecision) => {
      approveBtn.disabled = true;
      denyBtn.disabled = true;
      showStatus(rowStatus, decisionProgress(decision), 'info');

      const res = await resolveAdminPetition(base, petition.id, decision);
      if (!res.ok) {
        showStatus(rowStatus, res.message, 'error');
        approveBtn.disabled = false;
        denyBtn.disabled = false;
        return;
      }

      card.remove();
      showStatus(status, petitionsStatus(list.children.length), 'success');
    };

    approveBtn.addEventListener('click', () => void handleDecision('approved'));
    denyBtn.addEventListener('click', () => void handleDecision('denied'));

    actions.append(approveBtn, denyBtn);
    card.append(head, meta, actions, rowStatus);
    return card;
  }

  async function load() {
    showStatus(status, 'Loading pending petitions…', 'info');
    const res = await fetchAdminPetitions(base, 'pending');
    if (!res.ok) {
      showStatus(status, res.message, 'error');
      list.replaceChildren();
      return;
    }
    const petitions = res.petitions ?? [];
    list.replaceChildren();
    for (const petition of petitions) list.append(petitionCard(petition));
    showStatus(status, petitionsStatus(petitions.length), 'info');
  }

  return { load };
}
