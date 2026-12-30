import { type MeResponse, normalizeBase } from './authLoginUi.js';

export const UE_PLATFORMS = ['Win64', 'Linux', 'Mac', 'Android', 'IOS'] as const;
export type UePlatform = (typeof UE_PLATFORMS)[number];

export const UE_VERSIONS = ['5.9', '5.8', '5.7', '5.6', '5.5', '5.4', '5.3', '4.27'] as const;
export type UeVersion = (typeof UE_VERSIONS)[number];

export const PROFILE_LINK_PLATFORMS = [
  'mobygames',
  'imdb',
  'igdb',
  'artstation',
  'epic',
  'fab',
  'github',
  'youtube',
  'vimeo',
  'bluesky',
  'mastodon',
  'linkedin',
  'x',
  'discord',
  'itch',
  'website',
  'other',
] as const;
export type ProfileLinkPlatform = (typeof PROFILE_LINK_PLATFORMS)[number];

export type ProfileSource = 'custom' | 'bsky' | 'github';

export interface ProfileLink {
  platform?: ProfileLinkPlatform;
  label?: string;
  url: string;
}

export interface SavedProfileData {
  $type?: string;
  profileSource?: ProfileSource;
  displayName?: string;
  bio?: string;
  avatarUrl?: string;
  bannerUrl?: string;
  websiteUrl?: string;
  links?: ProfileLink[];
  ueVersion?: string;
  ueVersions?: string[];
  platforms?: UePlatform[];
  techStack?: string[];
  updatedAt?: string;
}

export type SaveProfileResult =
  | { ok: true; profile: SavedProfileData; atUri: string }
  | { ok: false; error: string };

export type UploadProfileMediaResult =
  | { ok: true; url: string }
  | { ok: false; error: string };

export type UnlinkGitHubResult =
  | { ok: true }
  | { ok: false; error: string };

export interface BskyPublicProfile {
  handle?: string;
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
  websiteUrl: string | null;
  links: ProfileLink[];
  ueVersion: string;
  ueVersions: string[];
  platforms: UePlatform[];
  techStack: string[];
  profileSource: ProfileSource | null;
}

export interface EditProfileInitialValues {
  profileSource: 'custom' | 'bsky';
  displayName: string;
  bio: string;
  avatarUrl: string;
  bannerUrl: string;
  websiteUrl: string;
  ueVersions: string[];
  platforms: UePlatform[];
  techStack: string[];
  links: ProfileLink[];
}

function safeHttpUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return undefined;
}

function sanitizeLinks(links: unknown): ProfileLink[] {
  if (!Array.isArray(links)) return [];
  const result: ProfileLink[] = [];
  for (const item of links) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    const url = safeHttpUrl(raw.url);
    if (!url) continue;
    const platform =
      typeof raw.platform === 'string' &&
      (PROFILE_LINK_PLATFORMS as readonly string[]).includes(raw.platform)
        ? (raw.platform as ProfileLinkPlatform)
        : undefined;
    const label = typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim() : undefined;
    result.push({
      ...(platform ? { platform } : {}),
      ...(label ? { label } : {}),
      url,
    });
    if (result.length >= 8) break;
  }
  return result;
}

function sanitizePlatforms(platforms: unknown): UePlatform[] {
  if (!Array.isArray(platforms)) return [];
  return platforms.filter(
    (p): p is UePlatform =>
      typeof p === 'string' && (UE_PLATFORMS as readonly string[]).includes(p),
  );
}

function sanitizeStringList(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const v of values) {
    if (typeof v !== 'string') continue;
    const trimmed = v.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

export const MAX_TECH_STACK_TAGS = 20;
export const MAX_TECH_STACK_TAG_LENGTH = 64;

export function sanitizeTechStack(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const v of values) {
    if (typeof v !== 'string') continue;
    const trimmed = v.trim().slice(0, MAX_TECH_STACK_TAG_LENGTH);
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
    if (result.length >= MAX_TECH_STACK_TAGS) break;
  }
  return result;
}

