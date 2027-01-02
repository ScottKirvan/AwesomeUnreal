import {
  createDiscordWebhook,
  createFeed,
  deleteDiscordWebhook,
  deleteFeed,
  fetchDiscordWebhooks,
  fetchFeeds,
  fetchMyWatches,
  fetchWatchlistWithNotifications,
  unwatchResource,
  type CommunityFeedItem,
  type DiscordWebhookItem,
  type WatchItem,
  type WatchNotificationItem,
} from './communityCollections.js';
import { badge, bindPendingAction, createSubjectLink, formatShortDate, resetList } from './collectionCards.js';
import { ueVersionsLabel } from './ueVersionLabel.js';

export const ALL_WATCHED_RESOURCES = 'All Watched Resources';

export function notificationBadgeText(kind: WatchNotificationItem['kind']): string {
  return kind === 'release' ? 'Release' : kind === 'review' ? 'Review' : 'Update';
}

export function notificationHref(
  base: string,
  item: Pick<WatchNotificationItem, 'url' | 'resourceId' | 'subjectUrl'>,
): string {
  return item.url || (item.resourceId ? `${base}/resources/${item.resourceId}/` : item.subjectUrl);
}

export function opensInNewTab(href: string, pageOrigin: string): boolean {
  return new URL(href, pageOrigin).origin !== pageOrigin;
}

export interface BadgeSpec {
  text: string;
  className: string;
}

export function feedQueryBadges(feed: Pick<CommunityFeedItem, 'query'>): BadgeSpec[] {
  const badges: BadgeSpec[] = [];
  if (feed.query?.q) badges.push({ text: `q: ${feed.query.q}`, className: 'collection-badge' });
  if (Array.isArray(feed.query?.ueVersions) && feed.query.ueVersions.length > 0) {
    badges.push({ text: ueVersionsLabel(feed.query.ueVersions), className: 'collection-badge collection-badge-green' });
  }
  return badges;
}

export function webhookSourceLabel(
  webhook: Pick<DiscordWebhookItem, 'feedAtUri'>,
  feedsByUri: Map<string, Pick<CommunityFeedItem, 'name'>>,
): string {
  if (!webhook.feedAtUri) return ALL_WATCHED_RESOURCES;
  const linked = feedsByUri.get(webhook.feedAtUri);
  return linked ? `Feed: ${linked.name}` : `Feed: ${webhook.feedAtUri}`;
}

export interface NewFeedFields {
  name: string;
  query: string;
  ueVersions: string;
}

export type NewFeedRequest =
  | { ok: false; message: string }
  | { ok: true; input: Parameters<typeof createFeed>[1] };

export function newFeedRequest(fields: NewFeedFields): NewFeedRequest {
  const name = fields.name.trim();
  const q = fields.query.trim();
  const ueVersions = fields.ueVersions
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
  if (!name) return { ok: false, message: 'Feed name is required.' };
  return {
    ok: true,
    input: {
      name,
      query: {
        ...(q ? { q } : {}),
        ...(ueVersions.length > 0 ? { ueVersions } : {}),
      },
    },
  };
}

export type NewWebhookRequest =
  | { ok: false; message: string }
  | { ok: true; input: Parameters<typeof createDiscordWebhook>[1] };

export function newWebhookRequest(fields: { webhookUrl: string; feedAtUri: string }): NewWebhookRequest {
  const webhookUrl = fields.webhookUrl.trim();
  if (!webhookUrl) return { ok: false, message: 'Discord webhook URL is required.' };
  return { ok: true, input: { webhookUrl, feedAtUri: fields.feedAtUri.trim() || null } };
}

interface WatchCardLabels {
  button: string;
  datePrefix: string;
}

function renderWatchCards(
  base: string,
  listEl: HTMLElement | null,
  emptyEl: HTMLElement | null,
  watches: WatchItem[],
  onRefresh: () => Promise<void>,
  labels: WatchCardLabels,
) {
  if (!listEl || !emptyEl) return;
  if (!resetList(listEl, emptyEl, watches.length)) return;

  for (const watch of watches) {
    const card = document.createElement('article');
    card.className = 'card collection-card';

    const head = document.createElement('div');
    head.className = 'collection-card-head';
    head.appendChild(createSubjectLink(watch.subjectUrl));

    const unwatchBtn = document.createElement('button');
    unwatchBtn.type = 'button';
    unwatchBtn.className = 'collection-delete-btn';
    unwatchBtn.textContent = labels.button;
    bindPendingAction(
      unwatchBtn,
      { label: labels.button, pending: 'Removing…' },
      () => unwatchResource(base, watch.subjectUrl),
      onRefresh,
    );
    head.appendChild(unwatchBtn);
    card.appendChild(head);

    const dateStr = formatShortDate(watch.createdAt);
    if (dateStr) {
      const meta = document.createElement('div');
      meta.className = 'collection-date';
      meta.textContent = `${labels.datePrefix} ${dateStr}`;
      card.appendChild(meta);
    }

    listEl.appendChild(card);
  }
}

