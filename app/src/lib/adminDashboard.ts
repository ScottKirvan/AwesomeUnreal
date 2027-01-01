import { hasAdminAccess, hasEditorAccess, hasModAccess, hasPetitionsAccess, hasStaffAccess } from './adminGate.js';
import { initPetitionsPanel } from './adminPetitionsPanel.js';
import { initEditorQueue, type EditorQueueElements } from './adminQueuePanel.js';
import { initModerationPanel, initPermissionsPanel, type UserPanelElements } from './adminUserPanels.js';
import { fetchCurrentUser, type MeUser } from './authLoginUi.js';

export type AdminTab = 'queue' | 'permissions' | 'moderation' | 'petitions';

export type DashboardAccess =
  | { kind: 'signed_out' }
  | { kind: 'not_staff' }
  | { kind: 'staff'; userMeta: string; quickLinks: boolean; tabs: Record<AdminTab, boolean> };

// A signed-out visitor still gets the queue: the admin API's 401 is what offers the sign-in.
export function dashboardAccess(me: MeUser): DashboardAccess {
  if (me.authenticated && !hasStaffAccess(me)) return { kind: 'not_staff' };
  if (!me.authenticated) return { kind: 'signed_out' };
  const rolesText = me.roles?.length ? ` (${me.roles.join(', ')})` : '';
  const editorAccess = hasEditorAccess(me);
  return {
    kind: 'staff',
    userMeta: `Signed in as ${me.handle ? `@${me.handle.replace(/^@/, '')}` : (me.did ?? 'staff')}${rolesText}`,
    quickLinks: editorAccess,
    tabs: {
      queue: editorAccess,
      permissions: hasAdminAccess(me),
      moderation: hasModAccess(me),
      petitions: hasPetitionsAccess(me),
    },
  };
}

export function firstAllowedTab(order: readonly string[], tabs: Record<AdminTab, boolean>): string | undefined {
  return order.find((name) => (tabs as Record<string, boolean>)[name]);
}

export interface AdminPageElements {
  gate: HTMLElement;
  gateMessage: HTMLElement;
  signInButton: HTMLButtonElement;
  dashboard: HTMLElement;
  userMeta: HTMLElement;
  quickLinks: HTMLElement;
  tabButtons: HTMLButtonElement[];
  tabPanels: HTMLElement[];
  queue: EditorQueueElements;
  permissions: UserPanelElements & { siteOwner: HTMLElement };
  moderation: UserPanelElements;
  petitions: { status: HTMLElement; list: HTMLElement };
}

/** Wires /admin/: the panels and tabs, then the permission gate from the session, then the first allowed tab. */
export function initAdminPage(options: { base: string; elements: AdminPageElements; openLoginDialog: () => void }): Promise<void> {
  const { base, elements, openLoginDialog } = options;
  const { gate, gateMessage, signInButton, dashboard, userMeta, quickLinks, tabButtons, tabPanels } = elements;
  let currentUser: MeUser | null = null;

  const queue = initEditorQueue(elements.queue, openLoginDialog);
  const permissions = initPermissionsPanel(elements.permissions, base, () => Boolean(currentUser?.roles?.includes('owner')));
  const moderation = initModerationPanel(elements.moderation, base);
  const petitions = initPetitionsPanel(elements.petitions, base);

  const loaders: Record<AdminTab, () => Promise<void>> = {
    queue: () => queue.load(),
    permissions: () => permissions.load(elements.permissions.input.value),
    moderation: () => moderation.load(elements.moderation.input.value),
    petitions: () => petitions.load(),
  };
  const opened = new Set<string>();

  function activateTab(tabName: string) {
    for (const btn of tabButtons) {
      const active = btn.dataset.adminTab === tabName;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    }
    for (const panel of tabPanels) {
      panel.hidden = panel.dataset.adminPanel !== tabName;
    }
    const load = loaders[tabName as AdminTab];
    if (load && !opened.has(tabName)) {
      opened.add(tabName);
      void load();
    }
  }

  tabButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const name = btn.dataset.adminTab;
      if (name && !btn.hidden) activateTab(name);
    });
  });
  signInButton.addEventListener('click', openLoginDialog);

  return fetchCurrentUser(base).then((me) => {
    currentUser = me;
    const access = dashboardAccess(me);
    if (access.kind === 'not_staff') {
      gateMessage.textContent = 'This page requires Staff, Editor, Mod, or Admin permissions.';
      return;
    }

    gate.hidden = true;
    dashboard.hidden = false;

    if (access.kind === 'signed_out') {
      quickLinks.hidden = true;
      for (const btn of tabButtons) btn.hidden = true;
      activateTab('queue');
      return;
    }

    userMeta.textContent = access.userMeta;
    quickLinks.hidden = !access.quickLinks;
    for (const btn of tabButtons) btn.hidden = !(access.tabs as Record<string, boolean>)[btn.dataset.adminTab ?? ''];

    const firstVisible = firstAllowedTab(
      tabButtons.map((btn) => btn.dataset.adminTab ?? ''),
      access.tabs,
    );
    if (firstVisible) activateTab(firstVisible);
  });
}