function resolveUeVersions(savedProfile: SavedProfileData | null = null): string[] {
  const list = sanitizeStringList(savedProfile?.ueVersions);
  if (list.length > 0) return list;
  const legacy = savedProfile?.ueVersion?.trim() ?? '';
  return legacy ? [legacy] : [];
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
      ...(typeof data.handle === 'string' ? { handle: data.handle } : {}),
      displayName: typeof data.displayName === 'string' ? data.displayName : undefined,
      description: typeof data.description === 'string' ? data.description : undefined,
      avatar: safeHttpUrl(data.avatar),
      banner: safeHttpUrl(data.banner),
    };
  } catch {
    return null;
  }
}

/**
 * Fetch a saved `org.awesomeunreal.profile` record from `GET /api/profile` (or `GET /api/profile?did=...`).
 * Returns `null` on non-OK responses or when no profile has been saved yet.
 */
export async function fetchSavedProfile(
  base: string,
  didOrFetch?: string | typeof fetch,
  fetchFnArg: typeof fetch = fetch,
): Promise<SavedProfileData | null> {
  const did = typeof didOrFetch === 'string' ? didOrFetch.trim() : '';
  const fetchFn = typeof didOrFetch === 'function' ? didOrFetch : fetchFnArg;
  try {
    const query = did ? `?did=${encodeURIComponent(did)}` : '';
    const res = await fetchFn(`${normalizeBase(base)}/api/profile${query}`, {
      credentials: 'same-origin',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { profile?: unknown } | null;
    if (!data || typeof data !== 'object' || !data.profile || typeof data.profile !== 'object') {
      return null;
    }
    return data.profile as SavedProfileData;
  } catch {
    return null;
  }
}

/**
 * Persist the user's `org.awesomeunreal.profile` record via `PUT /api/profile`.
 * Returns `{ ok: true, profile, atUri }` on success or `{ ok: false, error }` on failure.
 */
export async function saveProfile(
  base: string,
  payload: SavedProfileData,
  fetchFn: typeof fetch = fetch,
): Promise<SaveProfileResult> {
  try {
    const res = await fetchFn(`${normalizeBase(base)}/api/profile`, {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    let data: Record<string, unknown> | null = null;
    try {
      data = (await res.json()) as Record<string, unknown> | null;
    } catch {
      data = null;
    }

    if (!res.ok) {
      if (data && typeof data === 'object') {
        if (typeof data.message === 'string' && data.message.trim()) {
          return { ok: false, error: data.message };
        }
        if (Array.isArray(data.issues) && data.issues.length > 0) {
          const summary = data.issues
            .map((issue) => {
              if (!issue || typeof issue !== 'object') return '';
              const rec = issue as { path?: unknown; message?: unknown };
              const msg = typeof rec.message === 'string' ? rec.message : '';
              const path = typeof rec.path === 'string' && rec.path ? `${rec.path}: ` : '';
              return `${path}${msg}`;
            })
            .filter(Boolean)
            .join('; ');
          if (summary) return { ok: false, error: summary };
        }
        if (typeof data.error === 'string' && data.error.trim()) {
          return { ok: false, error: data.error };
        }
      }
      return { ok: false, error: `Request failed (${res.status})` };
    }

    if (!data || typeof data !== 'object' || !data.profile || typeof data.profile !== 'object') {
      return { ok: false, error: 'Invalid response from server' };
    }

    return {
      ok: true,
      profile: data.profile as SavedProfileData,
      atUri: typeof data.atUri === 'string' ? data.atUri : '',
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error && error.message ? error.message : 'Failed to save profile',
    };
  }
}

/** Merge `/api/me` identity data, optional saved profile record, and optional public Bluesky profile. */
export function resolveProfileViewModel(
  me: MeResponse,
  savedProfile: SavedProfileData | null = null,
  bsky: BskyPublicProfile | null = null,
): ProfileViewModel {
  const handle = formatHandle(me.handle);
  const did = me.did?.trim() ?? '';
  const pdsUrl = me.pdsUrl?.trim() ?? '';
  const savedDisplayName = savedProfile?.displayName?.trim() || '';
  const bskyDisplayName = bsky?.displayName?.trim() || '';
  const meDisplayName = me.displayName?.trim() || '';

  const displayName = savedDisplayName || bskyDisplayName || meDisplayName || handle || did || 'Member';
  const bio = savedProfile?.bio?.trim() || bsky?.description?.trim() || '';
  const avatarUrl =
    safeHttpUrl(savedProfile?.avatarUrl) ??
    bsky?.avatar ??
    safeHttpUrl(me.avatarUrl) ??
    safeHttpUrl(me.avatar) ??
    null;
  const bannerUrl = safeHttpUrl(savedProfile?.bannerUrl) ?? bsky?.banner ?? null;
  const initials = getInitials(
    savedDisplayName || bskyDisplayName || meDisplayName,
    me.handle,
    did,
  );
  const websiteUrl = safeHttpUrl(savedProfile?.websiteUrl) ?? null;
  const links = sanitizeLinks(savedProfile?.links);
  const ueVersions = resolveUeVersions(savedProfile);
  const ueVersion = savedProfile?.ueVersion?.trim() || ueVersions[0] || '';
  const platforms = sanitizePlatforms(savedProfile?.platforms);
  const techStack = sanitizeTechStack(savedProfile?.techStack);
  const profileSource: ProfileSource | null =
    savedProfile?.profileSource === 'custom' ||
    savedProfile?.profileSource === 'bsky' ||
    savedProfile?.profileSource === 'github'
      ? savedProfile.profileSource
      : null;

  return {
    displayName,
    handle,
    did,
    pdsUrl,
    bio,
    avatarUrl,
    bannerUrl,
    initials,
    websiteUrl,
    links,
    ueVersion,
    ueVersions,
    platforms,
    techStack,
    profileSource,
  };
}

/** Build initial form values for `/profile/edit/`, pre-filling Bluesky fields when not overridden. */
export function buildEditProfileInitialValues(
  me: MeResponse,
  savedProfile: SavedProfileData | null = null,
  bsky: BskyPublicProfile | null = null,
): EditProfileInitialValues {
  return {
    profileSource: savedProfile?.profileSource === 'bsky' ? 'bsky' : 'custom',
    displayName:
      savedProfile?.displayName?.trim() ||
      bsky?.displayName?.trim() ||
      me.displayName?.trim() ||
      '',
    bio: savedProfile?.bio?.trim() || bsky?.description?.trim() || '',
    avatarUrl: safeHttpUrl(savedProfile?.avatarUrl) ?? bsky?.avatar ?? '',
    bannerUrl: safeHttpUrl(savedProfile?.bannerUrl) ?? bsky?.banner ?? '',
    websiteUrl: safeHttpUrl(savedProfile?.websiteUrl) ?? '',
    ueVersions: resolveUeVersions(savedProfile),
    platforms: sanitizePlatforms(savedProfile?.platforms),
    techStack: sanitizeTechStack(savedProfile?.techStack),
    links: sanitizeLinks(savedProfile?.links),
  };
}

/**
 * Upload an avatar or banner image to `POST /api/profile/media?kind=...`.
 */
export async function uploadProfileMedia(
  base: string,
  kind: 'avatar' | 'banner',
  file: Blob,
  fetchFn: typeof fetch = fetch,
): Promise<UploadProfileMediaResult> {
  try {
    const res = await fetchFn(
      `${normalizeBase(base)}/api/profile/media?kind=${encodeURIComponent(kind)}`,
      {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': file.type || 'application/octet-stream' },
        body: file,
      },
    );
    let data: Record<string, unknown> | null = null;
    try {
      data = (await res.json()) as Record<string, unknown> | null;
    } catch {
      data = null;
    }

    if (!res.ok) {
      if (data && typeof data === 'object') {
        if (typeof data.message === 'string' && data.message.trim()) {
          return { ok: false, error: data.message };
        }
        if (typeof data.error === 'string' && data.error.trim()) {
          return { ok: false, error: data.error };
        }
      }
      return { ok: false, error: `Upload failed (${res.status})` };
    }

    if (!data || typeof data.url !== 'string' || !data.url) {
      return { ok: false, error: 'Invalid upload response from server' };
    }

    return { ok: true, url: data.url };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error && error.message ? error.message : 'Failed to upload image',
    };
  }
}

/**
 * Safely downscale and encode an image File to WebP via browser canvas when supported.
 * Falls back to returning the original file if canvas/URL APIs are unavailable or encoding fails.
 */
export async function compressImageFile(file: File, maxDim: number): Promise<File> {
  if (
    typeof document === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function' ||
    typeof Image === 'undefined'
  ) {
    return file;
  }

  let objectUrl = '';
  try {
    objectUrl = URL.createObjectURL(file);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to load image'));
      el.src = objectUrl;
    });

    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    if (!srcW || !srcH) return file;

    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const width = Math.max(1, Math.round(srcW * scale));
    const height = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(img, 0, 0, width, height);

    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((result) => resolve(result), 'image/webp', 0.85);
    });
    if (!blob || blob.size === 0) return file;
    if (file.type === 'image/webp' && blob.size >= file.size && scale === 1) {
      return file;
    }

    const baseName = file.name.replace(/\.[^.]+$/, '') || 'image';
    return new File([blob], `${baseName}.webp`, { type: 'image/webp' });
  } catch {
    return file;
  } finally {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
  }
}

