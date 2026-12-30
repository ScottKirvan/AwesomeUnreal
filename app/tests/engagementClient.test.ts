import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchImpressions,
  fetchVotes,
  formatImpressionsCount,
  normalizeEngagementKeys,
  recordImpressions,
  submitVote,
} from '../src/lib/engagementClient.js';

const testDir = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(testDir, '..');

describe('engagementClient', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('formats impression counts with K/M suffixes', () => {
    expect(formatImpressionsCount(0)).toBe('0');
    expect(formatImpressionsCount(-5)).toBe('0');
    expect(formatImpressionsCount(420)).toBe('420');
    expect(formatImpressionsCount(1000)).toBe('1K');
    expect(formatImpressionsCount(1250)).toBe('1.3K');
    expect(formatImpressionsCount(1_000_000)).toBe('1M');
    expect(formatImpressionsCount(2_500_000)).toBe('2.5M');
  });

  it('normalizes and deduplicates engagement keys', () => {
    expect(
      normalizeEngagementKeys([
        ' https://github.com/Owner/Repo/ ',
        'https://github.com/Owner/Repo.git',
        'card-1',
        'card-1',
        '   ',
      ]),
    ).toEqual(['https://github.com/Owner/Repo', 'card-1']);
  });

  it('fetches votes in batches with same-origin credentials', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: true,
        counts: { 'https://github.com/a/one': { upvotes: 4, downvotes: 1 } },
        myVotes: { 'https://github.com/a/one': 1 },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const keys = Array.from({ length: 52 }, (_, i) => `key-${i}`);
    keys[0] = 'https://github.com/a/one/';
    const res = await fetchVotes('/', keys);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toContain('/api/votes?subjectKeys=');
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ credentials: 'same-origin' });
    expect(res.ok).toBe(true);
    expect(res.counts['https://github.com/a/one']).toEqual({ upvotes: 4, downvotes: 1 });
    expect(res.myVotes['https://github.com/a/one']).toBe(1);
  });

  it('falls back gracefully when fetchVotes fails or is offline', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    const res = await fetchVotes('', ['card-1']);
    expect(res).toEqual({ ok: false, counts: {}, myVotes: {} });
  });

  it('submits votes and handles 401 unauthorized', async () => {
    const okFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        subjectKey: 'https://github.com/a/one',
        upvotes: 3,
        downvotes: 0,
        myVote: 1,
      }),
    });
    vi.stubGlobal('fetch', okFetch);

    const okRes = await submitVote('', 'https://github.com/a/one/', 1);
    expect(okFetch).toHaveBeenCalledWith(
      '/api/votes',
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
      }),
    );
    expect(okRes).toEqual({
      ok: true,
      subjectKey: 'https://github.com/a/one',
      upvotes: 3,
      downvotes: 0,
      myVote: 1,
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({ error: 'unauthorized', message: 'Sign in required to vote' }),
      }),
    );
    const unauthRes = await submitVote('', 'card-1', 1);
    expect(unauthRes).toEqual({
      ok: false,
      status: 401,
      message: 'Sign in required to vote',
    });
  });

  it('fetches and records impressions with same-origin credentials', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ ok: true, impressions: { 'card-1': 12 } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ ok: true, impressions: { 'card-1': 13 } }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const fetched = await fetchImpressions('', ['card-1']);
    expect(fetched).toEqual({ ok: true, impressions: { 'card-1': 12 } });

    const recorded = await recordImpressions('', ['card-1']);
    expect(fetchMock.mock.calls[1][0]).toBe('/api/impressions');
    expect(fetchMock.mock.calls[1][1]).toMatchObject({
      method: 'POST',
      credentials: 'same-origin',
    });
    expect(recorded).toEqual({ ok: true, impressions: { 'card-1': 13 } });
  });
});

describe('FeedCard and index.astro engagement wiring', () => {
  it('exposes data-engagement-key and .impressions-count on FeedCard.astro', () => {
    const cardSource = readFileSync(path.join(appRoot, 'src/components/FeedCard.astro'), 'utf8');
    expect(cardSource).toContain('data-engagement-key={isUndergroundHeadlines ? undefined : item.subjectUrl || item.id}');
    expect(cardSource).toContain('<span class="impressions-count">{item.stats.impressions}</span>');
  });

  it('wires votes, impressions observer, and comments-count hydration in index.astro', () => {
    const indexSource = readFileSync(path.join(appRoot, 'src/pages/index.astro'), 'utf8');
    expect(indexSource).toContain('hydrateEngagement');
    expect(indexSource).toContain('setupImpressionTracking');
    expect(indexSource).toContain('IntersectionObserver');
    expect(indexSource).toContain('sessionStorage');
    expect(indexSource).toContain('Sign in on your Profile to vote');
    expect(indexSource).toContain('submitVote');
    expect(indexSource).toContain('.comments-count');
    expect(indexSource).toContain('.impressions-count');
  });
});
