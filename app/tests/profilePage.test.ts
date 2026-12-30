import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  buildEditProfileInitialValues,
  compressImageFile,
  fetchPublicBskyProfile,
  fetchSavedProfile,
  formatHandle,
  getGitHubRedirectStatus,
  getInitials,
  resolveProfileViewModel,
  sanitizeTechStack,
  type SavedProfileData,
  saveProfile,
  UE_PLATFORMS,
  UE_VERSIONS,
  unlinkGitHubAccount,
  uploadProfileMedia,
} from '../src/lib/profilePage.js';
import {
  activityLevelForCount,
  buildStreakGrid,
  createApiKey,
  fetchApiKeys,
  fetchMyActivity,
  pingVisitActivity,
  revokeApiKey,
} from '../src/lib/accountClient.js';
import { fetchCurrentUser } from '../src/lib/authLoginUi.js';

function readProfilePage(): string {
  return readFileSync(path.resolve(process.cwd(), 'src/pages/profile.astro'), 'utf8');
}

function readMemberProfileView(): string {
  return readFileSync(path.resolve(process.cwd(), 'src/components/MemberProfileView.astro'), 'utf8');
}

function readEditProfilePage(): string {
  return readFileSync(path.resolve(process.cwd(), 'src/pages/profile/edit.astro'), 'utf8');
}

function readEditProfileForm(): string {
  return readFileSync(path.resolve(process.cwd(), 'src/components/EditProfileForm.astro'), 'utf8');
}

function readEditProfileClient(): string {
  return readFileSync(path.resolve(process.cwd(), 'src/lib/editProfileClient.ts'), 'utf8');
}

function readLayout(): string {
  return readFileSync(path.resolve(process.cwd(), 'src/layouts/Layout.astro'), 'utf8');
}

describe('profile.astro markup and hydration', () => {
  it('hydrates from fetchCurrentUser and renders unified MemberProfileView with personal left sidebar', () => {
    const profile = readProfilePage();
    const mpv = readMemberProfileView();
    expect(profile).toContain('fetchCurrentUser');
    expect(profile).toContain('Sign in with ATProto to view your profile');
    expect(profile).toContain('id="profile-signin-btn"');
    expect(profile).toContain("document.getElementById('login-dialog')");
    expect(profile).toContain('id="profile-authenticated"');
    expect(profile).toContain('id="profile-account-nav"');
    expect(profile).toContain('data-view="public"');
    expect(profile).toContain('data-view="edit"');
    expect(profile).toContain('data-view="resources"');
    expect(profile).toContain('data-view="watchlist"');
    expect(profile).toContain('<MemberProfileView');
    expect(profile).toContain('<EditProfileForm');
    expect(profile).not.toContain('fetchPublicBskyProfile');
    expect(profile).toContain('id="settings-did"');
    expect(profile).toContain('id="settings-pds"');
    expect(profile).toContain('id="settings-handle"');
    expect(mpv).toContain('id="mpv-handle"');
    expect(mpv).not.toContain('id="mpv-did-pill"');
    expect(mpv).not.toContain('id="mpv-pds-pill"');
    expect(mpv).toContain('Reviews');
    expect(mpv).toContain('Project Stacks');
    expect(mpv).toContain('Tech Stack &amp; Focus');
    expect(mpv).toContain('Maintained');
    expect(mpv).not.toContain('role="tablist"');
  });

  it('embeds EditProfileForm without modal dialog or allowedLicenses', () => {
    const profile = readProfilePage();
    const mpv = readMemberProfileView();
    expect(profile).toContain('fetchSavedProfile');
    expect(profile).toContain('mountEditProfileForm');
    expect(profile).not.toContain('edit-profile-dialog');
    expect(profile).not.toContain('allowedLicenses');
    expect(mpv).toContain('id="mpv-ue-chips"');
  });

  it('contains no hard-coded @FragMagnet or Scott Kirvan account data', () => {
    const profile = readProfilePage();
    expect(profile).not.toContain('FragMagnet');
    expect(profile).not.toContain('Scott Kirvan');
    expect(profile).not.toContain('scottkirvan.com');
  });
});

