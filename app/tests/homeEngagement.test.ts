import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  castVote,
  cardEngagementKey,
  fetchRatingsSummaries,
  liveRatingBadgeText,
  parseSeenImpressions,
  voteFailureMessage,
} from '../src/lib/homeEngagement.js';

const card = (attrs: Record<string, string>) => ({ getAttribute: (name: string) => attrs[name] ?? null });

describe('cardEngagementKey', () => {
  it('given an engagement key, then it is the normalized key', () => {
    expect(
      cardEngagementKey(
        card({
          'data-engagement-key': ' HTTPS://WWW.GitHub.com/Owner/Repo.git/ ',
          'data-subject-url': 'https://github.com/other/x',
          'data-card-id': 'id-1',
        }),
      ),
    ).toBe('https://github.com/Owner/Repo');
  });

  it('given no engagement key, then the subject URL and then the card id stand in', () => {
    expect(cardEngagementKey(card({ 'data-subject-url': 'https://example.com/a/', 'data-card-id': 'id-1' }))).toBe(
      'https://example.com/a',
    );
    expect(cardEngagementKey(card({ 'data-engagement-key': '', 'data-subject-url': '', 'data-card-id': 'news-1' }))).toBe(
      'news-1',
    );
  });

  it('given only blank attributes, then there is no key', () => {
    expect(cardEngagementKey(card({ 'data-engagement-key': '   ' }))).toBe('');
    expect(cardEngagementKey(card({}))).toBe('');
  });
});

describe('castVote', () => {
  it('given no vote, when upvoting, then the vote is up and the count rises', () => {
    expect(castVote({ vote: 0, upvotes: 3 }, 1)).toEqual({ vote: 1, upvotes: 4 });
  });

  it('given an upvote, when upvoting again, then the vote clears and the count falls', () => {
    expect(castVote({ vote: 1, upvotes: 3 }, 1)).toEqual({ vote: 0, upvotes: 2 });
  });

  it('given an upvote, when downvoting, then the vote is down and the count falls', () => {
    expect(castVote({ vote: 1, upvotes: 3 }, -1)).toEqual({ vote: -1, upvotes: 2 });
  });

  it('given a downvote, when downvoting again, then the vote clears and the count is unchanged', () => {
    expect(castVote({ vote: -1, upvotes: 3 }, -1)).toEqual({ vote: 0, upvotes: 3 });
  });

  it('given a downvote, when upvoting, then the vote is up and the count rises', () => {
    expect(castVote({ vote: -1, upvotes: 3 }, 1)).toEqual({ vote: 1, upvotes: 4 });
  });

  it('given an upvote on a zero count, when clearing it, then the count stays at zero', () => {
    expect(castVote({ vote: 1, upvotes: 0 }, 1)).toEqual({ vote: 0, upvotes: 0 });
  });
});

describe('voteFailureMessage', () => {
  it('given a 401, then the visitor is told to sign in', () => {
    expect(voteFailureMessage({ status: 401, message: 'Unauthorized' })).toBe('Sign in on your Profile to vote');
  });

  it("given another failure, then the server's message is shown, or a generic one", () => {
    expect(voteFailureMessage({ status: 429, message: 'Slow down' })).toBe('Slow down');
    expect(voteFailureMessage({ status: 0, message: '' })).toBe('Could not save vote');
  });
});

describe('liveRatingBadgeText', () => {
  it('given reviews with an average, then the badge shows the average to one place and the count', () => {
    expect(liveRatingBadgeText({ reviewCount: 2, averageRating: 4.25 })).toBe('★ 4.3 (2)');
    expect(liveRatingBadgeText({ reviewCount: 1, averageRating: 5 })).toBe('★ 5.0 (1)');
  });

  it('given no reviews or no average, then there is no badge', () => {
    expect(liveRatingBadgeText({ reviewCount: 0, averageRating: 4 })).toBeNull();
    expect(liveRatingBadgeText({ reviewCount: 3, averageRating: null })).toBeNull();
    expect(liveRatingBadgeText({})).toBeNull();
  });
});

describe('parseSeenImpressions', () => {
  it('given a stored list, then its string entries are the seen keys', () => {
    expect(parseSeenImpressions(JSON.stringify(['a', 2, 'b', null, 'a']))).toEqual(new Set(['a', 'b']));
  });

  it('given nothing stored, malformed JSON or a non-list, then nothing is seen', () => {
    expect(parseSeenImpressions(null)).toEqual(new Set());
    expect(parseSeenImpressions('{not json')).toEqual(new Set());
    expect(parseSeenImpressions('{"a":1}')).toEqual(new Set());
  });
});

describe('fetchRatingsSummaries', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const urls = Array.from({ length: 45 }, (_, i) => `https://example.com/r${i}`);

  it('given many subjects, then it asks in batches of 20 and merges the summaries', async () => {
    const fetchMock = vi.fn(async (input: string) => {
      const asked = new URL(input, 'https://site.test').searchParams.get('subjectUrls')!.split(',');
      return new Response(
        JSON.stringify({ summaries: Object.fromEntries(asked.map((u) => [u, { reviewCount: 1, averageRating: 3 }])) }),
        { status: 200 },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const summaries = await fetchRatingsSummaries('/base', urls);

    expect(fetchMock).toHaveBeenCalledTimes(3);
    const first = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(first[0]).toBe(`/base/api/ratings-summary?subjectUrls=${encodeURIComponent(urls.slice(0, 20).join(','))}`);
    expect(first[1]).toEqual({ headers: { Accept: 'application/json' } });
    expect(Object.keys(summaries)).toEqual(urls);
  });

  it('given a batch fails or the network errors, then the other batches still count', async () => {
    let call = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        call += 1;
        if (call === 1) return new Response('{}', { status: 500 });
        if (call === 2) throw new TypeError('offline');
        return new Response(JSON.stringify({ summaries: { [urls[40]]: { reviewCount: 2, averageRating: 4 } } }));
      }),
    );

    expect(await fetchRatingsSummaries('', urls)).toEqual({ [urls[40]]: { reviewCount: 2, averageRating: 4 } });
  });

  it('given no subjects, then nothing is fetched', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(await fetchRatingsSummaries('', [])).toEqual({});
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
