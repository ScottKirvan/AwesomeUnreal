import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  fetchPublicBskyProfile,
  formatHandle,
  getInitials,
  resolveProfileViewModel,
} from '../src/lib/profilePage.js';

function readProfilePage(): string {
  return readFileSync(path.resolve(process.cwd(), 'src/pages/profile.astro'), 'utf8');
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

  it('contains no hard-coded @FragMagnet or Scott Kirvan account data', () => {
    const profile = readProfilePage();
    expect(profile).not.toContain('FragMagnet');
    expect(profile).not.toContain('Scott Kirvan');
    expect(profile).not.toContain('scottkirvan.com');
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
    });
  });
});
