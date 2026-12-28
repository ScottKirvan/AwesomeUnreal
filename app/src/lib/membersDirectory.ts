import { normalizeBase } from './authLoginUi.js';

export interface CommunityMemberEntry {
  did: string;
  handle: string | null;
  displayName: string | null;
  bio: string | null;
  avatarUrl: string | null;
  bannerUrl: string | null;
  websiteUrl: string | null;
  ueVersions: string[];
  platforms: string[];
  githubLogin: string | null;
  isMaintainer: boolean;
  updatedAt: string | null;
}

/**
 * Fetch active signed-in community members from `GET /api/members`.
 * Returns `[]` cleanly on 404, network error, or offline so static builds without Worker never break.
 */
export async function fetchCommunityMembers(
  base: string,
  fetchFn: typeof fetch = fetch,
): Promise<CommunityMemberEntry[]> {
  try {
    const res = await fetchFn(`${normalizeBase(base)}/api/members`, {
      credentials: 'same-origin',
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { members?: unknown } | null;
    if (!data || typeof data !== 'object' || !Array.isArray(data.members)) {
      return [];
    }
    return data.members.filter(
      (item): item is CommunityMemberEntry =>
        Boolean(item) && typeof item === 'object' && typeof (item as { did?: unknown }).did === 'string',
    );
  } catch {
    return [];
  }
}

/**
 * Resolve the best display name for a community member entry.
 */
export function resolveMemberDisplayName(member: CommunityMemberEntry): string {
  const displayName = member.displayName?.trim();
  if (displayName) return displayName;
  const handle = member.handle?.trim().replace(/^@/, '');
  if (handle) return handle;
  const githubLogin = member.githubLogin?.trim();
  if (githubLogin) return githubLogin;
  return member.did;
}

/**
 * Build the profile link href for a community member entry (`/profile/?did=...`).
 */
export function buildMemberProfileHref(base: string, member: CommunityMemberEntry): string {
  return `${normalizeBase(base)}/profile/?did=${encodeURIComponent(member.did)}`;
}