/** Fills the Bookmarks view (`section`: its list and empty state) with the member's watches. */
export async function hydrateBookmarks(section: ParentNode, base: string): Promise<void> {
  const refreshBookmarks = async () => {
    const watches = await fetchMyWatches(base);
    renderWatchCards(
      base,
      section.querySelector<HTMLElement>('#profile-bookmarks-list'),
      section.querySelector<HTMLElement>('#profile-bookmarks-empty'),
      watches,
      refreshBookmarks,
      { button: 'Remove', datePrefix: 'Bookmarked' },
    );
  };
  await refreshBookmarks();
}

function renderNotifications(section: ParentNode, base: string, notifications: WatchNotificationItem[]) {
  const listEl = section.querySelector<HTMLElement>('#profile-watch-notifications-list');
  const emptyEl = section.querySelector<HTMLElement>('#profile-watch-notifications-empty');
  if (!listEl || !emptyEl) return;
  if (!resetList(listEl, emptyEl, notifications.length)) return;

  for (const item of notifications) {
    const card = document.createElement('article');
    card.className = 'card collection-card';

    const head = document.createElement('div');
    head.className = 'collection-card-head';

    const titleWrap = document.createElement('div');
    titleWrap.appendChild(badge(notificationBadgeText(item.kind), 'badge'));

    const link = document.createElement('a');
    link.href = notificationHref(base, item);
    if (opensInNewTab(link.href, window.location.origin)) {
      link.target = '_blank';
      link.rel = 'noopener';
    }
    link.className = 'collection-title';
    link.style.marginLeft = '0.5rem';
    link.textContent = item.title;
    titleWrap.appendChild(link);
    head.appendChild(titleWrap);

    const dateStr = formatShortDate(item.timestamp);
    if (dateStr) {
      const timeEl = document.createElement('span');
      timeEl.className = 'collection-date';
      timeEl.textContent = dateStr;
      head.appendChild(timeEl);
    }

    card.appendChild(head);

    if (item.detail) {
      const detailEl = document.createElement('p');
      detailEl.className = 'collection-desc';
      detailEl.textContent = item.detail;
      card.appendChild(detailEl);
    }

    listEl.appendChild(card);
  }
}

function updateWebhookFeedOptions(section: ParentNode, feeds: CommunityFeedItem[]) {
  const select = section.querySelector<HTMLSelectElement>('#webhook-feed-select');
  if (!select) return;
  const prevValue = select.value;
  select.replaceChildren();
  const defaultOpt = document.createElement('option');
  defaultOpt.value = '';
  defaultOpt.textContent = ALL_WATCHED_RESOURCES;
  select.appendChild(defaultOpt);

  for (const feed of feeds) {
    const opt = document.createElement('option');
    opt.value = feed.atUri;
    opt.textContent = feed.name;
    select.appendChild(opt);
  }
  if (prevValue && feeds.some((f) => f.atUri === prevValue)) {
    select.value = prevValue;
  }
}

function deleteButton(onClick: () => Promise<{ ok: boolean }>, onRefresh: () => Promise<void>): HTMLButtonElement {
  const delBtn = document.createElement('button');
  delBtn.type = 'button';
  delBtn.className = 'collection-delete-btn';
  delBtn.textContent = 'Delete';
  bindPendingAction(delBtn, { label: 'Delete', pending: 'Deleting…' }, onClick, onRefresh);
  return delBtn;
}

function renderFeeds(section: ParentNode, base: string, feeds: CommunityFeedItem[], onRefresh: () => Promise<void>) {
  const listEl = section.querySelector<HTMLElement>('#profile-feeds-list');
  const emptyEl = section.querySelector<HTMLElement>('#profile-feeds-empty');
  updateWebhookFeedOptions(section, feeds);
  if (!listEl || !emptyEl) return;
  if (!resetList(listEl, emptyEl, feeds.length)) return;

  for (const feed of feeds) {
    const card = document.createElement('article');
    card.className = 'card collection-card';

    const head = document.createElement('div');
    head.className = 'collection-card-head';

    const title = document.createElement('strong');
    title.className = 'collection-card-title';
    title.textContent = feed.name;
    head.appendChild(title);
    head.appendChild(deleteButton(() => deleteFeed(base, feed.atUri), onRefresh));
    card.appendChild(head);

    const badges = feedQueryBadges(feed);
    if (badges.length > 0) {
      const meta = document.createElement('div');
      meta.className = 'collection-card-meta';
      for (const spec of badges) meta.appendChild(badge(spec.text, spec.className));
      card.appendChild(meta);
    }

    listEl.appendChild(card);
  }
}

