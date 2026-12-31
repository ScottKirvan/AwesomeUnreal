import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  appendUniqueTokens,
  buildMemberProfileHref,
  type CommunityMemberEntry,
  fetchCommunityMembers,
  resolveMemberDisplayName,
  resolveMissingMemberProfiles,
} from '../src/lib/membersDirectory.js';

function makeMember(overrides: Partial<CommunityMemberEntry> = {}): CommunityMemberEntry {
  return {
    did: 'did:plc:alice123',
    handle: 'alice.bsky.social',
    displayName: 'Alice Unreal',
    bio: 'Building Unreal Engine plugins',
    avatarUrl: 'https://cdn.example.com/alice.webp',
    bannerUrl: null,
    websiteUrl: null,
    ueVersions: ['5.7'],
    platforms: ['Win64'],
    githubLogin: null,
    isMaintainer: false,
    updatedAt: '2026-12-25T10:00:00.000Z',
    ...overrides,
  };
}

describe('membersDirectory client helpers', () => {
  it('fetchCommunityMembers calls GET /api/members and returns parsed members', async () => {
    const member = makeMember();
    const okFetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ ok: true, members: [member] }),
    })) as unknown as typeof fetch;

    const result = await fetchCommunityMembers('/app/', okFetch);
    expect(okFetch).toHaveBeenCalledWith('/app/api/members', {
      credentials: 'same-origin',
    });
    expect(result).toEqual([member]);
  });

  it('fetchCommunityMembers returns [] cleanly on 404, non-OK, invalid JSON, or network error', async () => {
    const notFoundFetch = vi.fn(async () => ({ ok: false, status: 404 })) as unknown as typeof fetch;
    expect(await fetchCommunityMembers('', notFoundFetch)).toEqual([]);

    const badPayloadFetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ ok: true }),
    })) as unknown as typeof fetch;
    expect(await fetchCommunityMembers('', badPayloadFetch)).toEqual([]);

    const offlineFetch = vi.fn(async () => {
      throw new Error('Network error');
    }) as unknown as typeof fetch;
    expect(await fetchCommunityMembers('', offlineFetch)).toEqual([]);
  });

  it('resolveMemberDisplayName falls back through displayName -> handle -> githubLogin -> did', () => {
    expect(resolveMemberDisplayName(makeMember())).toBe('Alice Unreal');
    expect(
      resolveMemberDisplayName(makeMember({ displayName: null, handle: '@alice.bsky.social' })),
    ).toBe('alice.bsky.social');
    expect(
      resolveMemberDisplayName(
        makeMember({ displayName: null, handle: null, githubLogin: 'AliceUE' }),
      ),
    ).toBe('AliceUE');
    expect(
      resolveMemberDisplayName(makeMember({ displayName: null, handle: null, githubLogin: null })),
    ).toBe('did:plc:alice123');
  });

  it('buildMemberProfileHref builds /profile/?did=... URL with normalized base', () => {
    const member = makeMember({ did: 'did:plc:alice:123' });
    expect(buildMemberProfileHref('', member)).toBe('/profile/?did=did%3Aplc%3Aalice%3A123');
    expect(buildMemberProfileHref('/AwesomeUnreal/', member)).toBe(
      '/AwesomeUnreal/profile/?did=did%3Aplc%3Aalice%3A123',
    );
  });

  it('resolveMissingMemberProfiles fills missing handle, displayName, bio, and avatarUrl via public Bluesky profile', async () => {
    const incomplete = makeMember({
      did: 'did:plc:scott123',
      handle: null,
      displayName: null,
      bio: null,
      avatarUrl: null,
    });
    const complete = makeMember({
      did: 'did:plc:complete456',
      handle: 'complete.bsky.social',
      displayName: 'Complete User',
      bio: 'Already has everything',
      avatarUrl: 'https://cdn.example.com/complete.webp',
    });
    const partial = makeMember({
      did: 'did:plc:partial789',
      handle: 'partial.bsky.social',
      displayName: 'Existing Name',
      bio: 'Existing Bio',
      avatarUrl: null,
    });

    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('did%3Aplc%3Ascott123')) {
        return {
          ok: true,
          json: async () => ({
            handle: 'scottkirvan.com',
            displayName: 'Scott Kirvan',
            description: 'Unreal Engine developer',
            avatar: 'https://cdn.bsky.app/scott.jpg',
          }),
        };
      }
      if (url.includes('did%3Aplc%3Apartial789')) {
        return {
          ok: true,
          json: async () => ({
            handle: 'other.bsky.social',
            displayName: 'Other Name',
            description: 'Other Bio',
            avatar: 'https://cdn.bsky.app/partial.jpg',
          }),
        };
      }
      return { ok: false, status: 404 };
    }) as unknown as typeof fetch;

    const result = await resolveMissingMemberProfiles([incomplete, complete, partial], mockFetch);

    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(result[0]).toMatchObject({
      did: 'did:plc:scott123',
      handle: 'scottkirvan.com',
      displayName: 'Scott Kirvan',
      bio: 'Unreal Engine developer',
      avatarUrl: 'https://cdn.bsky.app/scott.jpg',
    });
    expect(result[1]).toEqual(complete);
    expect(result[2]).toMatchObject({
      handle: 'partial.bsky.social',
      displayName: 'Existing Name',
      bio: 'Existing Bio',
      avatarUrl: 'https://cdn.bsky.app/partial.jpg',
    });
  });

  it('resolveMissingMemberProfiles handles rejected or failed public profile lookups cleanly', async () => {
    const incomplete = makeMember({
      did: 'did:plc:offline123',
      handle: null,
      displayName: null,
      avatarUrl: null,
    });

    const offlineFetch = vi.fn(async () => {
      throw new Error('Network error');
    }) as unknown as typeof fetch;

    const result = await resolveMissingMemberProfiles([incomplete], offlineFetch);
    expect(result).toEqual([incomplete]);
  });
});