const GITHUB_ERROR_MESSAGES: Record<string, string> = {
  unauthenticated: 'Please sign in with ATProto before linking your GitHub account.',
  not_configured: 'GitHub account linking is not configured on this site yet.',
  access_denied: 'GitHub authorization was cancelled.',
  expired: 'GitHub linking session expired. Please try again.',
  session_mismatch: 'Session mismatch while linking GitHub. Please try again.',
  already_linked: 'That GitHub account is already linked to another member.',
  token_exchange_failed: 'Failed to complete GitHub authorization. Please try again.',
  github_user_failed: 'Could not read your GitHub profile. Please try again.',
  oauth_failed: 'GitHub authorization failed. Please try again.',
};

/**
 * Parse `?githubLinked=1` or `?githubError=...` query parameters into a user-facing status.
 */
export function getGitHubRedirectStatus(
  search: string,
): { message: string; state: 'error' | 'info' } | null {
  const params = new URLSearchParams(search);
  if (params.get('githubLinked') === '1') {
    return { message: 'GitHub account linked.', state: 'info' };
  }
  const errorCode = params.get('githubError')?.trim();
  if (!errorCode) return null;
  return {
    message: GITHUB_ERROR_MESSAGES[errorCode] ?? 'GitHub account linking failed. Please try again.',
    state: 'error',
  };
}

/**
 * Unlink the current user's GitHub account via `DELETE /api/github-link`.
 */
export async function unlinkGitHubAccount(
  base: string,
  fetchFn: typeof fetch = fetch,
): Promise<UnlinkGitHubResult> {
  try {
    const res = await fetchFn(`${normalizeBase(base)}/api/github-link`, {
      method: 'DELETE',
      credentials: 'same-origin',
    });
    let data: Record<string, unknown> | null = null;
    try {
      data = (await res.json()) as Record<string, unknown> | null;
    } catch {
      data = null;
    }

    if (!res.ok) {
      if (data && typeof data === 'object') {
        if (typeof data.message === 'string' && data.message.trim()) {
          return { ok: false, error: data.message };
        }
        if (typeof data.error === 'string' && data.error.trim()) {
          return { ok: false, error: data.error };
        }
      }
      return { ok: false, error: `Failed to unlink GitHub (${res.status})` };
    }

    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error && error.message ? error.message : 'Failed to unlink GitHub',
    };
  }
}
