import { fetchMyActivity, pingVisitActivity } from './accountClient.js';
import { renderActivityView } from './accountActivity.js';
import { initApiKeys } from './accountApiKeys.js';
import { hydrateMyReviews } from './accountReviews.js';
import { hydrateMyStacks } from './accountStacks.js';
import { initAccountViewSwitcher, initialAccountView } from './accountViews.js';
import { hydrateBookmarks, hydrateWatchlistAndAlerts } from './accountWatchlist.js';
import { fetchCurrentUser, performLogout, type MeResponse } from './authLoginUi.js';
import { resetList, type ResourceMap } from './collectionCards.js';
import { fetchMaintainedPlugins, type MaintainedPluginSummary } from './communityCollections.js';
import { mountEditProfileForm } from './editProfileClient.js';
import {
  hydrateMemberReviews,
  hydrateMemberStacks,
  renderMaintainedPluginsGrid,
  renderMemberDevRank,
  renderMemberGitHubAndRoles,
  renderMemberProfileViewModel,
  setSubmittedStat,
} from './memberProfileClient.js';
import { fetchCommunityMembers, type CommunityMemberEntry } from './membersDirectory.js';
import { allows } from './permissionDecisions.js';
import { fetchSavedProfile, resolveProfileViewModel } from './profilePage.js';

export function settingsIdentity(me: Pick<MeResponse, 'handle' | 'did' | 'pdsUrl'>) {
  return {
    handle: me.handle ? `@${me.handle.replace(/^@/, '')}` : '—',
    did: me.did || '—',
    pds: me.pdsUrl || '',
    showPds: Boolean(me.pdsUrl),
  };
}

/** Whether the account is offered Resources & Plugins: a maintainer role or any maintained plugin. */
export function isMaintainerAccount(me: Pick<MeResponse, 'roles'>, plugins: readonly unknown[]): boolean {
  return (Array.isArray(me.roles) && me.roles.includes('maintainer')) || plugins.length > 0;
}

/** The profile subject for another member, from their directory entry when there is one. */
export function viewedMemberSubject(
  did: string,
  record: Pick<CommunityMemberEntry, 'handle' | 'githubLogin' | 'isMaintainer'> | undefined,
): MeResponse {
  const githubLogin = record?.githubLogin ?? null;
  return {
    authenticated: true,
    did,
    handle: record?.handle ?? undefined,
    githubLink: githubLogin ? { githubUserId: '', githubLogin, verifiedAt: '' } : null,
    roles: record?.isMaintainer ? ['maintainer'] : [],
  };
}

export function maintainerResourceHref(base: string, id: string): string {
  return `${base}/profile/plugin/?id=${encodeURIComponent(id)}`;
}

const PLUG_ICON =
  '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/></svg>';

function renderMaintainerResourcesList(section: ParentNode, base: string, plugins: MaintainedPluginSummary[]) {
  const listEl = section.querySelector<HTMLElement>('#maintainer-resources-list');
  const emptyEl = section.querySelector<HTMLElement>('#maintainer-resources-empty');
  if (!listEl || !emptyEl) return;
  if (!resetList(listEl, emptyEl, plugins.length)) return;

  for (const plugin of plugins) {
    const row = document.createElement('a');
    row.className = 'maintainer-resource-row';
    row.href = maintainerResourceHref(base, plugin.id);

    const chit = document.createElement('span');
    chit.className = 'maintainer-resource-chit';
    chit.setAttribute('aria-hidden', 'true');
    chit.innerHTML = PLUG_ICON;

    const title = document.createElement('span');
    title.className = 'maintainer-resource-title';
    title.textContent = plugin.name;

    row.append(chit, title);
    listEl.appendChild(row);
  }
}

export interface ProfilePageElements {
  topBar: HTMLElement | null;
  loading: HTMLElement | null;
  unauthenticated: HTMLElement | null;
  authenticated: HTMLElement | null;
  signInButton: HTMLElement | null;
  /** The account shell: menu, views and the panels `data-account-view` names. */
  accountShell: HTMLElement | null;
  accountNav: HTMLElement | null;
  resourcesNavItem: HTMLElement | null;
  logoutButton: HTMLButtonElement | null;
}

export interface ProfilePageOptions {
  base: string;
  elements: ProfilePageElements;
  /** Catalog pictures keyed by normalized subject URL, for the My Stacks strips. */
  stackImages: Record<string, string>;
  /** Catalog listings keyed by normalized subject URL, for review and activity links. */
  resourceMap: ResourceMap;
  openLoginDialog: () => void;
}