describe('members.astro and profile.astro live hydration hooks', () => {
  it('members.astro imports and calls fetchCommunityMembers, buildMemberProfileHref, and resolveMemberDisplayName', () => {
    const membersAstro = readFileSync(
      path.resolve(process.cwd(), 'src/pages/members.astro'),
      'utf8',
    );
    expect(membersAstro).toContain('data-base={base}');
    expect(membersAstro).toContain('fetchCommunityMembers');
    expect(membersAstro).toContain('buildMemberProfileHref');
    expect(membersAstro).toContain('resolveMemberDisplayName');
    expect(membersAstro).toContain("card.dataset.claimed = '1'");
    expect(membersAstro).toContain('hydrateCommunityMembers');
    expect(membersAstro).toContain('updateFeaturedMembers');
    expect(membersAstro).toContain("Number(b.dataset.claimed === '1') - Number(a.dataset.claimed === '1')");
    expect(membersAstro).toContain('resolveMissingMemberProfiles');
    expect(membersAstro).toContain('data-plugin-thumbs');
    expect(membersAstro).toContain('mini-plugin-strip');
    expect(membersAstro).toContain('featured-card-foot');
    expect(membersAstro).toContain('is-hydrating');
    expect(membersAstro).toContain('600');
  });

  it('profile.astro supports ?did= query param for viewing other member profiles', () => {
    const profileAstro = readFileSync(
      path.resolve(process.cwd(), 'src/pages/profile.astro'),
      'utf8',
    );
    expect(profileAstro).toContain("params.get('did')");
    expect(profileAstro).toContain('fetchSavedProfile(base, targetDid)');
    expect(profileAstro).not.toContain('fetchPublicBskyProfile');
  });

  it('index.astro imports fetchCommunityMembers and merges live members into #maintainer-results and searchFields', () => {
    const indexAstro = readFileSync(
      path.resolve(process.cwd(), 'src/pages/explore/index.astro'),
      'utf8',
    );
    expect(indexAstro).toContain('fetchCommunityMembers');
    expect(indexAstro).toContain('resolveMissingMemberProfiles');
    expect(indexAstro).toContain('buildMemberProfileHref');
    expect(indexAstro).toContain('resolveMemberDisplayName');
    expect(indexAstro).toContain('fetchCommunityMembers(base).then');
    expect(indexAstro).toContain('await resolveMissingMemberProfiles(liveMembers)');
    expect(indexAstro).toContain('maintainerGridEl.appendChild(card)');
    expect(indexAstro).toContain('maintainerCards.push(card)');
    expect(indexAstro).toContain('ds.owner = appendUniqueTokens');
    expect(indexAstro).toContain('ds.author = appendUniqueTokens');
  });

  it('appendUniqueTokens appends only non-empty, non-duplicate tokens', () => {
    expect(appendUniqueTokens('scottkirvan', ['Scott Kirvan', 'scottkirvan', '', 'scott.bsky'])).toBe(
      'scottkirvan Scott Kirvan scott.bsky',
    );
    expect(appendUniqueTokens(undefined, ['alice', 'alice'])).toBe('alice');
  });

  it('index.astro imports fetchCommunityMembers and merges live members into #maintainer-grid and searchFields', () => {
    const homeAstro = readFileSync(
      path.resolve(process.cwd(), 'src/pages/index.astro'),
      'utf8',
    );
    expect(homeAstro).toContain('id="maintainer-results"');
    expect(homeAstro).toContain('id="maintainer-grid"');
    expect(homeAstro).toContain('id="news-results"');
    expect(homeAstro).toContain('class="news-search-grid"');
    expect(homeAstro).toContain('fetchCommunityMembers');
    expect(homeAstro).toContain('resolveMissingMemberProfiles');
    expect(homeAstro).toContain('buildMemberProfileHref');
    expect(homeAstro).toContain('resolveMemberDisplayName');
    expect(homeAstro).toContain('appendUniqueTokens');
    expect(homeAstro).toContain('maintainerGridEl.appendChild(card)');
    expect(homeAstro).toContain('maintainerCards.push(card)');
    expect(homeAstro).toContain('ds.owner = appendUniqueTokens');
    expect(homeAstro).toContain('ds.author = appendUniqueTokens');
  });
});