describe('profile/edit.astro markup and hydration', () => {
  it('includes Back to Profile link, auth gating, and all form controls without allowedLicenses or Bluesky calls', () => {
    const edit = readEditProfilePage();
    const form = readEditProfileForm();
    const client = readEditProfileClient();
    expect(edit).toContain('href={`${base}/profile/`}');
    expect(edit).toContain('Back to Profile');
    expect(edit).toContain('fetchCurrentUser');
    expect(edit).toContain('mountEditProfileForm');
    expect(edit).toContain('Sign in with ATProto to edit your profile');
    expect(edit).toContain("document.getElementById('login-dialog')");
    expect(edit).toContain('<EditProfileForm');
    expect(client).toContain('fetchSavedProfile');
    expect(client).not.toContain('fetchPublicBskyProfile');
    expect(client).toContain('buildEditProfileInitialValues');
    expect(client).toContain('saveProfile');
    expect(form).toContain('id="edit-profile-form"');
    expect(form).toContain('id="edit-profile-source"');
    expect(form).toContain('id="edit-display-name"');
    expect(form).toContain('id="edit-bio"');
    expect(form).toContain('id="edit-website-url"');
    expect(form).toContain('id="edit-ue-versions-group"');
    expect(form).toContain('id="edit-platforms-group"');
    expect(form).toContain('id="edit-links-list"');
    expect(form).toContain('id="edit-add-link-btn"');
    expect(form).toContain('id="edit-profile-status"');
    expect(form).toContain('id="edit-profile-save-btn"');
    expect(client).toContain('ueVersions');
    expect(client).toContain('ueVersion: ueVersions[0]');
    expect(form).toContain('id="edit-avatar-file"');
    expect(form).toContain('id="edit-avatar-url"');
    expect(form).toContain('id="edit-avatar-preview"');
    expect(form).toContain('id="edit-avatar-clear-btn"');
    expect(form).toContain('id="edit-banner-file"');
    expect(form).toContain('id="edit-banner-url"');
    expect(form).toContain('id="edit-banner-preview"');
    expect(form).toContain('id="edit-banner-clear-btn"');
    expect(client).toContain('uploadProfileMedia');
    expect(client).toContain('compressImageFile');
    expect(form).not.toContain('allowedLicenses');
    expect(UE_VERSIONS).toEqual(['5.9', '5.8', '5.7', '5.6', '5.5', '5.4', '5.3', '4.27']);
    expect(UE_PLATFORMS).toEqual(['Win64', 'Linux', 'Mac', 'Android', 'IOS']);
  });
});

describe('Layout.astro #auth-nav-link target', () => {
  it('links #auth-nav-link to ${base}/profile/ in HTML, renderLoggedOut, and renderLoggedIn', () => {
    const layout = readLayout();
    expect(layout).toContain('id="auth-nav-link" href={`${base}/profile/`}');
    expect(layout).not.toContain('/preview/profile/');
    expect(layout).not.toContain("localStorage.getItem('awesomeue_session')");
  });
});

