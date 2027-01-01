import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFeedToast, TOAST_DURATION_MS } from '../src/lib/feedToast.js';
import {
  addToStackTarget,
  bookmarkFailureMessage,
  bookmarkToast,
  cardLink,
  cardMenuMessage,
  hiddenFeedEntryFor,
  showsUnderFilter,
  undergroundPinLabel,
  undergroundPinPlacement,
  undergroundPinToast,
} from '../src/lib/homeFeedInteractions.js';
import {
  formatMemberMeta,
  memberAvatarSrc,
  memberMonogram,
  ownsOrContributes,
} from '../src/lib/homeCommunityMembers.js';
import { stackCardContent } from '../src/lib/homeStackCards.js';
import type { CommunityStackItem } from '../src/lib/communityCollections.js';
import type { CommunityMemberEntry } from '../src/lib/membersDirectory.js';

const card = (attrs: Record<string, string>) => ({ getAttribute: (name: string) => attrs[name] ?? null });

describe('feed toast', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows a message and hides it after the toast duration', () => {
    vi.useFakeTimers();
    const el = { textContent: '', hidden: true };
    const notify = createFeedToast(el);

    notify('Saved');
    expect(el).toEqual({ textContent: 'Saved', hidden: false });

    vi.advanceTimersByTime(TOAST_DURATION_MS - 1);
    expect(el.hidden).toBe(false);
    vi.advanceTimersByTime(1);
    expect(el.hidden).toBe(true);
    expect(TOAST_DURATION_MS).toBe(2800);
  });

  it('restarts the wait when a new message arrives', () => {
    vi.useFakeTimers();
    const el = { textContent: '', hidden: true };
    const notify = createFeedToast(el);

    notify('One');
    vi.advanceTimersByTime(2000);
    notify('Two');
    vi.advanceTimersByTime(2000);
    expect(el).toEqual({ textContent: 'Two', hidden: false });
    vi.advanceTimersByTime(800);
    expect(el.hidden).toBe(true);
  });

  it('does nothing without a toast element', () => {
    expect(() => createFeedToast(null)('ignored')).not.toThrow();
  });
});

describe('feed tab filter', () => {
  it('shows every card under "all" and only matching kinds under a tab', () => {
    expect(showsUnderFilter('news', 'all', false)).toBe(true);
    expect(showsUnderFilter('resource', 'resource', false)).toBe(true);
    expect(showsUnderFilter('news', 'resource', false)).toBe(false);
    expect(showsUnderFilter(null, 'resource', false)).toBe(false);
  });

  it('never shows a card the visitor hid', () => {
    expect(showsUnderFilter('news', 'all', true)).toBe(false);
    expect(showsUnderFilter('resource', 'resource', true)).toBe(false);
  });
});

describe('card links', () => {
  it('resolves the card detail link against the origin, else uses the current address', () => {
    expect(cardLink(card({ 'data-detail-href': '/resources/x/' }), 'https://site.test/now', 'https://site.test')).toBe(
      'https://site.test/resources/x/',
    );
    expect(cardLink(card({}), 'https://site.test/now?a=1', 'https://site.test')).toBe('https://site.test/now?a=1');
  });
});

describe('card menu messages', () => {
  it('explains why a card is shown, with a fallback', () => {
    expect(cardMenuMessage('why', card({ 'data-reason': 'Trending' }))).toBe('Trending');
    expect(cardMenuMessage('why', card({}))).toBe('Recommended from the catalog');
  });

  it('names the author and tag, with fallbacks', () => {
    expect(cardMenuMessage('follow', card({ 'data-author': 'alice' }))).toBe('Following alice');
    expect(cardMenuMessage('follow', card({}))).toBe('Following creator');
    expect(cardMenuMessage('block-author', card({ 'data-author': 'alice' }))).toBe('Blocked alice');
    expect(cardMenuMessage('block-author', card({}))).toBe('Blocked creator');
    expect(cardMenuMessage('block-tag', card({ 'data-primary-tag': 'AI' }))).toBe('Muted #AI');
    expect(cardMenuMessage('block-tag', card({}))).toBe('Muted #tag');
  });

  it('confirms reports and translation requests, and has nothing for other actions', () => {
    expect(cardMenuMessage('report', card({}))).toBe('Reported for review');
    expect(cardMenuMessage('translate', card({}))).toBe('Translation requested');
    expect(cardMenuMessage('hide', card({}))).toBeNull();
    expect(cardMenuMessage('unknown', card({}))).toBeNull();
  });
});

