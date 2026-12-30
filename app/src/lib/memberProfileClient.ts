import { normalizeBase, type MeResponse } from './authLoginUi.js';
import {
  createStack,
  deleteStack,
  fetchMaintainedPlugins,
  fetchStacks,
  type CommunityStackItem,
  type MaintainedPluginSummary,
} from './communityCollections.js';
import { fetchCommunityMembers } from './membersDirectory.js';
import {
  fetchSavedProfile,
  resolveProfileViewModel,
  type ProfileViewModel,
  type SavedProfileData,
} from './profilePage.js';
import { sortUeVersionsDesc } from './sort.js';

export interface CommunityReviewItem {
  atUri: string;
  authorDid: string;
  subjectUrl: string;
  title?: string | null;
  rating?: number | null;
  body: string;
  ueVersion?: string | null;
  createdAt: string;
}

function setText(id: string, value: string) {
  const el = document.getElementById(id);
  if (el) el.textContent = value;
}

function formatShortDate(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { dateStyle: 'medium' });
}

function createSubjectLink(url: string): HTMLAnchorElement {
  const a = document.createElement('a');
  a.className = 'collection-link';
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener';
  a.textContent = url.replace(/^https?:\/\//i, '');
  return a;
}

function updateEmptyPublicCard() {
  const emptyCard = document.getElementById('mpv-empty-public-card');
  if (!emptyCard) return;
  const maintainedVisible = !document.getElementById('mpv-maintained-section')?.hidden;
  const contributedVisible = Boolean(document.getElementById('mpv-contributed-section'));
  const reviewsVisible = !document.getElementById('mpv-reviews-section')?.hidden;
  const stacksVisible = !document.getElementById('mpv-stacks-section')?.hidden;
  emptyCard.hidden = maintainedVisible || contributedVisible || reviewsVisible || stacksVisible;
}

/**
 * Applies a resolved ATProto/profile view model to the shared MemberProfileView DOM.
 */
export function renderMemberProfileViewModel(
  base: string,
  model: ProfileViewModel,
  options: { preserveExistingOwnerHeader?: boolean } = {},
) {
  const preserveOwner = Boolean(options.preserveExistingOwnerHeader);
  const nameEl = document.getElementById('mpv-display-name');
  if (nameEl && (!preserveOwner || model.displayName)) {
    nameEl.textContent = model.displayName;
  }

  const handleEl = document.getElementById('mpv-handle');
  if (handleEl && !preserveOwner) {
    handleEl.textContent = model.handle || model.did;
  }

  const didPill = document.getElementById('mpv-did-pill');
  if (didPill) {
    didPill.textContent = model.did;
    didPill.hidden = !model.did;
  }

  const pdsPill = document.getElementById('mpv-pds-pill');
  if (pdsPill) {
    pdsPill.textContent = model.pdsUrl;
    pdsPill.hidden = !model.pdsUrl;
  }

  const bioEl = document.getElementById('mpv-bio');
  if (bioEl && model.bio) {
    bioEl.textContent = model.bio;
    bioEl.hidden = false;
  } else if (bioEl && !preserveOwner) {
    bioEl.textContent = '';
    bioEl.hidden = true;
  }

  const heroBanner = document.getElementById('mpv-hero-banner');
  if (heroBanner && model.bannerUrl) {
    heroBanner.style.backgroundImage = `linear-gradient(180deg, rgba(15, 17, 23, 0.25) 0%, rgba(15, 17, 23, 0.85) 100%), url("${model.bannerUrl.replace(/"/g, '%22')}")`;
  }

  const avatarImg = document.getElementById('mpv-avatar-img') as HTMLImageElement | null;
  const avatarFallback = document.getElementById('mpv-avatar-fallback');
  if (avatarFallback) avatarFallback.textContent = model.initials;
  if (avatarImg && model.avatarUrl) {
    avatarImg.src = model.avatarUrl;
    avatarImg.alt = `${model.displayName} avatar`;
    avatarImg.hidden = false;
    if (avatarFallback) avatarFallback.hidden = true;
    avatarImg.onerror = () => {
      avatarImg.hidden = true;
      if (avatarFallback) avatarFallback.hidden = false;
    };
  } else if (!preserveOwner && avatarImg && avatarFallback) {
    avatarImg.hidden = true;
    avatarFallback.hidden = false;
  }

  // Identity card
  const identityCard = document.getElementById('mpv-identity-card');
  if (identityCard) {
    identityCard.hidden = !model.did;
  }
  setText('mpv-sidebar-handle', model.handle || '—');
  setText('mpv-sidebar-did', model.did || '—');
  const pdsRow = document.getElementById('mpv-sidebar-pds-row');
  if (pdsRow) pdsRow.hidden = !model.pdsUrl;
  setText('mpv-sidebar-pds', model.pdsUrl);

  // Social pills (append custom links without clobbering server-rendered GitHub/sponsor pills)
  const socialPills = document.getElementById('mpv-social-pills');
  if (socialPills) {
    socialPills.querySelectorAll('[data-mpv-dynamic-link]').forEach((el) => el.remove());
    for (const link of model.links) {
      const a = document.createElement('a');
      a.className = 'social-pill';
      a.href = link.url;
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = link.label || link.platform || link.url;
      a.setAttribute('data-mpv-dynamic-link', 'true');
      socialPills.appendChild(a);
    }
  }

  // Tech stack chips
  const techCard = document.getElementById('mpv-tech-card');
  const ueGroup = document.getElementById('mpv-ue-group');
  const ueChips = document.getElementById('mpv-ue-chips');
  if (ueChips && model.ueVersions.length > 0) {
    const existing = new Set(
      Array.from(ueChips.querySelectorAll('a')).map((a) => a.textContent?.trim() ?? ''),
    );
    for (const v of model.ueVersions) {
      if (existing.has(v)) continue;
      const a = document.createElement('a');
      a.href = `${normalizeBase(base)}/?ue=${encodeURIComponent(v)}`;
      a.className = 'chip chip-teal';
      a.textContent = v;
      ueChips.appendChild(a);
    }
    if (ueGroup) ueGroup.hidden = false;
  }

  const platformsGroup = document.getElementById('mpv-platforms-group');
  const platformChips = document.getElementById('mpv-platform-chips');
  if (platformChips) {
    platformChips.replaceChildren();
    for (const p of model.platforms) {
      const span = document.createElement('span');
      span.className = 'chip';
      span.textContent = p;
      platformChips.appendChild(span);
    }
    if (platformsGroup) platformsGroup.hidden = model.platforms.length === 0;
  }

  if (techCard) {
    const hasUe = ueGroup ? !ueGroup.hidden : false;
    const hasPlatforms = platformsGroup ? !platformsGroup.hidden : false;
    const topicsGroup = document.getElementById('mpv-topics-group');
    const hasTopics = topicsGroup ? !topicsGroup.hidden : false;
    techCard.hidden = !(hasUe || hasPlatforms || hasTopics);
  }
}

export function renderMemberGitHubAndRoles(me: Pick<MeResponse, 'githubLink' | 'roles'>) {
  const githubPill = document.getElementById('mpv-github-pill') as HTMLAnchorElement | null;
  const maintainerBadge = document.getElementById('mpv-maintainer-badge');
  const login = me.githubLink?.githubLogin?.trim();
  if (githubPill) {
    if (login) {
      githubPill.textContent = `GitHub @${login}`;
      githubPill.href = `https://github.com/${encodeURIComponent(login)}`;
      githubPill.hidden = false;
    } else if (!githubPill.getAttribute('href')) {
      githubPill.hidden = true;
    }
  }
  if (maintainerBadge && Array.isArray(me.roles) && me.roles.includes('maintainer')) {
    maintainerBadge.hidden = false;
  }
}

/**
 * Renders maintained catalog plugins into the shared `.plugins-grid` matching `members/[owner].astro`.
 */
export function renderMaintainedPluginsGrid(base: string, plugins: MaintainedPluginSummary[]) {
  const prefix = normalizeBase(base);
  const section = document.getElementById('mpv-maintained-section');
  const grid = document.getElementById('mpv-plugins-grid');
  setText('mpv-stat-maintained', String(plugins.length));

  const totalStars = plugins.reduce((sum, p) => sum + (p.githubStars ?? 0), 0);
  const totalForks = plugins.reduce((sum, p) => sum + (p.githubForks ?? 0), 0);
  setText('mpv-stat-stars', `★ ${totalStars.toLocaleString()}`);
  setText('mpv-stat-forks', totalForks.toLocaleString());
  const starsRow = document.getElementById('mpv-stat-stars-row');
  const forksRow = document.getElementById('mpv-stat-forks-row');
  if (starsRow) starsRow.hidden = plugins.length === 0;
  if (forksRow) forksRow.hidden = plugins.length === 0;

  if (!section || !grid) return;
  if (plugins.length === 0) {
    section.hidden = true;
    updateEmptyPublicCard();
    return;
  }

  section.hidden = false;
  grid.replaceChildren();

  for (const r of plugins) {
    const card = document.createElement('article');
    card.className = 'card';

    const header = document.createElement('div');
    header.className = 'card-header';

    const top = document.createElement('div');
    top.className = 'card-top';

    const titleLink = document.createElement('a');
    titleLink.className = 'card-title';
    titleLink.href = `${prefix}/resources/${encodeURIComponent(r.id)}/`;
    titleLink.textContent = r.name;
    top.appendChild(titleLink);

    if (r.sourceType === 'github' || r.githubStars > 0) {
      const starsBadge = document.createElement('span');
      starsBadge.className = 'badge';
      starsBadge.title = 'GitHub Stars';
      starsBadge.textContent = `★ ${r.githubStars.toLocaleString()}`;
      top.appendChild(starsBadge);
    }
    header.appendChild(top);

    const dateStr = formatShortDate(r.lastPushedAt ?? '');
    if (r.latestReleaseTag || dateStr) {
      const subline = document.createElement('div');
      subline.className = 'card-subline';
      const parts: string[] = [];
      if (r.latestReleaseTag) parts.push(`Version ${r.latestReleaseTag}`);
      if (dateStr) parts.push(dateStr);
      subline.textContent = parts.join(' · ');
      header.appendChild(subline);
    }
    card.appendChild(header);

    const thumbLink = document.createElement('a');
    thumbLink.className = 'card-thumb-link';
    thumbLink.href = `${prefix}/resources/${encodeURIComponent(r.id)}/`;
    thumbLink.tabIndex = -1;

    if (r.isArchived) {
      const ribbon = document.createElement('span');
      ribbon.className = 'archived-ribbon';
      ribbon.setAttribute('aria-hidden', 'true');
      ribbon.textContent = 'ARCHIVED';
      thumbLink.appendChild(ribbon);
    }

    const placeholder = document.createElement('div');
    placeholder.className = 'card-thumb card-thumb-placeholder';
    placeholder.setAttribute('aria-hidden', 'true');
    const bannerGrid = document.createElement('div');
    bannerGrid.className = 'banner-grid';
    const bannerGlow = document.createElement('div');
    bannerGlow.className = 'banner-glow';
    placeholder.append(bannerGrid, bannerGlow);

    if (r.imageUrl) {
      const img = document.createElement('img');
      img.src = r.imageUrl;
      img.alt = '';
      img.className = 'card-thumb';
      img.loading = 'lazy';
      img.decoding = 'async';
      placeholder.hidden = true;
      img.onerror = () => {
        img.hidden = true;
        placeholder.hidden = false;
      };
      thumbLink.append(img, placeholder);
    } else {
      thumbLink.appendChild(placeholder);
    }
    card.appendChild(thumbLink);

    const desc = document.createElement('p');
    desc.className = 'card-desc';
    desc.textContent = r.description || 'No description provided.';
    card.appendChild(desc);

    const badges = document.createElement('div');
    badges.className = 'card-badges';

    if (r.category) {
      const catLink = document.createElement('a');
      catLink.className = 'badge badge-accent badge-link';
      catLink.href = `${prefix}/?category=${encodeURIComponent(r.categorySlug || r.category)}`;
      catLink.textContent = r.category;
      badges.appendChild(catLink);
    }

    for (const v of sortUeVersionsDesc(r.ueVersions)) {
      const ueLink = document.createElement('a');
      ueLink.className = 'badge badge-green badge-link';
      ueLink.href = `${prefix}/?ue=${encodeURIComponent(v)}`;
      ueLink.textContent = v;
      badges.appendChild(ueLink);
    }

    if (r.moduleType && r.moduleType !== 'unknown') {
      const modLink = document.createElement('a');
      modLink.className = 'badge badge-link';
      modLink.href = `${prefix}/?moduleType=${encodeURIComponent(r.moduleType)}`;
      modLink.textContent = r.moduleType;
      badges.appendChild(modLink);
    }

    if (r.license) {
      const licLink = document.createElement('a');
      licLink.className = 'badge badge-link';
      licLink.href = `${prefix}/?license=${encodeURIComponent(r.license)}`;
      licLink.textContent = r.license;
      badges.appendChild(licLink);
    }

    if (r.isArchived) {
      const archBadge = document.createElement('span');
      archBadge.className = 'badge badge-red';
      archBadge.textContent = 'Archived';
      badges.appendChild(archBadge);
    }

    card.appendChild(badges);
    grid.appendChild(card);
  }

  // Merge topics into Tech Stack & Focus
  const topicsGroup = document.getElementById('mpv-topics-group');
  const topicChips = document.getElementById('mpv-topic-chips');
  const allTopics = Array.from(new Set(plugins.flatMap((p) => p.topics ?? []))).slice(0, 12);
  if (topicChips && allTopics.length > 0) {
    topicChips.replaceChildren();
    for (const t of allTopics) {
      const a = document.createElement('a');
      a.href = `${prefix}/?q=${encodeURIComponent(t)}`;
      a.className = 'chip';
      a.textContent = t;
      topicChips.appendChild(a);
    }
    if (topicsGroup) topicsGroup.hidden = false;
    const techCard = document.getElementById('mpv-tech-card');
    if (techCard) techCard.hidden = false;
  }

  updateEmptyPublicCard();
}

export async function hydrateMemberReviews(base: string, targetDid: string) {
  const section = document.getElementById('mpv-reviews-section');
  const listEl = document.getElementById('mpv-reviews-list');
  if (!targetDid) {
    setText('mpv-stat-reviews', '0');
    if (section) section.hidden = true;
    updateEmptyPublicCard();
    return;
  }

  try {
    const res = await fetch(`${normalizeBase(base)}/api/reviews?authorDid=${encodeURIComponent(targetDid)}`, {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    const data = res.ok ? ((await res.json()) as { reviews?: unknown }) : null;
    const reviews = Array.isArray(data?.reviews) ? (data.reviews as CommunityReviewItem[]) : [];

    setText('mpv-stat-reviews', String(reviews.length));
    if (!section || !listEl) return;
    listEl.replaceChildren();
    if (reviews.length === 0) {
      section.hidden = true;
      updateEmptyPublicCard();
      return;
    }

    section.hidden = false;
    for (const rev of reviews) {
      const card = document.createElement('article');
      card.className = 'card collection-card';

      const head = document.createElement('div');
      head.className = 'collection-card-head';

      const titleGroup = document.createElement('div');
      titleGroup.className = 'collection-card-title-group';
      if (typeof rev.rating === 'number' && rev.rating >= 1 && rev.rating <= 5) {
        const stars = document.createElement('span');
        stars.className = 'collection-stars';
        const n = Math.round(rev.rating);
        stars.textContent = '★'.repeat(n) + '☆'.repeat(5 - n);
        titleGroup.appendChild(stars);
      }
      const title = document.createElement('strong');
      title.className = 'collection-card-title';
      title.textContent = rev.title?.trim() || 'Community Review';
      titleGroup.appendChild(title);
      head.appendChild(titleGroup);

      const dateStr = formatShortDate(rev.createdAt);
      if (dateStr) {
        const dateEl = document.createElement('span');
        dateEl.className = 'collection-date';
        dateEl.textContent = dateStr;
        head.appendChild(dateEl);
      }

      const body = document.createElement('p');
      body.className = 'collection-body';
      body.textContent = rev.body;

      const meta = document.createElement('div');
      meta.className = 'collection-meta';
      meta.appendChild(createSubjectLink(rev.subjectUrl));
      if (rev.ueVersion) {
        const badge = document.createElement('span');
        badge.className = 'collection-badge';
        badge.textContent = `UE ${rev.ueVersion}`;
        meta.appendChild(badge);
      }

      card.append(head, body, meta);
      listEl.appendChild(card);
    }
    updateEmptyPublicCard();
  } catch {
    setText('mpv-stat-reviews', '0');
  }
}

export async function hydrateMemberStacks(base: string, targetDid: string, isSelf: boolean) {
  const section = document.getElementById('mpv-stacks-section');
  const listEl = document.getElementById('mpv-stacks-list');
  const formEl = document.getElementById('mpv-new-stack-form') as HTMLFormElement | null;
  if (formEl) formEl.hidden = !isSelf;

  if (isSelf && formEl && !formEl.dataset.wired) {
    formEl.dataset.wired = 'true';
    const statusEl = document.getElementById('mpv-stack-form-status');
    const submitBtn = document.getElementById('mpv-stack-submit-btn') as HTMLButtonElement | null;
    formEl.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nameInput = document.getElementById('mpv-stack-name-input') as HTMLInputElement | null;
      const ueInput = document.getElementById('mpv-stack-ue-input') as HTMLInputElement | null;
      const descInput = document.getElementById('mpv-stack-desc-input') as HTMLInputElement | null;
      const itemsInput = document.getElementById('mpv-stack-items-input') as HTMLTextAreaElement | null;

      const name = nameInput?.value.trim() ?? '';
      const targetUeVersion = ueInput?.value.trim() ?? '';
      const description = descInput?.value.trim() ?? '';
      const items = (itemsInput?.value ?? '')
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);

      if (!name || items.length === 0) {
        if (statusEl) statusEl.textContent = 'Stack name and at least one resource URL are required.';
        return;
      }

      if (submitBtn) submitBtn.disabled = true;
      if (statusEl) statusEl.textContent = 'Creating stack…';
      try {
        const res = await createStack(base, {
          name,
          ...(description ? { description } : {}),
          ...(targetUeVersion ? { targetUeVersion } : {}),
          items: items.map((subjectUrl) => ({ subjectUrl })),
        });
        if (!res.ok) {
          if (statusEl) statusEl.textContent = res.message || res.error || 'Failed to create project stack.';
          return;
        }
        formEl.reset();
        if (statusEl) statusEl.textContent = 'Stack created.';
        await hydrateMemberStacks(base, targetDid, isSelf);
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    });
  }

  if (!targetDid) {
    setText('mpv-stat-stacks', '0');
    if (section) section.hidden = !isSelf;
    updateEmptyPublicCard();
    return;
  }

  const stacks: CommunityStackItem[] = await fetchStacks(base, targetDid);
  setText('mpv-stat-stacks', String(stacks.length));
  if (!section || !listEl) return;

  listEl.replaceChildren();
  if (stacks.length === 0 && !isSelf) {
    section.hidden = true;
    updateEmptyPublicCard();
    return;
  }

  section.hidden = false;
  for (const stack of stacks) {
    const card = document.createElement('article');
    card.className = 'card collection-card';

    const head = document.createElement('div');
    head.className = 'collection-card-head';

    const titleGroup = document.createElement('div');
    titleGroup.className = 'collection-card-title-group';
    const title = document.createElement('strong');
    title.className = 'collection-card-title';
    title.textContent = stack.name;
    titleGroup.appendChild(title);
    if (stack.targetUeVersion) {
      const ueBadge = document.createElement('span');
      ueBadge.className = 'collection-badge';
      ueBadge.textContent = `UE ${stack.targetUeVersion}`;
      titleGroup.appendChild(ueBadge);
    }
    head.appendChild(titleGroup);

    const actions = document.createElement('div');
    actions.className = 'collection-card-actions';
    const dateStr = formatShortDate(stack.createdAt);
    if (dateStr) {
      const dateEl = document.createElement('span');
      dateEl.className = 'collection-date';
      dateEl.textContent = dateStr;
      actions.appendChild(dateEl);
    }
    if (isSelf) {
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'collection-delete-btn';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', async () => {
        delBtn.disabled = true;
        const result = await deleteStack(base, stack.atUri);
        if (result.ok) {
          await hydrateMemberStacks(base, targetDid, isSelf);
        } else {
          delBtn.disabled = false;
        }
      });
      actions.appendChild(delBtn);
    }
    head.appendChild(actions);
    card.appendChild(head);

    if (stack.description) {
      const desc = document.createElement('p');
      desc.className = 'collection-body';
      desc.textContent = stack.description;
      card.appendChild(desc);
    }

    const itemsList = document.createElement('ul');
    itemsList.className = 'collection-sublist';
    for (const item of stack.items) {
      const li = document.createElement('li');
      li.appendChild(createSubjectLink(item.subjectUrl));
      itemsList.appendChild(li);
    }
    card.appendChild(itemsList);
    listEl.appendChild(card);
  }
  updateEmptyPublicCard();
}

