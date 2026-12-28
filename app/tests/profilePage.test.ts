import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  buildEditProfileInitialValues,
  fetchPublicBskyProfile,
  fetchSavedProfile,
  formatHandle,
  getInitials,
  resolveProfileViewModel,
  type SavedProfileData,
  saveProfile,
  UE_PLATFORMS,
  UE_VERSIONS,
} from '../src/lib/profilePage.js';

function readProfilePage(): string {
  return readFileSync(path.resolve(process.cwd(), 'src/pages/profile.astro'), 'utf8');
}

function readEditProfilePage(): string {
  return readFileSync(path.resolve(process.cwd(), 'src/pages/profile/edit.astro'), 'utf8');
}

function readLayout(): string {
  return readFileSync(path.resolve(process.cwd(), 'src/layouts/Layout.astro'), 'utf8');
}

describe('profile.astro markup and hydration', () => {
  it('hydrates from fetchCurrentUser and handles unauthenticated state with #login-dialog trigger', () => {
    const profile = readProfilePage();
    expect(profile).toContain('fetchCurrentUser');
    expect(profile).toContain('Sign in with ATProto to view your profile');
    expect(profile).toContain('id="profile-signin-btn"');
    expect(profile).toContain("document.getElementById('login-dialog')");
    expect(profile).toContain('id="profile-authenticated"');
    expect(profile).toContain('id="profile-did"');
    expect(profile).toContain('id="profile-pds"');
    expect(profile).toContain('id="profile-handle"');
    expect(profile).toContain('Reviews');
    expect(profile).toContain('Project Stacks');
    expect(profile).toContain('Tech Stack');
    expect(profile).toContain('Maintained Plugins');
  });

  it('links #edit-profile-btn to /profile/edit/, removes modal dialog and allowedLicenses, and renders ueVersions', () => {
    const profile = readProfilePage();
    expect(profile).toContain('fetchSavedProfile');
    expect(profile).toContain('id="edit-profile-btn"');
    expect(profile).toContain('href={`${base}/profile/edit/`}');
    expect(profile).toContain('class="btn btn-edit"');
    expect(profile).not.toContain('edit-profile-dialog');
    expect(profile).not.toContain('allowedLicenses');
    expect(profile).toContain('model.ueVersions');
    expect(profile).toContain("renderPillList(document.getElementById('tech-ue-version'), model.ueVersions, 'tech-badge')");
  });

  it('contains no hard-coded @FragMagnet or Scott Kirvan account data', () => {
    const profile = readProfilePage();
    expect(profile).not.toContain('FragMagnet');
    expect(profile).not.toContain('Scott Kirvan');
    expect(profile).not.toContain('scottkirvan.com');
  });
});

describe('profile/edit.astro markup and hydration', () => {
  it('includes Back to Profile link, auth gating, and all form controls without allowedLicenses', () => {
    const edit = readEditProfilePage();
    expect(edit).toContain('href={`${base}/profile/`}');
    expect(edit).toContain('Back to Profile');
    expect(edit).toContain('fetchCurrentUser');
    expect(edit).toContain('fetchSavedProfile');
    expect(edit).toContain('fetchPublicBskyProfile');
    expect(edit).toContain('buildEditProfileInitialValues');
    expect(edit).toContain('saveProfile');
    expect(edit).toContain('Sign in with ATProto to edit your profile');
    expect(edit).toContain("document.getElementById('login-dialog')");
    expect(edit).toContain('id="edit-profile-form"');
    expect(edit).toContain('id="edit-profile-source"');
    expect(edit).toContain('id="edit-display-name"');
    expect(edit).toContain('id="edit-bio"');
    expect(edit).toContain('id="edit-website-url"');
    expect(edit).toContain('id="edit-ue-versions-group"');
    expect(edit).toContain('id="edit-platforms-group"');
    expect(edit).toContain('id="edit-links-list"');
    expect(edit).toContain('id="edit-add-link-btn"');
    expect(edit).toContain('id="edit-profile-status"');
    expect(edit).toContain('id="edit-profile-save-btn"');
    expect(edit).toContain('ueVersions');
    expect(edit).toContain('ueVersion: ueVersions[0]');
    expect(edit).not.toContain('allowedLicenses');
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
    expect(layout).toContain('readAdminToken(localStorage)');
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

  it('buildEditProfileInitialValues pre-fills displayName and bio from bsky when savedProfile has not set them', () => {
    const me = {
      authenticated: true,
      did: 'did:plc:123',
      handle: 'alice.bsky.social',
      pdsUrl: 'https://bsky.social',
    };
    const bsky = {
      displayName: 'Bsky Alice',
      description: 'Bsky Unreal Engine dev',
    };

    const prefilled = buildEditProfileInitialValues(me, null, bsky);
    expect(prefilled).toEqual({
      profileSource: 'custom',
      displayName: 'Bsky Alice',
      bio: 'Bsky Unreal Engine dev',
      websiteUrl: '',
      ueVersions: [],
      platforms: [],
      links: [],
    });

    const overridden = buildEditProfileInitialValues(
      me,
      {
        profileSource: 'bsky',
        displayName: 'Custom Alice',
        ueVersions: ['5.7', '5.5'],
        platforms: ['Win64', 'Mac'],
        websiteUrl: 'https://alice.dev',
        links: [{ platform: 'github', url: 'https://github.com/alice' }],
      },
      bsky,
    );
    expect(overridden).toEqual({
      profileSource: 'bsky',
      displayName: 'Custom Alice',
      bio: 'Bsky Unreal Engine dev',
      websiteUrl: 'https://alice.dev',
      ueVersions: ['5.7', '5.5'],
      platforms: ['Win64', 'Mac'],
      links: [{ platform: 'github', url: 'https://github.com/alice' }],
    });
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