describe('profilePage helpers', () => {
  it('normalizes handles and computes monogram initials', () => {
    expect(formatHandle('alice.bsky.social')).toBe('@alice.bsky.social');
    expect(formatHandle('@bob.example.com')).toBe('@bob.example.com');
    expect(formatHandle('')).toBe('');

    expect(getInitials('Alice Example', 'alice.bsky.social', 'did:plc:123')).toBe('AE');
    expect(getInitials(undefined, 'alice.bsky.social', 'did:plc:123')).toBe('AL');
    expect(getInitials(undefined, undefined, 'did:plc:abcxyz')).toBe('YZ');
  });

  it('fetches public Bluesky profile and falls back gracefully on error or non-Bluesky PDS', async () => {
    const okFetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        displayName: 'Alice',
        description: 'Unreal Engine tools dev',
        avatar: 'https://cdn.bsky.app/avatar.jpg',
        banner: 'https://cdn.bsky.app/banner.jpg',
      }),
    })) as unknown as typeof fetch;

    const bsky = await fetchPublicBskyProfile('did:plc:123', okFetch);
    expect(okFetch).toHaveBeenCalledWith(
      'https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=did%3Aplc%3A123',
    );
    expect(bsky).toEqual({
      displayName: 'Alice',
      description: 'Unreal Engine tools dev',
      avatar: 'https://cdn.bsky.app/avatar.jpg',
      banner: 'https://cdn.bsky.app/banner.jpg',
    });

    const failFetch = vi.fn(async () => ({ ok: false, status: 404 })) as unknown as typeof fetch;
    expect(await fetchPublicBskyProfile('did:web:custom-pds.example', failFetch)).toBeNull();
  });

  it('resolves view model with graceful fallback to @handle and initials when bsky profile is unavailable', () => {
    const model = resolveProfileViewModel(
      {
        authenticated: true,
        did: 'did:web:custom.pds.example',
        handle: 'dev.custom.pds.example',
        pdsUrl: 'https://custom.pds.example',
      },
      null,
      null,
    );

    expect(model).toEqual({
      displayName: '@dev.custom.pds.example',
      handle: '@dev.custom.pds.example',
      did: 'did:web:custom.pds.example',
      pdsUrl: 'https://custom.pds.example',
      bio: '',
      avatarUrl: null,
      bannerUrl: null,
      initials: 'DE',
      websiteUrl: null,
      links: [],
      ueVersion: '',
      ueVersions: [],
      platforms: [],
      techStack: [],
      profileSource: null,
    });
  });

  it('given savedProfile and bsky, savedProfile overrides displayName/bio/avatar while preserving bsky fallbacks and engine defaults', () => {
    const saved: SavedProfileData = {
      profileSource: 'custom',
      displayName: 'Custom Unreal Dev',
      bio: 'Building open-source UE5 plugins',
      websiteUrl: 'https://plugins.example.dev',
      links: [
        { platform: 'github', label: 'GitHub', url: 'https://github.com/example' },
        { platform: 'fab', url: 'https://fab.com/example' },
        { platform: 'other', url: 'javascript:alert(1)' },
      ],
      ueVersion: '5.5',
      platforms: ['Win64', 'Linux'],
    };

    const model = resolveProfileViewModel(
      {
        authenticated: true,
        did: 'did:plc:123',
        handle: 'alice.bsky.social',
        pdsUrl: 'https://bsky.social',
      },
      saved,
      {
        displayName: 'Bsky Alice',
        description: 'Bsky bio',
        avatar: 'https://cdn.bsky.app/avatar.jpg',
        banner: 'https://cdn.bsky.app/banner.jpg',
      },
    );

    expect(model.displayName).toBe('Custom Unreal Dev');
    expect(model.bio).toBe('Building open-source UE5 plugins');
    expect(model.initials).toBe('CU');
    expect(model.avatarUrl).toBe('https://cdn.bsky.app/avatar.jpg');
    expect(model.bannerUrl).toBe('https://cdn.bsky.app/banner.jpg');
    expect(model.websiteUrl).toBe('https://plugins.example.dev');
    expect(model.links).toEqual([
      { platform: 'github', label: 'GitHub', url: 'https://github.com/example' },
      { platform: 'fab', url: 'https://fab.com/example' },
    ]);
    expect(model.ueVersion).toBe('5.5');
    expect(model.ueVersions).toEqual(['5.5']);
    expect(model.platforms).toEqual(['Win64', 'Linux']);
    expect(model.profileSource).toBe('custom');
  });

  it('prefers savedProfile.avatarUrl and savedProfile.bannerUrl over bsky avatar and banner', () => {
    const model = resolveProfileViewModel(
      {
        authenticated: true,
        did: 'did:plc:123',
        handle: 'alice.bsky.social',
        pdsUrl: 'https://bsky.social',
      },
      {
        avatarUrl: 'https://awesomeunreal.scottkirvan.com/api/profile-media/abc/avatar',
        bannerUrl: 'https://awesomeunreal.scottkirvan.com/api/profile-media/abc/banner',
      },
      {
        avatar: 'https://cdn.bsky.app/avatar.jpg',
        banner: 'https://cdn.bsky.app/banner.jpg',
      },
    );

    expect(model.avatarUrl).toBe('https://awesomeunreal.scottkirvan.com/api/profile-media/abc/avatar');
    expect(model.bannerUrl).toBe('https://awesomeunreal.scottkirvan.com/api/profile-media/abc/banner');
  });

  it('buildEditProfileInitialValues pre-fills displayName, bio, avatarUrl, and bannerUrl from bsky when savedProfile has not set them', () => {
    const me = {
      authenticated: true,
      did: 'did:plc:123',
      handle: 'alice.bsky.social',
      pdsUrl: 'https://bsky.social',
    };
    const bsky = {
      displayName: 'Bsky Alice',
      description: 'Bsky Unreal Engine dev',
      avatar: 'https://cdn.bsky.app/avatar.jpg',
      banner: 'https://cdn.bsky.app/banner.jpg',
    };

    const prefilled = buildEditProfileInitialValues(me, null, bsky);
    expect(prefilled).toEqual({
      profileSource: 'custom',
      displayName: 'Bsky Alice',
      bio: 'Bsky Unreal Engine dev',
      avatarUrl: 'https://cdn.bsky.app/avatar.jpg',
      bannerUrl: 'https://cdn.bsky.app/banner.jpg',
      websiteUrl: '',
      ueVersions: [],
      platforms: [],
      techStack: [],
      links: [],
    });

    const overridden = buildEditProfileInitialValues(
      me,
      {
        profileSource: 'bsky',
        displayName: 'Custom Alice',
        avatarUrl: 'https://example.com/custom-avatar.webp',
        bannerUrl: 'https://example.com/custom-banner.webp',
        ueVersions: ['5.7', '5.5'],
        platforms: ['Win64', 'Mac'],
        techStack: ['C++', 'GAS', 'C++', '  Niagara  '],
        websiteUrl: 'https://alice.dev',
        links: [{ platform: 'github', url: 'https://github.com/alice' }],
      },
      bsky,
    );
    expect(overridden).toEqual({
      profileSource: 'bsky',
      displayName: 'Custom Alice',
      bio: 'Bsky Unreal Engine dev',
      avatarUrl: 'https://example.com/custom-avatar.webp',
      bannerUrl: 'https://example.com/custom-banner.webp',
      websiteUrl: 'https://alice.dev',
      ueVersions: ['5.7', '5.5'],
      platforms: ['Win64', 'Mac'],
      techStack: ['C++', 'GAS', 'Niagara'],
      links: [{ platform: 'github', url: 'https://github.com/alice' }],
    });
  });

  it('sanitizeTechStack trims, deduplicates, and caps at 20 tags of max 64 chars', () => {
    const raw = [
      '  C++  ',
      '',
      'GAS',
      'C++',
      'A'.repeat(80),
      ...Array.from({ length: 25 }, (_, i) => `Tag-${i}`),
    ];
    const result = sanitizeTechStack(raw);
    expect(result).toHaveLength(20);
    expect(result[0]).toBe('C++');
    expect(result[1]).toBe('GAS');
    expect(result[2]).toBe('A'.repeat(64));
  });

  it('profile.astro includes My Stacks view and MemberProfileView.astro has no owner-only stack form', () => {
    const profileHtml = readProfilePage();
    expect(profileHtml).toContain('data-view="stacks"');
    expect(profileHtml).toContain('data-account-view="stacks"');
    expect(profileHtml).toContain('id="my-stacks-form"');
    const mpvHtml = readFileSync(
      path.resolve(process.cwd(), 'src/components/MemberProfileView.astro'),
      'utf8',
    );
    expect(mpvHtml).not.toContain('mpv-new-stack-form');
    expect(mpvHtml).toContain('id="mpv-tech-stack-group"');
  });
});

