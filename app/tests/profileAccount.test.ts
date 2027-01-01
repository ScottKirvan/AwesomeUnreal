import { describe, expect, it } from 'vitest';
import { dayCountLabel, streakCellTitle } from '../src/lib/accountActivity.js';
import { apiKeyMetaLine, apiKeyStatus, newApiKeyRequest } from '../src/lib/accountApiKeys.js';
import { editReviewHref, myReviewsUrl, reviewStars, reviewTitle } from '../src/lib/accountReviews.js';
import { newStackRequest, stackHref, stackMetaLine, stackStripImages, stackVisibility } from '../src/lib/accountStacks.js';
import { accountViewAddress, initialAccountView, isAccountView } from '../src/lib/accountViews.js';
import {
  ALL_WATCHED_RESOURCES,
  feedQueryBadges,
  newFeedRequest,
  newWebhookRequest,
  notificationBadgeText,
  notificationHref,
  opensInNewTab,
  webhookSourceLabel,
} from '../src/lib/accountWatchlist.js';
import {
  formatShortDate,
  parseJsonRecord,
  publishedReviewHref,
  publishedReviewLabel,
  resourceFor,
  subjectLinkText,
} from '../src/lib/collectionCards.js';
import {
  isMaintainerAccount,
  maintainerResourceHref,
  settingsIdentity,
  viewedMemberSubject,
} from '../src/lib/profileAccountPage.js';

const ORBIT = { id: 'orbit-1', name: 'OrbitCameraKit', href: '/resources/orbit-1/' };
const ORBIT_URL = 'https://github.com/fixture-cams/OrbitCameraKit';

describe('account views', () => {
  it('given a ?view= naming any account view, then that view opens; otherwise the public profile', () => {
    for (const view of ['edit', 'resources', 'stacks', 'reviews', 'bookmarks', 'watchlist', 'activity', 'settings']) {
      expect(initialAccountView(`?view=${view}`)).toBe(view);
    }
    expect(initialAccountView('')).toBe('public');
    expect(initialAccountView('?view=admin')).toBe('public');
    expect(initialAccountView('?view=')).toBe('public');
    expect(isAccountView(null)).toBe(false);
  });

  it('given a view, then the address records it, keeping other parameters and the hash, and drops it for the public view', () => {
    expect(accountViewAddress('https://x.test/profile/?did=a#top', 'settings')).toBe('/profile/?did=a&view=settings#top');
    expect(accountViewAddress('https://x.test/profile/?view=settings', 'edit')).toBe('/profile/?view=edit');
    expect(accountViewAddress('https://x.test/profile/?view=settings', 'public')).toBe('/profile/');
  });
});

describe('shared collection card helpers', () => {
  it('formats dates as a medium US date and gives nothing for a missing or bad date', () => {
    expect(formatShortDate('2026-12-15T12:00:00.000Z')).toBe('Dec 15, 2026');
    expect(formatShortDate('')).toBe('');
    expect(formatShortDate('not a date')).toBe('');
  });

  it('shows subject links without their scheme', () => {
    expect(subjectLinkText('https://github.com/a/b')).toBe('github.com/a/b');
    expect(subjectLinkText('HTTP://example.com')).toBe('example.com');
  });

  it('reads a JSON data block, falling back to an empty record when it is missing or malformed', () => {
    expect(parseJsonRecord<string>('{"a":"b"}')).toEqual({ a: 'b' });
    expect(parseJsonRecord<string>(undefined)).toEqual({});
    expect(parseJsonRecord<string>('{oops')).toEqual({});
  });

  it('finds a listing by subject URL however the URL is written, and links to its published reviews', () => {
    const map = { [ORBIT_URL]: ORBIT };
    expect(resourceFor(map, 'http://www.GitHub.com/fixture-cams/OrbitCameraKit.git/')).toEqual(ORBIT);
    expect(resourceFor(map, 'https://github.com/someone/else')).toBeUndefined();
    expect(publishedReviewHref(ORBIT)).toBe('/resources/orbit-1/#community-reviews');
    expect(publishedReviewLabel(ORBIT)).toBe('Published review on OrbitCameraKit →');
  });
});

