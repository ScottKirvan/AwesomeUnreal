import { createApiKey, fetchApiKeys, revokeApiKey, type ApiKeyMetadata } from './accountClient.js';
import { badge, bindPendingAction, formatShortDate, resetList } from './collectionCards.js';

export function apiKeyStatus(key: Pick<ApiKeyMetadata, 'revokedAt'>): { text: string; className: string } {
  return key.revokedAt ? { text: 'Revoked', className: 'badge' } : { text: 'Active', className: 'badge badge-green' };
}

export function apiKeyMetaLine(key: Pick<ApiKeyMetadata, 'createdAt' | 'lastUsedAt' | 'revokedAt'>): string {
  const parts = [`Created ${formatShortDate(key.createdAt)}`];
  if (key.lastUsedAt) parts.push(`Last used ${formatShortDate(key.lastUsedAt)}`);
  if (key.revokedAt) parts.push(`Revoked ${formatShortDate(key.revokedAt)}`);
  return parts.join(' · ');
}

export type NewApiKeyRequest = { ok: false; message: string } | { ok: true; label: string };

export function newApiKeyRequest(label: string): NewApiKeyRequest {
  const trimmed = label.trim();
  return trimmed ? { ok: true, label: trimmed } : { ok: false, message: 'Key label is required.' };
}

function showGeneratedSecret(section: ParentNode, secret: string) {
  const banner = section.querySelector<HTMLElement>('#api-key-secret-banner');
  const valueEl = section.querySelector<HTMLElement>('#api-key-secret-value');
  const copyBtn = section.querySelector<HTMLButtonElement>('#api-key-copy-btn');
  if (!banner || !valueEl) return;
  valueEl.textContent = secret;
  banner.hidden = false;
  if (copyBtn) {
    copyBtn.textContent = 'Copy';
    copyBtn.onclick = async () => {
      try {
        await navigator.clipboard.writeText(secret);
        copyBtn.textContent = 'Copied';
      } catch {
        copyBtn.textContent = 'Copy failed';
      }
    };
  }
}

function keyCard(section: ParentNode, base: string, key: ApiKeyMetadata, onRefresh: () => Promise<void>): HTMLElement {
  const card = document.createElement('article');
  card.className = 'card collection-card';

  const head = document.createElement('div');
  head.className = 'collection-card-head';

  const info = document.createElement('div');
  const titleEl = document.createElement('strong');
  titleEl.className = 'collection-title';
  titleEl.textContent = key.label;
  info.appendChild(titleEl);

  const prefixEl = document.createElement('code');
  prefixEl.className = 'mono-value';
  prefixEl.style.marginLeft = '0.5rem';
  prefixEl.textContent = `${key.keyPrefix}…`;
  info.appendChild(prefixEl);

  const status = apiKeyStatus(key);
  const statusBadge = badge(status.text, status.className);
  statusBadge.style.marginLeft = '0.5rem';
  info.appendChild(statusBadge);
  head.appendChild(info);

  if (!key.revokedAt) {
    const actions = document.createElement('div');
    actions.className = 'api-key-actions';

    const reissueBtn = document.createElement('button');
    reissueBtn.type = 'button';
    reissueBtn.className = 'collection-action-btn';
    reissueBtn.textContent = 'Reissue';
    bindPendingAction(
      reissueBtn,
      { label: 'Reissue', pending: 'Reissuing…' },
      () => createApiKey(base, key.label, key.id),
      async (result) => {
        showGeneratedSecret(section, result.secret);
        await onRefresh();
      },
    );
    actions.appendChild(reissueBtn);

    const revokeBtn = document.createElement('button');
    revokeBtn.type = 'button';
    revokeBtn.className = 'collection-delete-btn';
    revokeBtn.textContent = 'Revoke';
    bindPendingAction(revokeBtn, { label: 'Revoke', pending: 'Revoking…' }, () => revokeApiKey(base, key.id), onRefresh);
    actions.appendChild(revokeBtn);

    head.appendChild(actions);
  }

  card.appendChild(head);

  const meta = document.createElement('div');
  meta.className = 'collection-date';
  meta.textContent = apiKeyMetaLine(key);
  card.appendChild(meta);
  return card;
}

const boundForms = new WeakSet<HTMLFormElement>();

/**
 * Wires the API Keys section (`section`: its create form, one-time secret banner, list and
 * empty state) and returns a function that reloads and renders the member's keys.
 */
export function initApiKeys(section: ParentNode, base: string): () => Promise<void> {
  const refreshKeys = async () => {
    const keys = await fetchApiKeys(base);
    const listEl = section.querySelector<HTMLElement>('#api-keys-list');
    const emptyEl = section.querySelector<HTMLElement>('#api-keys-empty');
    if (!listEl || !emptyEl) return;
    if (!resetList(listEl, emptyEl, keys.length)) return;
    for (const key of keys) listEl.appendChild(keyCard(section, base, key, refreshKeys));
  };

  const form = section.querySelector<HTMLFormElement>('#api-key-create-form');
  if (form && !boundForms.has(form)) {
    boundForms.add(form);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const labelInput = form.querySelector<HTMLInputElement>('#api-key-label-input');
      const submitBtn = form.querySelector<HTMLButtonElement>('#api-key-create-btn');
      const statusEl = form.querySelector<HTMLElement>('#api-key-form-status');
      const request = newApiKeyRequest(labelInput?.value ?? '');
      if (!request.ok) {
        if (statusEl) statusEl.textContent = request.message;
        return;
      }
      if (submitBtn) submitBtn.disabled = true;
      if (statusEl) statusEl.textContent = 'Generating…';
      const result = await createApiKey(base, request.label);
      if (submitBtn) submitBtn.disabled = false;
      if (!result.ok) {
        if (statusEl) statusEl.textContent = result.message || result.error || 'Failed to generate API key.';
        return;
      }
      form.reset();
      if (statusEl) statusEl.textContent = 'API key generated.';
      showGeneratedSecret(section, result.secret);
      await refreshKeys();
    });
  }

  return refreshKeys;
}
