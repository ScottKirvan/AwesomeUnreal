import {
  appendUniqueTokens,
  buildMemberProfileHref,
  fetchCommunityMembers,
  resolveMemberDisplayName,
  resolveMissingMemberProfiles,
  type CommunityMemberEntry,
} from './membersDirectory.js';

export function formatMemberMeta(member: CommunityMemberEntry): string {
  const cleanHandle = member.handle?.trim().replace(/^@/, '') ?? '';
  const githubLogin = member.githubLogin?.trim() ?? '';
  const handleLabel = cleanHandle
    ? `@${cleanHandle}`
    : githubLogin
      ? `@${githubLogin}`
      : member.did;
  const roleLabel = member.isMaintainer ? 'Maintainer' : 'Member';
  return `${handleLabel} · ${roleLabel}`;
}

export function memberAvatarSrc(member: CommunityMemberEntry): string {
  const githubLogin = member.githubLogin?.trim() ?? '';
  return (
    member.avatarUrl?.trim() ||
    (githubLogin ? `https://github.com/${encodeURIComponent(githubLogin)}.png?size=96` : '')
  );
}

export function memberMonogram(name: string): string {
  const parts = name.split(/\s+/).filter(Boolean);
  return parts.length >= 2 ? `${parts[0][0]}${parts[1][0]}`.toUpperCase() : name.slice(0, 2).toUpperCase();
}

/** `githubLogin` is lowercase; a catalog card lists owners space-separated and contributors comma-separated. */
export function ownsOrContributes(owner: string | undefined, contributors: string | undefined, githubLogin: string): boolean {
  const ownerTokens = (owner ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const contributorTokens = (contributors ?? '')
    .toLowerCase()
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean);
  return ownerTokens.includes(githubLogin) || contributorTokens.includes(githubLogin);
}

/** A hidden card the catalog search reveals; `base` has no trailing slash. */
export function createCommunityMaintainerCard(member: CommunityMemberEntry, base: string): HTMLElement {
  const resolvedName = resolveMemberDisplayName(member);
  const cleanHandle = member.handle?.trim().replace(/^@/, '') ?? '';
  const githubLogin = member.githubLogin?.trim() ?? '';
  const bio = member.bio?.trim() ?? '';

  const card = document.createElement('a');
  card.href = buildMemberProfileHref(base, member);
  card.className = 'maintainer-card';
  card.hidden = true;
  card.dataset.owner = [cleanHandle.toLowerCase(), githubLogin.toLowerCase(), member.did.toLowerCase()]
    .filter(Boolean)
    .join(' ');
  card.dataset.name = resolvedName.toLowerCase();
  card.dataset.bio = bio.toLowerCase();
  card.dataset.company = '';
  card.dataset.location = '';

  const avatarSrc = memberAvatarSrc(member);
  if (avatarSrc) {
    const img = document.createElement('img');
    img.src = avatarSrc;
    img.alt = resolvedName;
    img.className = 'maintainer-avatar';
    img.width = 40;
    img.height = 40;
    img.loading = 'lazy';
    card.appendChild(img);
  } else {
    const monogram = document.createElement('div');
    monogram.className = 'maintainer-avatar maintainer-avatar-monogram';
    monogram.setAttribute('aria-hidden', 'true');
    monogram.textContent = memberMonogram(resolvedName);
    card.appendChild(monogram);
  }

  const info = document.createElement('div');
  info.className = 'maintainer-info';

  const nameEl = document.createElement('div');
  nameEl.className = 'maintainer-name';
  nameEl.textContent = resolvedName;
  info.appendChild(nameEl);

  const metaEl = document.createElement('div');
  metaEl.className = 'maintainer-meta';
  metaEl.textContent = formatMemberMeta(member);
  info.appendChild(metaEl);

  card.appendChild(info);
  return card;
}

export interface CommunityMemberTargets {
  /** The site base with no trailing slash. */
  base: string;
  /** The maintainer cards the search filters; cards made for new members are appended to it. */
  maintainerCards: HTMLElement[];
  maintainerGrid: HTMLElement | null;
  /** Catalog cards whose owner and author search fields gain a member's name and handle. */
  catalogCards: HTMLElement[];
}

/** Merges each member into the maintainer card of their GitHub login, else into a new card, and makes their listings searchable by their name. */
export function mergeCommunityMembers(
  members: CommunityMemberEntry[],
  { base, maintainerCards, maintainerGrid, catalogCards }: CommunityMemberTargets,
): void {
  for (const member of members) {
    const ghLogin = member.githubLogin?.trim().toLowerCase() ?? '';
    const cleanHandle = member.handle?.trim().replace(/^@/, '') ?? '';
    const handleLower = cleanHandle.toLowerCase();
    const displayName = member.displayName?.trim() ?? '';
    const displayNameLower = displayName.toLowerCase();
    const bioLower = (member.bio?.trim() ?? '').toLowerCase();
    const didLower = member.did.toLowerCase();

    if (ghLogin) {
      const extraSearchTokens = [displayNameLower, handleLower].filter(Boolean);
      if (extraSearchTokens.length > 0) {
        for (const el of catalogCards) {
          const ds = el.dataset;
          if (ownsOrContributes(ds.owner, ds.contributors, ghLogin)) {
            ds.owner = appendUniqueTokens(ds.owner, extraSearchTokens);
            ds.author = appendUniqueTokens(ds.author, extraSearchTokens);
          }
        }
      }
    }

    const existingCard = ghLogin
      ? maintainerCards.find((card) => (card.dataset.owner ?? '').toLowerCase().split(/\s+/).includes(ghLogin))
      : undefined;

    if (existingCard) {
      existingCard.dataset.owner = appendUniqueTokens(existingCard.dataset.owner, [handleLower, ghLogin, didLower]);
      existingCard.dataset.name = appendUniqueTokens(existingCard.dataset.name, [displayNameLower]);
      existingCard.dataset.bio = appendUniqueTokens(existingCard.dataset.bio, [bioLower]);

      if (displayName) {
        const nameEl = existingCard.querySelector('.maintainer-name');
        if (nameEl) nameEl.textContent = displayName;
      }

      const liveAvatar = member.avatarUrl?.trim() ?? '';
      if (liveAvatar) {
        const avatarEl = existingCard.querySelector('.maintainer-avatar') as HTMLImageElement | null;
        if (avatarEl && avatarEl.tagName === 'IMG') {
          avatarEl.src = liveAvatar;
          if (displayName) avatarEl.alt = displayName;
        }
      }

      const metaEl = existingCard.querySelector('.maintainer-meta');
      if (metaEl) {
        metaEl.textContent = formatMemberMeta(member);
      }
    } else if (maintainerGrid) {
      const card = createCommunityMaintainerCard(member, base);
      maintainerGrid.appendChild(card);
      maintainerCards.push(card);
    }
  }
}

/** Fetches the signed-in community members and merges them in; resolves whether there were any. */
export async function loadCommunityMembers(targets: CommunityMemberTargets): Promise<boolean> {
  const liveMembers = await fetchCommunityMembers(targets.base);
  if (liveMembers.length === 0) return false;
  mergeCommunityMembers(await resolveMissingMemberProfiles(liveMembers), targets);
  return true;
}
