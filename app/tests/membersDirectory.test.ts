import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  buildMemberProfileHref,
  type CommunityMemberEntry,
  fetchCommunityMembers,
  resolveMemberDisplayName,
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
    expect(membersAstro).toContain('fetchPublicBskyProfile');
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
    expect(profileAstro).toContain("new URLSearchParams(window.location.search).get('did')");
    expect(profileAstro).toContain('fetchSavedProfile(base, targetDid)');
    expect(profileAstro).toContain('fetchPublicBskyProfile(targetDid)');
  });

  it('index.astro imports fetchCommunityMembers and merges live members into #maintainer-results and searchFields', () => {
    const indexAstro = readFileSync(
      path.resolve(process.cwd(), 'src/pages/index.astro'),
      'utf8',
    );
    expect(indexAstro).toContain('fetchCommunityMembers');
    expect(indexAstro).toContain('buildMemberProfileHref');
    expect(indexAstro).toContain('resolveMemberDisplayName');
    expect(indexAstro).toContain('fetchCommunityMembers(base).then');
    expect(indexAstro).toContain('maintainerGridEl.appendChild(card)');
    expect(indexAstro).toContain('maintainerCards.push(card)');
    expect(indexAstro).toContain('ds.owner = appendUniqueTokens');
    expect(indexAstro).toContain('ds.author = appendUniqueTokens');
  });
});