describe('fetchSavedProfile and saveProfile', () => {
  it('given an authenticated user with a saved profile, when fetchSavedProfile runs, then it calls GET /api/profile with same-origin credentials and returns the profile', async () => {
    const savedProfile: SavedProfileData = {
      profileSource: 'custom',
      displayName: 'Saved Dev',
      ueVersion: '5.4',
      platforms: ['Win64'],
    };
    const okFetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ did: 'did:plc:123', profile: savedProfile, updatedAt: '2026-01-01T00:00:00Z' }),
    })) as unknown as typeof fetch;

    const result = await fetchSavedProfile('/app', okFetch);
    expect(okFetch).toHaveBeenCalledWith('/app/api/profile', { credentials: 'same-origin' });
    expect(result).toEqual(savedProfile);
  });

  it('given null profile or non-OK response, when fetchSavedProfile runs, then it returns null', async () => {
    const emptyFetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ did: 'did:plc:123', profile: null, updatedAt: null }),
    })) as unknown as typeof fetch;
    expect(await fetchSavedProfile('', emptyFetch)).toBeNull();

    const unauthFetch = vi.fn(async () => ({ ok: false, status: 401 })) as unknown as typeof fetch;
    expect(await fetchSavedProfile('', unauthFetch)).toBeNull();

    const throwingFetch = vi.fn(async () => {
      throw new Error('network down');
    }) as unknown as typeof fetch;
    expect(await fetchSavedProfile('', throwingFetch)).toBeNull();
  });

  it('given valid profile data, when saveProfile receives 200 OK, then it returns ok: true with profile and atUri', async () => {
    const payload: SavedProfileData = {
      profileSource: 'custom',
      displayName: 'Updated Dev',
      ueVersion: '5.5',
      platforms: ['Win64', 'Mac'],
    };
    const saved = { ...payload, updatedAt: '2026-02-01T00:00:00Z' };
    const okFetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        ok: true,
        did: 'did:plc:123',
        atUri: 'at://did:plc:123/org.awesomeunreal.profile/self',
        profile: saved,
      }),
    })) as unknown as typeof fetch;

    const result = await saveProfile('', payload, okFetch);
    expect(okFetch).toHaveBeenCalledWith('/api/profile', {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    expect(result).toEqual({
      ok: true,
      profile: saved,
      atUri: 'at://did:plc:123/org.awesomeunreal.profile/self',
    });
  });

  it('given 400 validation_error, 401 unauthenticated, or 502 PDS error, when saveProfile runs, then it returns ok: false with a clear error message', async () => {
    const badRequestFetch = vi.fn(async () => ({
      ok: false,
      status: 400,
      json: async () => ({
        error: 'validation_error',
        issues: [{ path: 'websiteUrl', message: 'Must be a valid URI' }],
      }),
    })) as unknown as typeof fetch;
    expect(await saveProfile('', { websiteUrl: 'not-a-url' }, badRequestFetch)).toEqual({
      ok: false,
      error: 'websiteUrl: Must be a valid URI',
    });

    const unauthFetch = vi.fn(async () => ({
      ok: false,
      status: 401,
      json: async () => ({ error: 'unauthenticated', message: 'Authentication required' }),
    })) as unknown as typeof fetch;
    expect(await saveProfile('', {}, unauthFetch)).toEqual({
      ok: false,
      error: 'Authentication required',
    });

    const pdsErrorFetch = vi.fn(async () => ({
      ok: false,
      status: 502,
      json: async () => ({ error: 'pds_write_failed', message: 'Upstream PDS rejected write' }),
    })) as unknown as typeof fetch;
    expect(await saveProfile('', {}, pdsErrorFetch)).toEqual({
      ok: false,
      error: 'Upstream PDS rejected write',
    });
  });
});