function renderWebhooks(
  section: ParentNode,
  base: string,
  webhooks: DiscordWebhookItem[],
  feedsByUri: Map<string, CommunityFeedItem>,
  onRefresh: () => Promise<void>,
) {
  const listEl = section.querySelector<HTMLElement>('#profile-webhooks-list');
  const emptyEl = section.querySelector<HTMLElement>('#profile-webhooks-empty');
  if (!listEl || !emptyEl) return;
  if (!resetList(listEl, emptyEl, webhooks.length)) return;

  for (const wh of webhooks) {
    const card = document.createElement('article');
    card.className = 'card collection-card';

    const head = document.createElement('div');
    head.className = 'collection-card-head';

    const urlEl = document.createElement('code');
    urlEl.className = 'mono-value';
    urlEl.textContent = wh.maskedUrl;
    head.appendChild(urlEl);
    head.appendChild(deleteButton(() => deleteDiscordWebhook(base, wh.id), onRefresh));
    card.appendChild(head);

    const meta = document.createElement('div');
    meta.className = 'collection-card-meta';
    meta.appendChild(badge(webhookSourceLabel(wh, feedsByUri)));
    card.appendChild(meta);

    listEl.appendChild(card);
  }
}

interface FormStatusParts {
  submitBtn: HTMLButtonElement | null;
  statusEl: HTMLElement | null;
}

const boundForms = new WeakSet<HTMLFormElement>();

function bindAlertForm<Input>(
  form: HTMLFormElement | null,
  parts: () => FormStatusParts,
  read: () => { ok: false; message: string } | { ok: true; input: Input },
  pendingText: string,
  send: (input: Input) => Promise<{ ok: true } | { ok: false; error: string; message?: string }>,
  failedText: string,
  doneText: string,
  onDone: () => Promise<void>,
) {
  if (!form || boundForms.has(form)) return;
  boundForms.add(form);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const { submitBtn, statusEl } = parts();
    const request = read();
    if (!request.ok) {
      if (statusEl) statusEl.textContent = request.message;
      return;
    }

    if (submitBtn) submitBtn.disabled = true;
    if (statusEl) statusEl.textContent = pendingText;

    const result = await send(request.input);

    if (submitBtn) submitBtn.disabled = false;
    if (!result.ok) {
      if (statusEl) statusEl.textContent = result.message || result.error || failedText;
      return;
    }

    form.reset();
    if (statusEl) statusEl.textContent = doneText;
    await onDone();
  });
}

export interface WatchlistOptions {
  base: string;
  did: string;
  /** Whether the Saved Feeds (staff) section is filled and wired. */
  canManageFeeds: boolean;
  /** Whether the Discord Webhooks (staff) section is filled and wired. */
  canManageWebhooks: boolean;
}

/**
 * Fills the Watchlist view (`section`): notifications and watches, and for staff the saved
 * feeds and Discord webhooks with their forms.
 */
export async function hydrateWatchlistAndAlerts(
  section: ParentNode,
  { base, did, canManageFeeds, canManageWebhooks }: WatchlistOptions,
): Promise<void> {
  if (!did) return;

  const refreshAll = async () => {
    const [{ watches, notifications }, feeds, webhooks] = await Promise.all([
      fetchWatchlistWithNotifications(base),
      canManageFeeds ? fetchFeeds(base, did) : Promise.resolve([] as CommunityFeedItem[]),
      canManageWebhooks ? fetchDiscordWebhooks(base) : Promise.resolve([] as DiscordWebhookItem[]),
    ]);
    renderNotifications(section, base, notifications);
    renderWatchCards(
      base,
      section.querySelector<HTMLElement>('#profile-watches-list'),
      section.querySelector<HTMLElement>('#profile-watches-empty'),
      watches,
      refreshAll,
      { button: 'Unwatch', datePrefix: 'Watched' },
    );
    if (canManageFeeds) renderFeeds(section, base, feeds, refreshAll);
    if (canManageWebhooks) renderWebhooks(section, base, webhooks, new Map(feeds.map((f) => [f.atUri, f])), refreshAll);
  };

  const input = (id: string) => section.querySelector<HTMLInputElement>(id);
  if (canManageFeeds) {
    bindAlertForm(
      section.querySelector<HTMLFormElement>('#new-feed-form'),
      () => ({
        submitBtn: section.querySelector<HTMLButtonElement>('#feed-submit-btn'),
        statusEl: section.querySelector<HTMLElement>('#feed-form-status'),
      }),
      () =>
        newFeedRequest({
          name: input('#feed-name-input')?.value ?? '',
          query: input('#feed-query-input')?.value ?? '',
          ueVersions: input('#feed-ue-input')?.value ?? '',
        }),
      'Saving feed…',
      (feedInput) => createFeed(base, feedInput),
      'Failed to save feed.',
      'Saved feed created!',
      refreshAll,
    );
  }
  if (canManageWebhooks) {
    bindAlertForm(
      section.querySelector<HTMLFormElement>('#new-webhook-form'),
      () => ({
        submitBtn: section.querySelector<HTMLButtonElement>('#webhook-submit-btn'),
        statusEl: section.querySelector<HTMLElement>('#webhook-form-status'),
      }),
      () =>
        newWebhookRequest({
          webhookUrl: input('#webhook-url-input')?.value ?? '',
          feedAtUri: section.querySelector<HTMLSelectElement>('#webhook-feed-select')?.value ?? '',
        }),
      'Adding webhook…',
      (webhookInput) => createDiscordWebhook(base, webhookInput),
      'Failed to add webhook.',
      'Discord webhook added!',
      refreshAll,
    );
  }

  await refreshAll();
}