describe('add to stack target', () => {
  it('uses the subject URL, then the external URL, then the detail page on this origin', () => {
    expect(
      addToStackTarget(card({ 'data-title': 'Kit', 'data-subject-url': 'https://github.com/a/b', 'data-external-url': 'https://x' }), 'https://site.test'),
    ).toEqual({ title: 'Kit', subjectUrl: 'https://github.com/a/b' });
    expect(addToStackTarget(card({ 'data-title': 'Kit', 'data-external-url': 'https://x.test/' }), 'https://site.test')).toEqual({
      title: 'Kit',
      subjectUrl: 'https://x.test/',
    });
    expect(addToStackTarget(card({ 'data-detail-href': '/news/#a' }), 'https://site.test')).toEqual({
      title: 'Item',
      subjectUrl: 'https://site.test/news/#a',
    });
  });

  it('gives nothing when the card has no link at all', () => {
    expect(addToStackTarget(card({ 'data-title': 'Kit' }), 'https://site.test')).toBeNull();
  });
});

describe('hidden feed entry', () => {
  it('records the card id, title, kind, link and author', () => {
    expect(
      hiddenFeedEntryFor(
        card({
          'data-card-id': 'resource-x',
          'data-title': 'X',
          'data-card-kind': 'resource',
          'data-detail-href': '/resources/x/',
          'data-author': 'alice',
        }),
        '/app',
      ),
    ).toEqual({ id: 'resource-x', title: 'X', kind: 'resource', detailHref: '/resources/x/', authorName: 'alice' });
  });

  it('falls back to the id as title, "item" as kind and the site home as link', () => {
    expect(hiddenFeedEntryFor(card({ 'data-card-id': 'news-1' }), '/app')).toEqual({
      id: 'news-1',
      title: 'news-1',
      kind: 'item',
      detailHref: '/app/',
      authorName: '',
    });
  });

  it('records nothing for a card without an id', () => {
    expect(hiddenFeedEntryFor(card({ 'data-title': 'X' }), '')).toBeNull();
  });
});

describe('bookmark messages', () => {
  it('confirms saving and removing', () => {
    expect(bookmarkToast(true)).toBe('Saved to Read Later');
    expect(bookmarkToast(false)).toBe('Removed from Read Later');
  });

  it('asks a signed-out visitor to sign in, else shows the server message or a generic one', () => {
    expect(bookmarkFailureMessage({ status: 401, message: 'Unauthorized' })).toBe('Sign in on your Profile to save Read Later');
    expect(bookmarkFailureMessage({ status: 429, message: 'Slow down' })).toBe('Slow down');
    expect(bookmarkFailureMessage({ status: 500 })).toBe('Could not update Read Later');
    expect(bookmarkFailureMessage({ status: 500, message: '' })).toBe('Could not update Read Later');
  });
});

describe('UE Underground pin', () => {
  it('labels the menu item and the toast by the new state', () => {
    expect(undergroundPinLabel(true)).toBe('Unpin from #1');
    expect(undergroundPinLabel(false)).toBe('Pin to #1');
    expect(undergroundPinToast(true)).toBe('UE Underground pinned to #1');
    expect(undergroundPinToast(false)).toBe('UE Underground unpinned from #1');
  });

  interface Node {
    id: string;
    next: Node | null;
  }
  const strip = (...ids: string[]): Node[] => {
    const nodes = ids.map((id) => ({ id, next: null as Node | null }));
    nodes.forEach((n, i) => (n.next = nodes[i + 1] ?? null));
    return nodes;
  };
  const next = (n: Node) => n.next;

  it('when pinned, moves the card before the first card unless it is already first', () => {
    const [a, ug, b] = strip('a', 'ug', 'b');
    expect(undergroundPinPlacement([a, ug, b], ug, true, next)).toEqual({ before: a });
    expect(undergroundPinPlacement([ug, a, b], ug, true, next)).toBeNull();
  });

  it('when unpinned, moves the card right after the first other card unless it is already there', () => {
    const [ug, a, b] = strip('ug', 'a', 'b');
    expect(undergroundPinPlacement([ug, a, b], ug, false, next)).toEqual({ before: b });
    const [c, ug2, d] = strip('c', 'ug', 'd');
    expect(undergroundPinPlacement([c, ug2, d], ug2, false, next)).toBeNull();
  });

  it('when unpinned and the first other card is last, moves the card to the end', () => {
    const [ug, a] = strip('ug', 'a');
    expect(undergroundPinPlacement([ug, a], ug, false, next)).toEqual({ before: null });
  });

  it('when unpinned and it is the only card, leaves it', () => {
    const [ug] = strip('ug');
    expect(undergroundPinPlacement([ug], ug, false, next)).toBeNull();
  });
});