describe('uploadProfileMedia and compressImageFile', () => {
  it('uploads media with same-origin credentials and returns url on 200 OK', async () => {
    const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/webp' });
    const okFetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        ok: true,
        url: 'https://awesomeunreal.scottkirvan.com/api/profile-media/abc/avatar',
      }),
    })) as unknown as typeof fetch;

    const result = await uploadProfileMedia('/app', 'avatar', blob, okFetch);
    expect(okFetch).toHaveBeenCalledWith('/app/api/profile/media?kind=avatar', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'image/webp' },
      body: blob,
    });
    expect(result).toEqual({
      ok: true,
      url: 'https://awesomeunreal.scottkirvan.com/api/profile-media/abc/avatar',
    });
  });

  it('returns ok: false with error message when upload fails or network errors', async () => {
    const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
    const tooLargeFetch = vi.fn(async () => ({
      ok: false,
      status: 413,
      json: async () => ({ error: 'too_large', message: 'avatar image exceeds 1 MB limit' }),
    })) as unknown as typeof fetch;

    expect(await uploadProfileMedia('', 'avatar', blob, tooLargeFetch)).toEqual({
      ok: false,
      error: 'avatar image exceeds 1 MB limit',
    });

    const throwingFetch = vi.fn(async () => {
      throw new Error('network error');
    }) as unknown as typeof fetch;
    expect(await uploadProfileMedia('', 'banner', blob, throwingFetch)).toEqual({
      ok: false,
      error: 'network error',
    });
  });

  it('compressImageFile safely falls back to the original file in non-DOM environments', async () => {
    const file = new File([new Uint8Array([1, 2, 3, 4])], 'avatar.png', { type: 'image/png' });
    const result = await compressImageFile(file, 512);
    expect(result).toBe(file);
  });
});

