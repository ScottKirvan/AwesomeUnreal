import { describe, expect, it, vi } from 'vitest';
import { packBentoTiles } from '../src/lib/homeFeed.js';
import { bentoEndColumn, recentReviewToCard, withReviewCards } from '../src/lib/homeReviews.js';
import { fetchRecentReviews, type CommunityReviewItem } from '../src/lib/reviews.js';

function review(overrides: Partial<CommunityReviewItem> = {}): CommunityReviewItem {
  return {
    atUri: 'at://did:plc:a/org.awesomeunreal.review/1',
    authorDid: 'did:plc:a',
    authorHandle: 'alice.bsky.social',
    authorDisplayName: 'Alice',
    authorAvatarUrl: 'https://cdn.example.com/alice.png',
    authorGithubLogin: null,
    subjectUrl: 'https://github.com/Voxel/VoxelPlugin',
    rating: 4,
    title: 'Great terrain',
    body: 'Works in 5.6.',
    ueVersion: '5.6',
    compatStatus: 'works',
    platform: 'Win64',
    createdAt: '2026-12-20T10:00:00Z',
    resource: {
      id: 'voxel-1',
      name: 'Voxel Plugin',
      category: 'Procedural',
      categoryGroupSlug: 'plugins',
      imageUrl: 'https://cdn.example.com/voxel.png',
    },
    ...overrides,
  };
}

describe('recentReviewToCard', () => {
  it('given a review of a listed plugin, then it becomes a review card linking to that plugin\'s reviews', () => {
    expect(recentReviewToCard(review(), '/app')).toMatchObject({
      id: 'review-at://did:plc:a/org.awesomeunreal.review/1',
      kind: 'review',
      title: '@alice.bsky.social reviewed Voxel Plugin',
      excerpt: '“Great terrain” — Works in 5.6.',
      detailHref: '/app/resources/voxel-1/#community-reviews',
      subjectUrl: 'https://github.com/Voxel/VoxelPlugin',
      authorName: 'Alice',
      authorHandle: '@alice.bsky.social',
      authorAvatarUrl: 'https://cdn.example.com/alice.png',
      tags: ['Procedural', 'UE 5.6'],
      imageUrl: 'https://cdn.example.com/voxel.png',
      rating: 4,
      compatStatus: 'works',
      ueVersion: '5.6',
    });
  });

  it('given a review whose version already names UE, then its tag says UE once', () => {
    expect(recentReviewToCard(review({ ueVersion: 'UE5' }), '')?.tags).toEqual(['Procedural', 'UE5']);
  });

  it('given a review with only a body or only a title, then the excerpt is whichever exists', () => {
    expect(recentReviewToCard(review({ title: null }), '')?.excerpt).toBe('Works in 5.6.');
    expect(recentReviewToCard(review({ body: null }), '')?.excerpt).toBe('“Great terrain”');
    expect(recentReviewToCard(review({ title: null, body: null }), '')?.excerpt).toBeUndefined();
  });

  it('given an author with no avatar but a linked GitHub account, then the GitHub avatar is used', () => {
    const card = recentReviewToCard(review({ authorAvatarUrl: null, authorGithubLogin: 'alice-ue' }), '');
    expect(card?.authorAvatarUrl).toBe('https://github.com/alice-ue.png?size=64');
    expect(recentReviewToCard(review({ authorAvatarUrl: null }), '')?.authorAvatarUrl).toBeNull();
  });

  it('given a plugin with no image, then the card uses the generated category graphic', () => {
    const card = recentReviewToCard(review({ resource: { ...review().resource!, imageUrl: null } }), '');
    expect(card?.imageUrl).toMatch(/^data:image\/svg\+xml/);
  });

  it('given a review of a subject not in the catalog, then there is no card, since it has no plugin page', () => {
    expect(recentReviewToCard(review({ resource: null }), '')).toBeNull();
  });
});

describe('withReviewCards', () => {
  it('given feed cards and reviews, then reviews take the second, seventh, eleventh and sixteenth places', () => {
    const feed = Array.from({ length: 14 }, (_, i) => `f${i}`);
    const reviews = ['r0', 'r1', 'r2', 'r3', 'r4'];
    const merged = withReviewCards(feed, reviews);
    expect([1, 6, 10, 15].map((i) => merged[i])).toEqual(['r0', 'r1', 'r2', 'r3']);
    expect(merged.filter((x) => x.startsWith('f'))).toEqual(feed);
    expect(merged).not.toContain('r4');
  });

  it('given a short feed, then extra reviews go at the end instead of leaving gaps', () => {
    expect(withReviewCards(['f0', 'f1', 'f2'], ['r0', 'r1'])).toEqual(['f0', 'r0', 'f1', 'f2', 'r1']);
  });

  it('given no reviews, then the feed is unchanged', () => {
    expect(withReviewCards(['f0', 'f1'], [])).toEqual(['f0', 'f1']);
  });
});

describe('packBentoTiles with review cards', () => {
  it('given a review card, then it takes a wide one-row tile', () => {
    const [tile] = packBentoTiles([{ kind: 'review' as const }]);
    expect(tile).toMatchObject({ colSpan: 2, rowSpan: 1 });
  });
});

describe('bentoEndColumn', () => {
  it('given packed tiles, then the end card goes one column past the furthest column any tile reaches', () => {
    expect(bentoEndColumn([{ colStart: 1, colSpan: 2 }, { colStart: 3, colSpan: 1 }, { colStart: 2, colSpan: 2 }])).toBe(4);
    expect(bentoEndColumn([{ colStart: 5, colSpan: 2 }])).toBe(7);
  });
});

describe('fetchRecentReviews', () => {
  it('given a working API, then it asks for the newest reviews and returns them', async () => {
    const fetchFn = vi.fn(async () => new Response(JSON.stringify({ ok: true, reviews: [review()] })));
    const reviews = await fetchRecentReviews('/app', 4, fetchFn as unknown as typeof fetch);
    expect(fetchFn).toHaveBeenCalledWith('/app/api/reviews?recent=4', expect.objectContaining({ headers: { Accept: 'application/json' } }));
    expect(reviews).toEqual([review()]);
  });

  it('given the API fails or is missing, then there are no reviews', async () => {
    const notFound = vi.fn(async () => new Response('', { status: 404 }));
    const offline = vi.fn(async () => {
      throw new TypeError('offline');
    });
    expect(await fetchRecentReviews('', 4, notFound as unknown as typeof fetch)).toEqual([]);
    expect(await fetchRecentReviews('', 4, offline as unknown as typeof fetch)).toEqual([]);
  });
});
