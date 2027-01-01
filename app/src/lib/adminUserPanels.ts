import {
  ASSIGNABLE_ROLES,
  fetchAdminUsers,
  mutateAdminModeration,
  mutateAdminOpsScope,
  mutateAdminRole,
  OPS_SCOPES,
  type AdminUserRecord,
} from './adminPermissions.js';
import { showStatus } from './adminStatus.js';

export function userTitle(user: Pick<AdminUserRecord, 'handle' | 'did'>): string {
  return user.handle ? `@${user.handle.replace(/^@/, '')}` : user.did;
}

export function userStatusBadge(user: Pick<AdminUserRecord, 'status'>): { className: string; text: string } {
  const isSuspended = user.status === 'suspended';
  return {
    className: `badge admin-status-badge ${isSuspended ? 'badge-red' : 'badge-green'}`,
    text: isSuspended ? 'suspended' : user.status || 'active',
  };
}

/** The Site Owner line for an unfiltered list; null leaves it as it was while a search filters the list. */
export function siteOwnerLine(users: readonly AdminUserRecord[], query: string): { show: true; text: string } | { show: false } | null {
  if (query.trim()) return null;
  const owners = users.filter((u) => u.roles.includes('owner'));
  return owners.length > 0 ? { show: true, text: `Site Owner: ${owners.map(userTitle).join(', ')}` } : { show: false };
}

export function usersStatus(count: number): string {
  return count === 0 ? 'No matching users found.' : `Showing ${count} user(s).`;
}

export function adminRoleLocked(role: string, viewerIsOwner: boolean): boolean {
  return role === 'admin' && !viewerIsOwner;
}

export function toggled(list: readonly string[], value: string, grant: boolean): string[] {
  return grant ? [...new Set([...list, value])] : list.filter((v) => v !== value);
}

function createUserHeader(user: AdminUserRecord): HTMLElement {
  const head = document.createElement('div');
  head.className = 'admin-user-head';

  const identity = document.createElement('div');
  identity.className = 'admin-user-identity';
  const title = document.createElement('strong');
  title.textContent = userTitle(user);
  identity.append(title);
  if (user.displayName) {
    const display = document.createElement('span');
    display.className = 'muted';
    display.textContent = ` · ${user.displayName}`;
    identity.append(display);
  }
  const didLine = document.createElement('div');
  didLine.className = 'admin-user-did muted';
  didLine.textContent = user.did;

  const statusBadge = document.createElement('span');
  const badge = userStatusBadge(user);
  statusBadge.className = badge.className;
  statusBadge.textContent = badge.text;

  const left = document.createElement('div');
  left.append(identity, didLine);

  const badgesWrap = document.createElement('div');
  badgesWrap.className = 'admin-user-badges';
  if (user.roles.includes('owner')) {
    const ownerBadge = document.createElement('span');
    ownerBadge.className = 'badge badge-accent';
    ownerBadge.textContent = 'Owner';
    badgesWrap.append(ownerBadge);
  }
  badgesWrap.append(statusBadge);

  head.append(left, badgesWrap);
  return head;
}

function userCard(user: AdminUserRecord): { card: HTMLElement; rowStatus: HTMLParagraphElement } {
  const card = document.createElement('article');
  card.className = 'admin-user-card';
  card.dataset.did = user.did;

  const rowStatus = document.createElement('p');
  rowStatus.className = 'row-status status-msg';
  rowStatus.setAttribute('role', 'status');
  rowStatus.setAttribute('aria-live', 'polite');
  return { card, rowStatus };
}

function toggleSection(title: string): { section: HTMLElement; grid: HTMLElement } {
  const section = document.createElement('div');
  section.className = 'admin-toggle-section';
  const heading = document.createElement('h3');
  heading.textContent = title;
  const grid = document.createElement('div');
  grid.className = 'admin-toggle-grid';
  section.append(heading, grid);
  return { section, grid };
}

