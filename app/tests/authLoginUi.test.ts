import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  buildOAuthLoginUrl,
  clearLegacyAuthState,
  consumeAuthErrorFromUrl,
  fetchCurrentUser,
  forgetLegacyAdminPat,
  formatAuthTitle,
  hasSignedInHint,
  isModifiedClick,
  performLogout,
} from '../src/lib/authLoginUi.js';

function readLayout(): string {
  return readFileSync(path.resolve(process.cwd(), 'src/layouts/Layout.astro'), 'utf8');
}

describe('login dialog and auth UI markup in Layout.astro', () => {
  it('renders #login-dialog matching about-dialog styling with title, note, form, and buttons', () => {
    const layout = readLayout();
    expect(layout).toContain(
      '<dialog id="login-dialog" class="about-dialog" aria-labelledby="login-title">',
    );
    expect(layout).toContain('id="login-title"');
    expect(layout).toContain('Sign in with ATProto');
    expect(layout).toContain('100% login-free');
    expect(layout).toContain('<form id="login-form"');
    expect(layout).toContain('id="login-handle-input"');
    expect(layout).toContain('placeholder="you.bsky.social"');
    expect(layout).toContain('>Continue</button>');
    expect(layout).toContain('>Cancel</button>');
  });

  it('includes hidden #auth-logout-btn inside #header-menu', () => {
    const layout = readLayout();
    const menuStart = layout.indexOf('<div id="header-menu"');
    const menuEnd = layout.indexOf('</nav>', menuStart);
    expect(menuStart).toBeGreaterThan(-1);
    const menu = layout.slice(menuStart, menuEnd);
    expect(menu).toContain('id="auth-logout-btn"');
    expect(menu).toContain('hidden');
    expect(menu).toContain('Sign out');
  });

  it('wires /api/me hydration, returnTo capture, and modified-click guard in Layout.astro', () => {
    const layout = readLayout();
    expect(layout).toContain('fetchCurrentUser');
    expect(layout).toContain('buildOAuthLoginUrl');
    expect(layout).toContain('performLogout');
    expect(layout).toContain('isModifiedClick');
    expect(layout).toContain('window.location.pathname + window.location.search');
  });
});

describe('buildOAuthLoginUrl', () => {
  it('builds /oauth/login URL with encoded handle and returnTo', () => {
    expect(buildOAuthLoginUrl('', 'alice.bsky.social', '/plugins/?q=ue5&tag=ai')).toBe(
      '/oauth/login?handle=alice.bsky.social&returnTo=%2Fplugins%2F%3Fq%3Due5%26tag%3Dai',
    );
  });

  it('trims whitespace around handle and handles base subpaths', () => {
    expect(buildOAuthLoginUrl('/app/', '  did:plc:abc123  ', '/')).toBe(
      '/app/oauth/login?handle=did%3Aplc%3Aabc123&returnTo=%2F',
    );
  });
});

describe('fetchCurrentUser (/api/me hydration)', () => {
  it('fetches /api/me with credentials: same-origin and returns authenticated user details from data.user', async () => {
    const mockFetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        authenticated: true,
        user: {
          did: 'did:plc:12345',
          handle: 'scott.bsky.social',
          pdsUrl: 'https://bsky.social',
        },
      }),
    })) as unknown as typeof fetch;

    const me = await fetchCurrentUser('/sub', mockFetch);
    expect(mockFetch).toHaveBeenCalledWith('/sub/api/me', {
      credentials: 'same-origin',
    });
    expect(me).toEqual({
      authenticated: true,
      did: 'did:plc:12345',
      handle: 'scott.bsky.social',
      pdsUrl: 'https://bsky.social',
      displayName: undefined,
      avatar: undefined,
      avatarUrl: undefined,
    });
  });

  it('returns { authenticated: false } when /api/me responds with authenticated: false', async () => {
    const mockFetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ authenticated: false }),
    })) as unknown as typeof fetch;

    expect(await fetchCurrentUser('', mockFetch)).toEqual({ authenticated: false });
  });

  it('returns { authenticated: false } when /api/me returns 404 or fails', async () => {
    const notFoundFetch = vi.fn(async () => ({
      ok: false,
      status: 404,
    })) as unknown as typeof fetch;
    expect(await fetchCurrentUser('', notFoundFetch)).toEqual({ authenticated: false });

    const errorFetch = vi.fn(async () => {
      throw new Error('network error');
    }) as unknown as typeof fetch;
    expect(await fetchCurrentUser('', errorFetch)).toEqual({ authenticated: false });
  });
});

