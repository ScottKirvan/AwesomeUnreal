import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  deleteReview,
  fetchRatingsSummary,
  fetchResourceReviews,
  submitReview,
  type CommunityReviewItem,
  type RatingSummaryItem,
} from '../src/lib/reviews.js';

describe('fetchResourceReviews', () => {
  it('fetches reviews from /api/reviews with normalized base and encoded subjectUrl', async () => {
    const sampleReview: CommunityReviewItem = {
      atUri: 'at://did:plc:user1/org.awesomeunreal.review/3k1',
      authorDid: 'did:plc:user1',
      authorHandle: 'dev.bsky.social',
      authorDisplayName: 'UE Dev',
      authorAvatarUrl: 'https://cdn.example/avatar.png',
      authorGithubLogin: 'uedev',
      subjectUrl: 'https://github.com/example/plugin',
      rating: 5,
      title: 'Great plugin',
      body: 'Works out of the box.',
      ueVersion: '5.5',
      compatStatus: 'works',
      platform: 'Win64',
      createdAt: '2026-12-10T00:00:00.000Z',
    };
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true, reviews: [sampleReview] }), { status: 200 }),
    );

    const reviews = await fetchResourceReviews(
      '/AwesomeUnreal/',
      'https://github.com/example/plugin',
      fetchMock as unknown as typeof fetch,
    );

    expect(fetchMock).toHaveBeenCalledWith(
      '/AwesomeUnreal/api/reviews?subjectUrl=https%3A%2F%2Fgithub.com%2Fexample%2Fplugin',
      expect.objectContaining({ headers: { Accept: 'application/json' } }),
    );
    expect(reviews).toEqual([sampleReview]);
  });

  it('returns [] cleanly on 404 or network error', async () => {
    const notFoundFetch = vi.fn(async () => new Response('Not Found', { status: 404 }));
    expect(
      await fetchResourceReviews('', 'https://github.com/example/plugin', notFoundFetch as unknown as typeof fetch),
    ).toEqual([]);

    const errorFetch = vi.fn(async () => {
      throw new Error('Network down');
    });
    expect(
      await fetchResourceReviews('', 'https://github.com/example/plugin', errorFetch as unknown as typeof fetch),
    ).toEqual([]);
  });
});

describe('fetchRatingsSummary', () => {
  it('returns summary for normalized subjectUrl', async () => {
    const summary: RatingSummaryItem = {
      ratingCount: 2,
      averageRating: 4.5,
      reviewCount: 2,
      compat: { works: 2, 'needs-patch': 0, broken: 0 },
    };
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          ok: true,
          summaries: { 'https://github.com/example/plugin': summary },
        }),
        { status: 200 },
      ),
    );

    const result = await fetchRatingsSummary(
      '/',
      'https://github.com/example/plugin/',
      fetchMock as unknown as typeof fetch,
    );

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/ratings-summary?subjectUrl=https%3A%2F%2Fgithub.com%2Fexample%2Fplugin%2F',
      expect.objectContaining({ headers: { Accept: 'application/json' } }),
    );
    expect(result).toEqual(summary);
  });

  it('returns null on 404 or network error', async () => {
    const notFoundFetch = vi.fn(async () => new Response('', { status: 404 }));
    expect(
      await fetchRatingsSummary('', 'https://github.com/example/plugin', notFoundFetch as unknown as typeof fetch),
    ).toBeNull();

    const errorFetch = vi.fn(async () => {
      throw new Error('offline');
    });
    expect(
      await fetchRatingsSummary('', 'https://github.com/example/plugin', errorFetch as unknown as typeof fetch),
    ).toBeNull();
  });
});

describe('submitReview', () => {
  it('posts review payload with same-origin credentials', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          ok: true,
          atUri: 'at://did:plc:user1/org.awesomeunreal.review/3k2',
        }),
        { status: 201 },
      ),
    );

    const result = await submitReview(
      '/AwesomeUnreal/',
      {
        subjectUrl: 'https://github.com/example/plugin',
        rating: 5,
        title: 'Solid',
        body: 'Tested in 5.5.',
        compatibility: { ueVersion: '5.5', status: 'works', platform: 'Win64' },
      },
      fetchMock as unknown as typeof fetch,
    );

    expect(fetchMock).toHaveBeenCalledWith(
      '/AwesomeUnreal/api/reviews',
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
      }),
    );
    expect(result).toEqual({
      ok: true,
      atUri: 'at://did:plc:user1/org.awesomeunreal.review/3k2',
      review: undefined,
    });
  });

  it('returns structured error on 400 validation failure', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          error: 'validation_error',
          issues: [{ path: 'compatibility.ueVersion', message: 'ueVersion is required' }],
        }),
        { status: 400 },
      ),
    );

    const result = await submitReview(
      '',
      { subjectUrl: 'https://github.com/example/plugin', body: 'Hello' },
      fetchMock as unknown as typeof fetch,
    );

    expect(result).toEqual({
      ok: false,
      status: 400,
      error: 'validation_error',
      message: 'ueVersion is required',
    });
  });
});