describe('GitHub account linking UI helpers', () => {
  it('fetchCurrentUser preserves githubLink and roles from /api/me', async () => {
    const okFetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        authenticated: true,
        user: {
          did: 'did:plc:123',
          handle: 'alice.bsky.social',
          pdsUrl: 'https://bsky.social',
          githubLink: {
            githubUserId: '987654',
            githubLogin: 'alicedev',
            verifiedAt: '2026-01-01T00:00:00Z',
          },
          roles: ['maintainer'],
        },
      }),
    })) as unknown as typeof fetch;

    const me = await fetchCurrentUser('/app', okFetch);
    expect(me).toEqual({
      authenticated: true,
      did: 'did:plc:123',
      handle: 'alice.bsky.social',
      pdsUrl: 'https://bsky.social',
      displayName: undefined,
      avatar: undefined,
      avatarUrl: undefined,
      githubLink: {
        githubUserId: '987654',
        githubLogin: 'alicedev',
        verifiedAt: '2026-01-01T00:00:00Z',
      },
      roles: ['maintainer'],
    });
  });

  it('unlinkGitHubAccount calls DELETE /api/github-link with same-origin credentials', async () => {
    const okFetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ ok: true }),
    })) as unknown as typeof fetch;

    expect(await unlinkGitHubAccount('/app', okFetch)).toEqual({ ok: true });
    expect(okFetch).toHaveBeenCalledWith('/app/api/github-link', {
      method: 'DELETE',
      credentials: 'same-origin',
    });

    const errFetch = vi.fn(async () => ({
      ok: false,
      status: 401,
      json: async () => ({ error: 'unauthenticated', message: 'Authentication required' }),
    })) as unknown as typeof fetch;

    expect(await unlinkGitHubAccount('', errFetch)).toEqual({
      ok: false,
      error: 'Authentication required',
    });
  });

  it('getGitHubRedirectStatus maps ?githubLinked=1 and ?githubError=... parameters', () => {
    expect(getGitHubRedirectStatus('')).toBeNull();
    expect(getGitHubRedirectStatus('?githubLinked=1')).toEqual({
      message: 'GitHub account linked.',
      state: 'info',
    });
    expect(getGitHubRedirectStatus('?githubError=already_linked')).toEqual({
      message: 'That GitHub account is already linked to another member.',
      state: 'error',
    });
    expect(getGitHubRedirectStatus('?githubError=access_denied')).toEqual({
      message: 'GitHub authorization was cancelled.',
      state: 'error',
    });
  });

  it('EditProfileForm and MemberProfileView render GitHub link and maintainer badge UI', () => {
    const editAstro = readEditProfilePage();
    const form = readEditProfileForm();
    const client = readEditProfileClient();
    expect(editAstro).toContain('returnTo="/profile/edit/"');
    expect(form).toContain('id="github-link-section"');
    expect(form).toContain('/oauth/github/login?returnTo=');
    expect(form).toContain('read:user read:org');
    expect(form).toContain('id="github-unlink-btn"');
    expect(client).toContain('unlinkGitHubAccount');

    const mpv = readMemberProfileView();
    expect(mpv).toContain('id="mpv-github-pill"');
    expect(mpv).toContain('id="mpv-maintainer-badge"');
  });

  it('includes Bookmarks, Watchlist Notifications, Activity Streak & Feed, API Keys in Settings, and read-only Public Stacks', () => {
    const profile = readProfilePage();
    const mpv = readMemberProfileView();

    // Account nav items & views
    expect(profile).toContain('data-view="bookmarks"');
    expect(profile).toContain('id="profile-bookmarks-list"');
    expect(profile).toContain('data-view="activity"');
    expect(profile).toContain('id="activity-streak-grid"');
    expect(profile).toContain('id="activity-current-streak"');
    expect(profile).toContain('id="activity-longest-streak"');
    expect(profile).toContain('id="activity-feed-list"');
    expect(profile).toContain('#0f1117');
    expect(profile).toContain('pingVisitActivity');

    // Watchlist Notifications
    expect(profile).toContain('id="profile-watch-notifications-list"');
    expect(profile).toContain('fetchWatchlistWithNotifications');

    // Settings API Keys
    expect(profile).toContain('id="settings-api-keys-section"');
    expect(profile).toContain('id="api-key-create-form"');
    expect(profile).toContain('id="api-key-secret-banner"');
    expect(profile).toContain('id="api-keys-list"');

    // Activity is personal-only (not on MemberProfileView) and Project Stacks is read-only on MemberProfileView
    expect(mpv).not.toContain('activity-streak-grid');
    expect(mpv).not.toContain('my-stacks-form');
    expect(mpv).toContain('id="mpv-stacks-section"');
    expect(profile).toContain('id="my-stacks-form"');
  });
});