describe('My Stacks', () => {
  it('links a stack to its card view on /stacks/', () => {
    expect(stackHref('/base', 'at://did:plc:a/org.awesomeunreal.stack/s1')).toBe(
      '/base/stacks/?stack=at%3A%2F%2Fdid%3Aplc%3Aa%2Forg.awesomeunreal.stack%2Fs1',
    );
  });

  it('fills five strip slots with the pictures of the first items that have one', () => {
    const images = { [ORBIT_URL]: 'orbit.png' };
    expect(stackStripImages({ items: [{ subjectUrl: 'https://x.test/none' }, { subjectUrl: `${ORBIT_URL}/` }] }, images)).toEqual([
      undefined,
      'orbit.png',
      undefined,
      undefined,
      undefined,
    ]);
    const six = Array.from({ length: 6 }, () => ({ subjectUrl: ORBIT_URL }));
    expect(stackStripImages({ items: six }, images)).toHaveLength(5);
  });

  it('treats a stack as public unless it says otherwise, offering the opposite change', () => {
    expect(stackVisibility({ isPublic: undefined })).toEqual({
      isPublic: true,
      badgeText: 'Public',
      badgeClass: 'collection-badge collection-badge-green',
      toggleLabel: 'Make Private',
    });
    expect(stackVisibility({ isPublic: false })).toEqual({
      isPublic: false,
      badgeText: 'Private',
      badgeClass: 'collection-badge stack-badge-private',
      toggleLabel: 'Make Public',
    });
  });

  it('counts items, singular for one, and adds the update date when there is one', () => {
    expect(stackMetaLine({ items: [], createdAt: '' })).toBe('0 items');
    expect(stackMetaLine({ items: [{ subjectUrl: ORBIT_URL }], createdAt: '2026-12-16T12:00:00.000Z' })).toBe(
      '1 item · Updated Dec 16, 2026',
    );
  });

  it('given the New Stack fields, then the request is trimmed, leaves out empty optional fields and starts empty', () => {
    expect(newStackRequest({ name: '  Kit ', targetUeVersion: ' 5.5 ', description: ' ', isPublic: false })).toEqual({
      ok: true,
      input: { name: 'Kit', targetUeVersion: '5.5', isPublic: false, items: [] },
    });
    expect(newStackRequest({ name: '   ', targetUeVersion: '', description: '', isPublic: true })).toEqual({
      ok: false,
      message: 'Stack name is required.',
    });
  });
});

describe('Watchlist and staff alerts', () => {
  it('labels notifications by kind', () => {
    expect(notificationBadgeText('release')).toBe('Release');
    expect(notificationBadgeText('review')).toBe('Review');
    expect(notificationBadgeText('update')).toBe('Update');
  });

  it('links a notification to its own URL, else its listing, else the watched subject', () => {
    expect(notificationHref('', { url: 'https://x.test/r', resourceId: 'orbit-1', subjectUrl: ORBIT_URL })).toBe('https://x.test/r');
    expect(notificationHref('/b', { url: undefined, resourceId: 'orbit-1', subjectUrl: ORBIT_URL })).toBe('/b/resources/orbit-1/');
    expect(notificationHref('', { url: undefined, resourceId: undefined, subjectUrl: ORBIT_URL })).toBe(ORBIT_URL);
  });

  it('opens a notification link in a new tab only when it leads to another site', () => {
    const site = 'https://awesomeunreal.scottkirvan.com';
    expect(opensInNewTab('/resources/orbit-1/', site)).toBe(false);
    expect(opensInNewTab(`${site}/resources/orbit-1/`, site)).toBe(false);
    expect(opensInNewTab('https://github.com/a/b/releases/tag/v2', site)).toBe(true);
    expect(opensInNewTab('https://staging.awesomeunreal.scottkirvan.com/resources/orbit-1/', site)).toBe(true);
  });

  it('badges a saved feed with its query and UE versions', () => {
    expect(feedQueryBadges({ query: { q: 'replication', ueVersions: ['5.5', '5.4'] } })).toEqual([
      { text: 'q: replication', className: 'collection-badge' },
      { text: 'UE 5.5, UE 5.4', className: 'collection-badge collection-badge-green' },
    ]);
    expect(feedQueryBadges({ query: { ueVersions: [] } })).toEqual([]);
  });

  it('says where a webhook is routed: all watches, a named feed, or a feed that is gone', () => {
    const feeds = new Map([['at://f1', { name: 'Networking' }]]);
    expect(webhookSourceLabel({ feedAtUri: null }, feeds)).toBe(ALL_WATCHED_RESOURCES);
    expect(webhookSourceLabel({ feedAtUri: 'at://f1' }, feeds)).toBe('Feed: Networking');
    expect(webhookSourceLabel({ feedAtUri: 'at://gone' }, feeds)).toBe('Feed: at://gone');
  });

  it('given the New Saved Feed fields, then the request is trimmed and splits UE versions on commas', () => {
    expect(newFeedRequest({ name: ' Net ', query: ' rep ', ueVersions: '5.5, ,5.4 ' })).toEqual({
      ok: true,
      input: { name: 'Net', query: { q: 'rep', ueVersions: ['5.5', '5.4'] } },
    });
    expect(newFeedRequest({ name: 'Net', query: ' ', ueVersions: '' })).toEqual({ ok: true, input: { name: 'Net', query: {} } });
    expect(newFeedRequest({ name: ' ', query: 'x', ueVersions: '' })).toEqual({ ok: false, message: 'Feed name is required.' });
  });

  it('given the Add Discord Webhook fields, then no feed means all watched resources', () => {
    expect(newWebhookRequest({ webhookUrl: ' https://d.test/w ', feedAtUri: '' })).toEqual({
      ok: true,
      input: { webhookUrl: 'https://d.test/w', feedAtUri: null },
    });
    expect(newWebhookRequest({ webhookUrl: 'https://d.test/w', feedAtUri: 'at://f1' })).toEqual({
      ok: true,
      input: { webhookUrl: 'https://d.test/w', feedAtUri: 'at://f1' },
    });
    expect(newWebhookRequest({ webhookUrl: ' ', feedAtUri: '' })).toEqual({ ok: false, message: 'Discord webhook URL is required.' });
  });
});