function toggleChip(input: HTMLInputElement, name: string): HTMLLabelElement {
  const label = document.createElement('label');
  label.className = 'admin-toggle-chip';
  const span = document.createElement('span');
  span.textContent = name;
  label.append(input, span);
  return label;
}

export interface UserPanelElements {
  form: HTMLFormElement;
  input: HTMLInputElement;
  status: HTMLElement;
  list: HTMLElement;
}

export interface UserPanel {
  load(query?: string): Promise<void>;
}

/** Wires Permissions & Roles: the user search, the Site Owner line, and each user's role and ops-scope toggles. */
export function initPermissionsPanel(
  elements: UserPanelElements & { siteOwner: HTMLElement },
  base: string,
  viewerIsOwner: () => boolean,
): UserPanel {
  const { form, input: searchInput, status, list, siteOwner } = elements;

  function render(users: AdminUserRecord[]) {
    const isOwner = viewerIsOwner();
    if (users.length === 0) {
      list.replaceChildren();
      return;
    }
    const cards = users.map((user) => {
      const { card, rowStatus } = userCard(user);

      const roles = toggleSection('Roles');
      for (const role of ASSIGNABLE_ROLES) {
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = user.roles.includes(role);
        input.dataset.role = role;
        const label = toggleChip(input, role);
        if (adminRoleLocked(role, isOwner)) {
          input.disabled = true;
          label.title = 'Only owners can grant or revoke admin.';
          label.classList.add('is-disabled');
        }
        input.addEventListener('change', async () => {
          const grant = input.checked;
          input.disabled = true;
          showStatus(rowStatus, `Updating role ${role}…`, 'info');
          const res = await mutateAdminRole(base, { did: user.did, role, grant });
          input.disabled = adminRoleLocked(role, isOwner);
          if (!res.ok) {
            input.checked = !grant;
            showStatus(rowStatus, res.message, 'error');
            return;
          }
          user.roles = res.data.roles ?? toggled(user.roles, role, grant);
          showStatus(rowStatus, `${grant ? 'Granted' : 'Revoked'} role ${role}.`, 'success');
        });
        roles.grid.append(label);
      }

      const scopes = toggleSection('Ops Scopes');
      for (const scope of OPS_SCOPES) {
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = user.opsScopes.includes(scope);
        input.dataset.scope = scope;
        input.addEventListener('change', async () => {
          const grant = input.checked;
          input.disabled = true;
          showStatus(rowStatus, `Updating scope ${scope}…`, 'info');
          const res = await mutateAdminOpsScope(base, { did: user.did, scope, grant });
          input.disabled = false;
          if (!res.ok) {
            input.checked = !grant;
            showStatus(rowStatus, res.message, 'error');
            return;
          }
          user.opsScopes = res.data.opsScopes ?? toggled(user.opsScopes, scope, grant);
          showStatus(rowStatus, `${grant ? 'Granted' : 'Revoked'} ops scope ${scope}.`, 'success');
        });
        scopes.grid.append(toggleChip(input, scope));
      }

      card.append(createUserHeader(user), roles.section, scopes.section, rowStatus);
      return card;
    });
    list.replaceChildren(...cards);
  }

  async function load(query = '') {
    showStatus(status, 'Loading users…', 'info');
    const res = await fetchAdminUsers(base, query);
    if (!res.ok) {
      showStatus(status, res.message, 'error');
      list.replaceChildren();
      return;
    }
    const users = res.data.users ?? [];
    const ownerLine = siteOwnerLine(users, query);
    if (ownerLine?.show) siteOwner.textContent = ownerLine.text;
    if (ownerLine) siteOwner.hidden = !ownerLine.show;
    render(users);
    showStatus(status, usersStatus(users.length), 'info');
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    void load(searchInput.value);
  });

  return { load };
}