describe('accountClient helpers', () => {
  it('computes 4 green intensity levels and builds a 52-week streak grid', () => {
    expect(activityLevelForCount(0)).toBe(0);
    expect(activityLevelForCount(1)).toBe(1);
    expect(activityLevelForCount(3)).toBe(2);
    expect(activityLevelForCount(6)).toBe(3);
    expect(activityLevelForCount(7)).toBe(4);

    const grid = buildStreakGrid(
      [
        { date: '2026-12-30', visitCount: 2, apiCount: 5, total: 7 },
        { date: '2026-12-29', visitCount: 1, apiCount: 0, total: 1 },
      ],
      '2026-12-30',
    );
    expect(grid).toHaveLength(364);
    expect(grid[grid.length - 1]).toEqual({ date: '2026-12-30', count: 7, level: 4 });
    expect(grid[grid.length - 2]).toEqual({ date: '2026-12-29', count: 1, level: 1 });
    expect(grid[0].level).toBe(0);
  });

  it('fetches activity, pings visits, and manages API keys via fetch', async () => {
    const activityFetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        ok: true,
        days: [{ date: '2026-12-30', visitCount: 1, apiCount: 0, total: 1 }],
        currentStreak: 1,
        longestStreak: 1,
        feed: [{ id: 'w1', kind: 'watch', title: 'Bookmarked', createdAt: '2026-12-30T00:00:00Z' }],
      }),
    })) as unknown as typeof fetch;

    const activity = await fetchMyActivity('', activityFetch);
    expect(activity.ok).toBe(true);
    expect(activity.currentStreak).toBe(1);
    expect(activity.feed).toHaveLength(1);

    const pingFetch = vi.fn(async () => ({ ok: true })) as unknown as typeof fetch;
    expect(await pingVisitActivity('', pingFetch)).toBe(true);
    expect(pingFetch).toHaveBeenCalledWith('/api/activity/ping', expect.objectContaining({ method: 'POST' }));

    const keyFetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        ok: true,
        key: { id: 'k1', label: 'MCP', keyPrefix: 'au_live_12345678', createdAt: '2026-12-30T00:00:00Z', lastUsedAt: null, revokedAt: null },
        secret: 'au_live_1234567890abcdef',
      }),
    })) as unknown as typeof fetch;
    const created = await createApiKey('', 'MCP', undefined, keyFetch);
    expect(created.ok).toBe(true);

    const listFetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ ok: true, keys: [{ id: 'k1', label: 'MCP', keyPrefix: 'au_live_12345678', createdAt: '2026-12-30T00:00:00Z', lastUsedAt: null, revokedAt: null }] }),
    })) as unknown as typeof fetch;
    expect(await fetchApiKeys('', listFetch)).toHaveLength(1);

    const revokeFetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ ok: true, id: 'k1', revokedAt: '2026-12-30T01:00:00Z' }),
    })) as unknown as typeof fetch;
    const revoked = await revokeApiKey('', 'k1', revokeFetch);
    expect(revoked.ok).toBe(true);
  });
});