describe('formatAuthTitle and isModifiedClick', () => {
  it('formats @handle, falls back to did, then Profile', () => {
    expect(formatAuthTitle({ handle: 'alice.bsky.social', did: 'did:plc:1' })).toBe(
      '@alice.bsky.social',
    );
    expect(formatAuthTitle({ handle: '@alice.bsky.social', did: 'did:plc:1' })).toBe(
      '@alice.bsky.social',
    );
    expect(formatAuthTitle({ did: 'did:plc:1' })).toBe('did:plc:1');
    expect(formatAuthTitle({})).toBe('Profile');
  });

  it('detects Ctrl/Cmd/Shift/Alt/non-primary clicks', () => {
    expect(isModifiedClick({ ctrlKey: true })).toBe(true);
    expect(isModifiedClick({ metaKey: true })).toBe(true);
    expect(isModifiedClick({ shiftKey: true })).toBe(true);
    expect(isModifiedClick({ altKey: true })).toBe(true);
    expect(isModifiedClick({ button: 1 })).toBe(true);
    expect(isModifiedClick({ button: 0 })).toBe(false);
    expect(isModifiedClick({})).toBe(false);
  });
});

describe('performLogout (/oauth/logout button)', () => {
  it('POSTs to /oauth/logout with same-origin credentials and reloads', async () => {
    const mockFetch = vi.fn(async () => ({ ok: true })) as unknown as typeof fetch;
    const reload = vi.fn();

    await performLogout('', mockFetch, reload);

    expect(mockFetch).toHaveBeenCalledWith('/oauth/logout', {
      method: 'POST',
      credentials: 'same-origin',
    });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('reloads even if the logout POST rejects', async () => {
    const mockFetch = vi.fn(async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    const reload = vi.fn();

    await expect(performLogout('/app', mockFetch, reload)).rejects.toThrow('offline');
    expect(mockFetch).toHaveBeenCalledWith('/app/oauth/logout', {
      method: 'POST',
      credentials: 'same-origin',
    });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('clears legacy admin PAT, awesomeue_session, and awesomeue_avatar_url on logout', async () => {
    const store = new Map<string, string>([
      ['awesomeue_gh_pat', 'ghp_test123'],
      ['awesomeue_session', '1'],
      ['awesomeue_avatar_url', 'https://example.com/a.png'],
    ]);
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    };
    const mockFetch = vi.fn(async () => ({ ok: true })) as unknown as typeof fetch;
    const reload = vi.fn();

    await performLogout('', mockFetch, reload, storage);

    expect(store.has('awesomeue_gh_pat')).toBe(false);
    expect(store.has('awesomeue_session')).toBe(false);
    expect(store.has('awesomeue_avatar_url')).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('hasSignedInHint and consumeAuthErrorFromUrl', () => {
  it('detects au_signed_in=1 only when present as a cookie', () => {
    expect(hasSignedInHint('')).toBe(false);
    expect(hasSignedInHint('theme=dark; other=1')).toBe(false);
    expect(hasSignedInHint('au_signed_in=0')).toBe(false);
    expect(hasSignedInHint('theme=dark; au_signed_in=1; foo=bar')).toBe(true);
  });

  it('maps known authError codes to fixed messages and never echoes arbitrary URL text', () => {
    expect(consumeAuthErrorFromUrl('')).toBeNull();
    expect(consumeAuthErrorFromUrl('?q=ue5')).toBeNull();
    expect(consumeAuthErrorFromUrl('?q=ue5&authError=cancelled')).toEqual({
      message: 'Sign-in was cancelled.',
      cleanedSearch: '?q=ue5',
    });
    expect(consumeAuthErrorFromUrl('?authError=lookup_failed')).toEqual({
      message: 'Could not find that ATProto handle or PDS. Please check it and try again.',
      cleanedSearch: '',
    });
    expect(consumeAuthErrorFromUrl('?authError=expired')).toEqual({
      message: 'Sign-in session expired. Please try again.',
      cleanedSearch: '',
    });

    const crafted =
      '?authError=Your%20account%20is%20locked.%20Email%20support%40evil.example%20to%20restore%20it.';
    expect(consumeAuthErrorFromUrl(crafted)).toEqual({
      message: 'Sign-in failed. Please try again.',
      cleanedSearch: '',
    });
    expect(consumeAuthErrorFromUrl('?authError=toString')).toEqual({
      message: 'Sign-in failed. Please try again.',
      cleanedSearch: '',
    });
  });

  it('clearLegacyAuthState safely handles null storage', () => {
    expect(() => clearLegacyAuthState(null)).not.toThrow();
  });
});

describe('forgetLegacyAdminPat', () => {
  it('given a browser holding the retired admin PAT, then only that key is removed', () => {
    const store = new Map([
      ['awesomeue_gh_pat', 'github_pat_old'],
      ['awesomeue_avatar_url', 'https://a.png'],
    ]);
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    };
    forgetLegacyAdminPat(storage);
    expect([...store.keys()]).toEqual(['awesomeue_avatar_url']);
  });

  it('given storage that cannot be used, then it does not throw', () => {
    const blocked = {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    expect(() => forgetLegacyAdminPat(blocked)).not.toThrow();
    expect(() => forgetLegacyAdminPat(null)).not.toThrow();
  });
});