/**
 * Runs /profile/: the signed-out prompt, another member's public profile (`?did=`), or the
 * signed-in account shell with its views, hydrated in order: session, profile data, then views.
 */
export function initProfilePage({ base, elements, stackImages, resourceMap, openLoginDialog }: ProfilePageOptions): Promise<void> {
  const shell: ParentNode = elements.accountShell ?? document.createDocumentFragment();
  const viewPanel = (name: string): ParentNode =>
    shell.querySelector(`[data-account-view="${name}"]`) ?? document.createDocumentFragment();
  const views = {
    resources: viewPanel('resources'),
    settings: viewPanel('settings'),
    stacks: viewPanel('stacks'),
    reviews: viewPanel('reviews'),
    bookmarks: viewPanel('bookmarks'),
    watchlist: viewPanel('watchlist'),
    activity: viewPanel('activity'),
  };

  const setAccountView = initAccountViewSwitcher(shell);

  const logoutButton = elements.logoutButton;
  logoutButton?.addEventListener('click', () => {
    logoutButton.disabled = true;
    let storage: Storage | null = null;
    try {
      storage = localStorage;
    } catch {
      storage = null;
    }
    void performLogout(base, fetch, () => window.location.assign(`${base}/`), storage);
  });

  elements.signInButton?.addEventListener('click', openLoginDialog);

  const renderMaintainerResources = (plugins: MaintainedPluginSummary[]) =>
    renderMaintainerResourcesList(views.resources, base, plugins);

  async function hydrateActivityAndKeys() {
    const refreshKeys = initApiKeys(views.settings, base);
    await pingVisitActivity(base);
    const [activity] = await Promise.all([fetchMyActivity(base), refreshKeys()]);
    renderActivityView(views.activity, activity, resourceMap);
  }

  async function initSelfShell(me: MeResponse, saved: Awaited<ReturnType<typeof fetchSavedProfile>>) {
    if (elements.accountNav) elements.accountNav.hidden = false;
    if (elements.topBar) elements.topBar.hidden = true;
    if (elements.accountShell) elements.accountShell.classList.remove('is-public-only');

    const staffFeedsEl = views.watchlist.querySelector<HTMLElement>('#profile-staff-feeds');
    if (staffFeedsEl) staffFeedsEl.hidden = !allows(me, 'feed:create');
    const staffWebhooksEl = views.watchlist.querySelector<HTMLElement>('#profile-staff-webhooks');
    if (staffWebhooksEl) staffWebhooksEl.hidden = !allows(me, 'webhook:manage');

    const identity = settingsIdentity(me);
    const settingsHandleEl = views.settings.querySelector<HTMLElement>('#settings-handle');
    const settingsDidEl = views.settings.querySelector<HTMLElement>('#settings-did');
    const settingsPdsRow = views.settings.querySelector<HTMLElement>('#settings-pds-row');
    const settingsPdsEl = views.settings.querySelector<HTMLElement>('#settings-pds');
    if (settingsHandleEl) settingsHandleEl.textContent = identity.handle;
    if (settingsDidEl) settingsDidEl.textContent = identity.did;
    if (settingsPdsRow) settingsPdsRow.hidden = !identity.showPds;
    if (settingsPdsEl) settingsPdsEl.textContent = identity.pds;

    setAccountView(initialAccountView(window.location.search), false);

    await mountEditProfileForm({
      base,
      me,
      saved,
      onCancel: () => setAccountView('public'),
      onSaved: async (newSaved) => {
        const refreshedMe = await fetchCurrentUser(base);
        renderMemberGitHubAndRoles(refreshedMe);
        renderMemberDevRank(base, refreshedMe.githubLink?.githubLogin);
        renderMemberProfileViewModel(base, resolveProfileViewModel(refreshedMe, newSaved, null));
        setAccountView('public');
      },
      onGitHubChanged: async (updatedMe) => {
        renderMemberGitHubAndRoles(updatedMe);
        renderMemberDevRank(base, updatedMe.githubLink?.githubLogin);
        const plugins = await fetchMaintainedPlugins(base, updatedMe.githubLink?.githubLogin);
        renderMaintainedPluginsGrid(base, plugins);
        renderMaintainerResources(plugins);
      },
    });
  }

  /** Sets up the signed-in member's own account views, however their profile was reached. */
  async function openOwnAccount(
    me: MeResponse,
    saved: Awaited<ReturnType<typeof fetchSavedProfile>>,
    plugins: MaintainedPluginSummary[],
    ownDid: string,
  ) {
    if (elements.resourcesNavItem) elements.resourcesNavItem.hidden = !isMaintainerAccount(me, plugins);
    renderMaintainerResources(plugins);

    await initSelfShell(me, saved);
    if (!ownDid) return;
    await Promise.all([
      hydrateMyStacks(views.stacks, { base, did: ownDid, stackImages }),
      hydrateMyReviews(views.reviews, { base, did: ownDid, resourceMap }),
      hydrateBookmarks(views.bookmarks, base),
      hydrateWatchlistAndAlerts(views.watchlist, {
        base,
        did: ownDid,
        canManageFeeds: allows(me, 'feed:create'),
        canManageWebhooks: allows(me, 'webhook:manage'),
      }),
      hydrateActivityAndKeys(),
    ]);
  }

  async function hydrateViewedMember(targetDid: string) {
    const [me, saved] = await Promise.all([fetchCurrentUser(base), fetchSavedProfile(base, targetDid)]);
    if (elements.loading) elements.loading.hidden = true;
    if (elements.unauthenticated) elements.unauthenticated.hidden = true;
    if (elements.authenticated) elements.authenticated.hidden = false;

    const isSelf = me.authenticated && me.did === targetDid;
    let subject: MeResponse = me;
    let targetGitHubLogin = isSelf ? me.githubLink?.githubLogin : null;

    if (!isSelf) {
      const members = await fetchCommunityMembers(base);
      const memberRecord = members.find((m) => m.did === targetDid);
      setSubmittedStat(memberRecord?.submittedCount);
      targetGitHubLogin = memberRecord?.githubLogin ?? null;
      subject = viewedMemberSubject(targetDid, memberRecord);
    }

    renderMemberGitHubAndRoles(subject);
    renderMemberDevRank(base, subject.githubLink?.githubLogin);
    renderMemberProfileViewModel(base, resolveProfileViewModel(subject, saved, null));

    const [plugins] = await Promise.all([
      fetchMaintainedPlugins(base, targetGitHubLogin),
      hydrateMemberReviews(base, targetDid),
      hydrateMemberStacks(base, targetDid),
    ]);
    renderMaintainedPluginsGrid(base, plugins);

    if (isSelf) {
      await Promise.all([
        openOwnAccount(me, saved, plugins, targetDid),
        fetchCommunityMembers(base).then((members) => {
          setSubmittedStat(members.find((m) => m.did === targetDid)?.submittedCount);
        }),
      ]);
    }
  }

  async function hydrateOwnProfile() {
    const me = await fetchCurrentUser(base);
    if (elements.loading) elements.loading.hidden = true;

    if (!me.authenticated) {
      if (elements.authenticated) elements.authenticated.hidden = true;
      if (elements.accountNav) elements.accountNav.hidden = true;
      if (elements.topBar) elements.topBar.hidden = false;
      if (elements.accountShell) elements.accountShell.classList.add('is-public-only');
      if (elements.unauthenticated) elements.unauthenticated.hidden = false;
      return;
    }

    if (elements.authenticated) elements.authenticated.hidden = false;
    renderMemberGitHubAndRoles(me);
    renderMemberDevRank(base, me.githubLink?.githubLogin);
    renderMemberProfileViewModel(base, resolveProfileViewModel(me, null, null));

    const ownDid = me.did ?? '';
    const [saved, plugins, members] = await Promise.all([
      fetchSavedProfile(base),
      fetchMaintainedPlugins(base, me.githubLink?.githubLogin),
      fetchCommunityMembers(base),
      ...(ownDid ? [hydrateMemberReviews(base, ownDid), hydrateMemberStacks(base, ownDid)] : []),
    ]);

    const ownMember = ownDid ? members.find((m) => m.did === ownDid) : undefined;
    setSubmittedStat(ownMember?.submittedCount);

    renderMemberProfileViewModel(base, resolveProfileViewModel(me, saved, null));
    renderMaintainedPluginsGrid(base, plugins);
    await openOwnAccount(me, saved, plugins, ownDid);
  }

  const targetDid = new URLSearchParams(window.location.search).get('did')?.trim() ?? '';
  return targetDid ? hydrateViewedMember(targetDid) : hydrateOwnProfile();
}