describe('Obsidian-style Maintainer Workspace (Your entries, plugin.astro, plugin/edit.astro)', () => {
  it('renders clean Your entries list in profile.astro linking directly to /profile/plugin/', () => {
    const profile = readProfilePage();
    expect(profile).toContain('<h2>Your entries</h2>');
    expect(profile).not.toContain('Manage your maintained catalog listings');
    expect(profile).toContain('/profile/plugin/?id=');
    expect(profile).not.toContain('btn-edit-resource');
  });

  it('renders focused plugin management workspace in profile/plugin.astro', () => {
    const pluginPage = readFileSync(
      path.resolve(process.cwd(), 'src/pages/profile/plugin.astro'),
      'utf8',
    );
    expect(pluginPage).toContain('id="profile-account-nav"');
    expect(pluginPage).toContain('View listing');
    expect(pluginPage).toContain('Edit listing');
    expect(pluginPage).toContain('GitHub');
    expect(pluginPage).toContain('Check for new releases');
    expect(pluginPage).toContain('Review branch');
    expect(pluginPage).toContain('value="safety"');
    expect(pluginPage).toContain('value="quality"');
    expect(pluginPage).toContain('value="style"');
    expect(pluginPage).toContain('value="health"');
    expect(pluginPage).toContain('Your Help Requests');
    expect(pluginPage).toContain('Current release');
    expect(pluginPage).toContain('Repository');
    expect(pluginPage).toContain('Attribution');
    expect(pluginPage).toContain('Ownership');
    expect(pluginPage).toContain('rel="noopener"');
    expect(pluginPage).not.toContain('rel="noreferrer"');
  });

  it('renders focused plugin edit page with category, multiline description, platforms, and support links in profile/plugin/edit.astro', () => {
    const editPage = readFileSync(
      path.resolve(process.cwd(), 'src/pages/profile/plugin/edit.astro'),
      'utf8',
    );
    expect(editPage).toContain('id="profile-account-nav"');
    expect(editPage).toContain('id="edit-category"');
    expect(editPage).toContain('id="edit-tagline"');
    expect(editPage).toContain('id="edit-docs-url"');
    expect(editPage).toContain('id="edit-ue-versions"');
    expect(editPage).toContain('id="edit-platforms"');
    expect(editPage).toContain('id="edit-hide-support"');
    expect(editPage).toContain('id="edit-support-links-list"');
    expect(editPage).toContain('id="edit-social-image-url"');
    expect(editPage).toContain('Recommended size: 1280×640px');
    expect(editPage).not.toContain('socialGraphicDataUri');
    expect(editPage).toContain('saveAuthorMeta');
  });
});