describe('My Reviews', () => {
  it('shows five stars filled to the rounded rating, and none without a 1–5 rating', () => {
    expect(reviewStars(4)).toBe('★★★★☆');
    expect(reviewStars(2.6)).toBe('★★★☆☆');
    expect(reviewStars(null)).toBeNull();
    expect(reviewStars(0)).toBeNull();
    expect(reviewStars(6)).toBeNull();
  });

  it('titles an untitled review Community Review', () => {
    expect(reviewTitle({ title: '  Solid ' })).toBe('Solid');
    expect(reviewTitle({ title: '  ' })).toBe('Community Review');
    expect(reviewTitle({ title: null })).toBe('Community Review');
  });

  it('asks for the member\'s reviews by DID and edits a review from its listing', () => {
    expect(myReviewsUrl('/b', 'did:plc:a')).toBe('/b/api/reviews?authorDid=did%3Aplc%3Aa');
    expect(editReviewHref('/b', 'orbit 1')).toBe('/b/write-review/?id=orbit%201');
  });
});

describe('Activity', () => {
  it('counts streak days and grid actions, singular for one', () => {
    expect(dayCountLabel(1)).toBe('1 day');
    expect(dayCountLabel(0)).toBe('0 days');
    expect(streakCellTitle({ date: '2026-12-18', count: 1 })).toBe('2026-12-18: 1 action');
    expect(streakCellTitle({ date: '2026-12-18', count: 3 })).toBe('2026-12-18: 3 actions');
  });
});

describe('API keys', () => {
  const key = { createdAt: '2026-12-10T12:00:00.000Z', lastUsedAt: null, revokedAt: null };

  it('shows a key as Active until it is revoked', () => {
    expect(apiKeyStatus(key)).toEqual({ text: 'Active', className: 'badge badge-green' });
    expect(apiKeyStatus({ revokedAt: '2026-12-11T00:00:00.000Z' })).toEqual({ text: 'Revoked', className: 'badge' });
  });

  it('says when a key was created, last used and revoked', () => {
    expect(apiKeyMetaLine(key)).toBe('Created Dec 10, 2026');
    expect(
      apiKeyMetaLine({ ...key, lastUsedAt: '2026-12-12T12:00:00.000Z', revokedAt: '2026-12-13T12:00:00.000Z' }),
    ).toBe('Created Dec 10, 2026 · Last used Dec 12, 2026 · Revoked Dec 13, 2026');
  });

  it('needs a label to generate a key', () => {
    expect(newApiKeyRequest('  CI bot ')).toEqual({ ok: true, label: 'CI bot' });
    expect(newApiKeyRequest('   ')).toEqual({ ok: false, message: 'Key label is required.' });
  });
});

describe('profile account page', () => {
  it('shows the session identity in Settings, with a dash for a missing handle or DID and no PDS row without one', () => {
    expect(settingsIdentity({ handle: '@dev.example.com', did: 'did:plc:a', pdsUrl: 'https://pds.test' })).toEqual({
      handle: '@dev.example.com',
      did: 'did:plc:a',
      pds: 'https://pds.test',
      showPds: true,
    });
    expect(settingsIdentity({ handle: 'dev.example.com', did: undefined, pdsUrl: undefined })).toEqual({
      handle: '@dev.example.com',
      did: '—',
      pds: '',
      showPds: false,
    });
    expect(settingsIdentity({ handle: '', did: 'd', pdsUrl: '' }).handle).toBe('—');
  });

  it('offers Resources & Plugins to a maintainer or to anyone with a maintained plugin', () => {
    expect(isMaintainerAccount({ roles: ['maintainer'] }, [])).toBe(true);
    expect(isMaintainerAccount({ roles: [] }, [{}])).toBe(true);
    expect(isMaintainerAccount({ roles: ['editor'] }, [])).toBe(false);
    expect(isMaintainerAccount({ roles: undefined }, [])).toBe(false);
  });

  it('builds another member\'s profile subject from their directory entry', () => {
    expect(viewedMemberSubject('did:plc:o', { handle: 'o.test', githubLogin: 'cams', isMaintainer: true })).toEqual({
      authenticated: true,
      did: 'did:plc:o',
      handle: 'o.test',
      githubLink: { githubUserId: '', githubLogin: 'cams', verifiedAt: '' },
      roles: ['maintainer'],
    });
    expect(viewedMemberSubject('did:plc:o', undefined)).toEqual({
      authenticated: true,
      did: 'did:plc:o',
      handle: undefined,
      githubLink: null,
      roles: [],
    });
  });

  it('links each maintained plugin to its workspace', () => {
    expect(maintainerResourceHref('/b', 'orbit 1')).toBe('/b/profile/plugin/?id=orbit%201');
  });
});