/**
 * On `/members/[owner]/`, checks if the GitHub owner has claimed an ATProto account and hydrates
 * their saved profile, reviews, and stacks onto the shared MemberProfileView.
 */
export async function hydrateClaimedMemberOnOwnerPage(base: string, githubOwner: string) {
  const target = githubOwner.trim().toLowerCase();
  if (!target) return;
  const members = await fetchCommunityMembers(base);
  const claimed = members.find(
    (m) => (m.githubLogin ?? '').trim().toLowerCase() === target,
  );
  if (!claimed?.did) return;

  const unclaimedBadge = document.getElementById('owner-unclaimed-badge');
  if (unclaimedBadge) unclaimedBadge.hidden = true;

  const saved: SavedProfileData | null = await fetchSavedProfile(base, claimed.did);
  const subject: MeResponse = {
    authenticated: true,
    did: claimed.did,
    handle: claimed.handle ?? undefined,
    githubLink: { githubUserId: '', githubLogin: claimed.githubLogin ?? githubOwner, verifiedAt: '' },
    roles: claimed.isMaintainer ? ['maintainer'] : [],
  };

  renderMemberGitHubAndRoles(subject);
  renderMemberProfileViewModel(base, resolveProfileViewModel(subject, saved, null), {
    preserveExistingOwnerHeader: true,
  });

  await Promise.all([
    hydrateMemberReviews(base, claimed.did),
    hydrateMemberStacks(base, claimed.did, false),
  ]);
}