/** Wires Moderation: the user search and each account's suspend or unsuspend control. */
export function initModerationPanel(elements: UserPanelElements, base: string): UserPanel {
  const { form, input: searchInput, status, list } = elements;

  function setStatusBadge(card: HTMLElement, className: string, text: string) {
    const badge = card.querySelector('.admin-status-badge');
    if (badge) {
      badge.className = className;
      badge.textContent = text;
    }
  }

  function render(users: AdminUserRecord[]) {
    if (users.length === 0) {
      list.replaceChildren();
      return;
    }
    const cards = users.map((user) => {
      const { card, rowStatus } = userCard(user);

      const controlsWrap = document.createElement('div');
      controlsWrap.className = 'admin-mod-actions';

      const renderControls = () => {
        controlsWrap.replaceChildren();
        if (user.status === 'suspended') {
          if (user.suspendedReason) {
            const reasonNote = document.createElement('p');
            reasonNote.className = 'muted';
            reasonNote.textContent = `Reason: ${user.suspendedReason}`;
            controlsWrap.append(reasonNote);
          }
          const unsuspendBtn = document.createElement('button');
          unsuspendBtn.type = 'button';
          unsuspendBtn.className = 'btn btn-sm';
          unsuspendBtn.textContent = 'Unsuspend';
          unsuspendBtn.addEventListener('click', async () => {
            unsuspendBtn.disabled = true;
            showStatus(rowStatus, 'Unsuspending account…', 'info');
            const res = await mutateAdminModeration(base, { did: user.did, action: 'unsuspend' });
            unsuspendBtn.disabled = false;
            if (!res.ok) {
              showStatus(rowStatus, res.message, 'error');
              return;
            }
            user.status = res.data.status ?? 'active';
            user.suspendedReason = null;
            setStatusBadge(card, 'badge admin-status-badge badge-green', user.status);
            renderControls();
            showStatus(rowStatus, 'Account unsuspended.', 'success');
          });
          controlsWrap.append(unsuspendBtn);
        } else {
          const reasonInput = document.createElement('input');
          reasonInput.type = 'text';
          reasonInput.placeholder = 'Suspension reason…';
          reasonInput.className = 'admin-mod-reason';
          reasonInput.setAttribute('aria-label', `Suspension reason for ${user.handle ?? user.did}`);

          const suspendBtn = document.createElement('button');
          suspendBtn.type = 'button';
          suspendBtn.className = 'btn btn-sm btn-danger';
          suspendBtn.textContent = 'Suspend';
          suspendBtn.addEventListener('click', async () => {
            const reason = reasonInput.value.trim();
            if (!reason) {
              showStatus(rowStatus, 'Enter a reason before suspending.', 'error');
              reasonInput.focus();
              return;
            }
            suspendBtn.disabled = true;
            reasonInput.disabled = true;
            showStatus(rowStatus, 'Suspending account…', 'info');
            const res = await mutateAdminModeration(base, { did: user.did, action: 'suspend', reason });
            suspendBtn.disabled = false;
            reasonInput.disabled = false;
            if (!res.ok) {
              showStatus(rowStatus, res.message, 'error');
              return;
            }
            user.status = res.data.status ?? 'suspended';
            user.suspendedReason = reason;
            setStatusBadge(card, 'badge admin-status-badge badge-red', user.status);
            renderControls();
            showStatus(rowStatus, 'Account suspended.', 'success');
          });
          controlsWrap.append(reasonInput, suspendBtn);
        }
      };

      renderControls();
      card.append(createUserHeader(user), controlsWrap, rowStatus);
      return card;
    });
    list.replaceChildren(...cards);
  }

  async function load(query = '') {
    showStatus(status, 'Loading users…', 'info');
    const res = await fetchAdminUsers(base, query);
    if (!res.ok) {
      showStatus(status, res.message, 'error');
      list.replaceChildren();
      return;
    }
    const users = res.data.users ?? [];
    render(users);
    showStatus(status, usersStatus(users.length), 'info');
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    void load(searchInput.value);
  });

  return { load };
}