describe('deleteReview', () => {
  it('sends DELETE /api/reviews?atUri=... with same-origin credentials', async () => {
    const atUri = 'at://did:plc:user1/org.awesomeunreal.review/3k1';
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));

    const result = await deleteReview('', atUri, fetchMock as unknown as typeof fetch);

    expect(fetchMock).toHaveBeenCalledWith(
      `/api/reviews?atUri=${encodeURIComponent(atUri)}`,
      expect.objectContaining({
        method: 'DELETE',
        credentials: 'same-origin',
      }),
    );
    expect(result).toEqual({ ok: true });
  });

  it('returns structured error when delete fails', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ error: 'forbidden', message: 'Not permitted' }), { status: 403 }),
    );

    const result = await deleteReview(
      '',
      'at://did:plc:other/org.awesomeunreal.review/3k1',
      fetchMock as unknown as typeof fetch,
    );

    expect(result).toEqual({
      ok: false,
      status: 403,
      error: 'forbidden',
      message: 'Not permitted',
    });
  });
});

describe('resources/[id].astro Stage 3 review wiring', () => {
  it('wires Stage 3 review attributes, Write a review link, periodic-table chit, helpers, and global scoped CSS', () => {
    const astroSource = readFileSync(
      resolve(process.cwd(), 'src/pages/resources/[id].astro'),
      'utf8',
    );

    expect(astroSource).toContain('data-subject-url={resource.subjectUrl}');
    expect(astroSource).toContain('data-base={base}');
    expect(astroSource).toContain('id="reviews-summary-badge"');
    expect(astroSource).toContain('id="write-review-link"');
    expect(astroSource).toContain('Write a review');
    expect(astroSource).toContain('/write-review/?id=${encodeURIComponent(resource.id)}&subjectUrl=${encodeURIComponent(resource.subjectUrl)}');
    expect(astroSource).not.toContain('id="reviews-form"');
    expect(astroSource).toContain('class="cr-periodic-chit"');
    expect(astroSource).toContain('/code-review/${resource.id}/');
    expect(astroSource).toContain('fetchResourceReviews');
    expect(astroSource).toContain('fetchRatingsSummary');
    expect(astroSource).toContain('deleteReview');
    expect(astroSource).toContain(':global(.review-card)');
    expect(astroSource).not.toContain('/api/resources/${encodeURIComponent');
  });

  it('write-review.astro prefills from query params, submits via submitReview, and links back to #community-reviews', () => {
    const writeReviewSource = readFileSync(
      resolve(process.cwd(), 'src/pages/write-review.astro'),
      'utf8',
    );

    expect(writeReviewSource).toContain('id="reviews-signin-btn"');
    expect(writeReviewSource).toContain('id="reviews-form"');
    expect(writeReviewSource).toContain('URLSearchParams');
    expect(writeReviewSource).toContain("params.get('id')");
    expect(writeReviewSource).toContain("params.get('subjectUrl')");
    expect(writeReviewSource).toContain("params.get('name')");
    expect(writeReviewSource).toContain('submitReview');
    expect(writeReviewSource).toContain('#community-reviews');
  });

  it('links member and account reviews to published #community-reviews and adds My Reviews management view', () => {
    const mpv = readFileSync(
      resolve(process.cwd(), 'src/components/MemberProfileView.astro'),
      'utf8',
    );
    const mpvClient = readFileSync(
      resolve(process.cwd(), 'src/lib/memberProfileClient.ts'),
      'utf8',
    );
    const profile = readFileSync(
      resolve(process.cwd(), 'src/pages/profile.astro'),
      'utf8',
    );

    expect(mpv).toContain('id="mpv-resource-map"');
    expect(mpvClient).toContain('#community-reviews');
    expect(mpvClient).toContain('Published review on');
    expect(profile).toContain('data-view="reviews"');
    expect(profile).toContain('data-account-view="reviews"');
    expect(profile).toContain('id="my-reviews-list"');
    expect(profile).toContain('hydrateMyReviews');
    expect(profile).toContain('deleteReview');
  });
});
