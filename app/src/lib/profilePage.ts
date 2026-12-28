import type { MeResponse } from './authLoginUi.js';

export interface BskyPublicProfile {
  displayName?: string;
  description?: string;
  avatar?: string;
  banner?: string;
}

export interface ProfileViewModel {
  displayName: string;
  handle: string;
  did: string;
  pdsUrl: string;
  bio: string;
  avatarUrl: string | null;
  bannerUrl: string | null;
  initials: string;
}

function safeHttpUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return undefined;
}

/** Normalize an ATProto handle to always include a leading `@` when non-empty. */
export function formatHandle(handle?: string): string {
  const trimmed = handle?.trim() ?? '';
  if (!trimmed) return '';
  return trimmed.startsWith('@') ? trimmed : `@${trimmed}`;
}

/** Compute 1-2 uppercase initials for an avatar monogram fallback. */
export function getInitials(displayName?: string, handle?: string, did?: string): string {
  const name = displayName?.trim() ?? '';
  if (name) {
    const parts = name.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    }
    return name.slice(0, 2).toUpperCase();
  }
  const cleanHandle = (handle?.trim() ?? '').replace(/^@/, '');
  if (cleanHandle) {
    return cleanHandle.slice(0, 2).toUpperCase();
  }
  const cleanDid = did?.trim() ?? '';
  if (cleanDid) {
    return cleanDid.slice(-2).toUpperCase();
  }
  return '?';
}

/**
 * Optionally fetch public Bluesky profile metadata for a DID.
 * Returns null if the request fails or the DID is on a non-Bluesky PDS without public AppView data.
 */
export async function fetchPublicBskyProfile(
  did: string,
  fetchFn: typeof fetch = fetch,
): Promise<BskyPublicProfile | null> {
  const trimmedDid = did.trim();
  if (!trimmedDid) return null;
  try {
    const url = `https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(trimmedDid)}`;
    const res = await fetchFn(url);
    if (!res.ok) return null;
    const data = (await res.json()) as Record<string, unknown> | null;
    if (!data || typeof data !== 'object') return null;
    return {
      displayName: typeof data.displayName === 'string' ? data.displayName : undefined,
      description: typeof data.description === 'string' ? data.description : undefined,
      avatar: safeHttpUrl(data.avatar),
      banner: safeHttpUrl(data.banner),
    };
  } catch {
    return null;
  }
}

/** Merge `/api/me` identity data with optional public Bluesky profile fields. */
export function resolveProfileViewModel(
  me: MeResponse,
  bsky: BskyPublicProfile | null = null,
): ProfileViewModel {
  const handle = formatHandle(me.handle);
  const did = me.did?.trim() ?? '';
  const pdsUrl = me.pdsUrl?.trim() ?? '';
  const displayName =
    bsky?.displayName?.trim() || me.displayName?.trim() || handle || did || 'Member';
  const bio = bsky?.description?.trim() || '';
  const avatarUrl =
    bsky?.avatar ?? safeHttpUrl(me.avatarUrl) ?? safeHttpUrl(me.avatar) ?? null;
  const bannerUrl = bsky?.banner ?? null;
  const initials = getInitials(
    bsky?.displayName?.trim() || me.displayName?.trim(),
    me.handle,
    did,
  );

  return {
    displayName,
    handle,
    did,
    pdsUrl,
    bio,
    avatarUrl,
    bannerUrl,
    initials,
  };
}