function member(overrides: Partial<CommunityMemberEntry> & Pick<CommunityMemberEntry, 'did'>): CommunityMemberEntry {
  return {
    handle: null,
    displayName: null,
    bio: null,
    avatarUrl: null,
    bannerUrl: null,
    websiteUrl: null,
    ueVersions: [],
    platforms: [],
    githubLogin: null,
    isMaintainer: false,
    updatedAt: null,
    ...overrides,
  };
}

describe('community maintainer cards', () => {
  it('labels a member by handle, else GitHub login, else DID, with their role', () => {
    expect(formatMemberMeta(member({ did: 'did:plc:a', handle: ' @alice.bsky.social ', githubLogin: 'al', isMaintainer: true }))).toBe(
      '@alice.bsky.social · Maintainer',
    );
    expect(formatMemberMeta(member({ did: 'did:plc:a', handle: '  ', githubLogin: ' al ' }))).toBe('@al · Member');
    expect(formatMemberMeta(member({ did: 'did:plc:a' }))).toBe('did:plc:a · Member');
  });

  it('uses the member avatar, else their GitHub avatar, else none', () => {
    expect(memberAvatarSrc(member({ did: 'd', avatarUrl: ' https://cdn.test/a.png ', githubLogin: 'al' }))).toBe('https://cdn.test/a.png');
    expect(memberAvatarSrc(member({ did: 'd', avatarUrl: ' ', githubLogin: 'a l' }))).toBe('https://github.com/a%20l.png?size=96');
    expect(memberAvatarSrc(member({ did: 'd' }))).toBe('');
  });

  it('makes a monogram from the first two words, else the first two letters', () => {
    expect(memberMonogram('zan mono gram')).toBe('ZM');
    expect(memberMonogram('  Zan   Mono ')).toBe('ZM');
    expect(memberMonogram('alice')).toBe('AL');
    expect(memberMonogram('did:plc:x')).toBe('DI');
  });

  it('matches a GitHub login against owner tokens and comma-separated contributors', () => {
    expect(ownsOrContributes('fixture-cams cam wizard', '', 'fixture-cams')).toBe(true);
    expect(ownsOrContributes('Other', 'a, Fixture-Cams ,b', 'fixture-cams')).toBe(true);
    expect(ownsOrContributes('fixture-camsx', 'fixture-cam', 'fixture-cams')).toBe(false);
    expect(ownsOrContributes(undefined, undefined, 'fixture-cams')).toBe(false);
  });
});

function stack(overrides: Partial<CommunityStackItem> = {}): CommunityStackItem {
  return {
    atUri: 'at://did:plc:s/org.awesomeunreal.stack/1',
    authorDid: 'did:plc:s',
    authorHandle: 'stacker.bsky.social',
    authorDisplayName: 'Stacker',
    authorAvatarUrl: null,
    authorGithubLogin: null,
    name: 'Kit',
    description: null,
    targetUeVersion: null,
    items: [{ subjectUrl: 'https://github.com/a/b' }, { subjectUrl: 'https://github.com/c/d' }],
    isPublic: true,
    createdAt: '2026-12-20T10:00:00Z',
    ...overrides,
  };
}

describe('community stack cards', () => {
  it('links to the stack page, names the author and handle, and counts plugins with the UE target', () => {
    expect(stackCardContent(stack({ targetUeVersion: '5.4' }), '/app')).toEqual({
      detailHref: '/app/stacks/?stack=at%3A%2F%2Fdid%3Aplc%3As%2Forg.awesomeunreal.stack%2F1',
      author: 'Stacker',
      handle: '@stacker.bsky.social',
      primaryTag: 'Project Stack',
      metaText: '2 plugins · UE 5.4+',
      countText: '2 plugins',
    });
  });

  it('given one plugin and no UE target, then the count is singular in the meta line', () => {
    const content = stackCardContent(stack({ items: [{ subjectUrl: 'https://github.com/a/b' }] }), '');
    expect(content.metaText).toBe('1 plugin');
    expect(content.countText).toBe('1 plugins');
  });

  it('falls back from display name to handle to @community, and shows the author when there is no handle', () => {
    expect(stackCardContent(stack({ authorDisplayName: null, authorHandle: '@bob.test' }), '')).toMatchObject({
      author: '@bob.test',
      handle: '@bob.test',
    });
    expect(stackCardContent(stack({ authorDisplayName: 'Carol', authorHandle: null }), '')).toMatchObject({
      author: 'Carol',
      handle: 'Carol',
    });
    expect(stackCardContent(stack({ authorDisplayName: null, authorHandle: null }), '')).toMatchObject({
      author: '@community',
      handle: '@community',
    });
  });
});
