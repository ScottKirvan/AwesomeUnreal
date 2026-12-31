import { describe, expect, it } from 'vitest';
import {
  computeDevRanks,
  computePluginPopularityRanks,
  rankReferenceTime,
} from '../src/lib/devRank.js';
import type { CatalogResource } from '../src/lib/types.js';

const NOW = Date.parse('2026-12-30T00:00:00Z');
const DAY = 86_400_000;

function res(id: string, extra: Partial<CatalogResource> = {}): CatalogResource {
  return {
    id,
    name: id,
    githubOwner: id.split('-')[0],
    githubStars: 0,
    githubForks: 0,
    defaultBranchCommittedAt: new Date(NOW - 10 * DAY).toISOString(),
    ueVersions: ['5.4'],
    contributors: [],
    ...extra,
  } as unknown as CatalogResource;
}

describe('computeDevRanks', () => {
  it('given owners with different stars, then the one with more stars ranks first and ranks are 1-based', () => {
    const ranks = computeDevRanks(
      [res('alice-a', { githubStars: 500 }), res('bob-b', { githubStars: 5 })],
      NOW,
    );
    expect(ranks.map((r) => [r.ownerSlug, r.devRank])).toEqual([
      ['alice', 1],
      ['bob', 2],
    ]);
  });

  it('given a non-bot contributor who maintains nothing, then they are ranked too, and bots are not', () => {
    const ranks = computeDevRanks(
      [
        res('alice-a', {
          githubStars: 100,
          contributors: [
            { login: 'Carol', contributions: 3, isBot: false },
            { login: 'dependabot[bot]', contributions: 9, isBot: true },
          ] as CatalogResource['contributors'],
        }),
      ],
      NOW,
    );
    expect(ranks.map((r) => r.ownerSlug).sort()).toEqual(['alice', 'carol']);
  });

  it('given two owners with the same score, then the tie breaks by slug, so the order never depends on input order', () => {
    const a = res('zed-a', { githubStars: 10 });
    const b = res('amy-b', { githubStars: 10 });
    expect(computeDevRanks([a, b], NOW).map((r) => r.ownerSlug)).toEqual(['amy', 'zed']);
    expect(computeDevRanks([b, a], NOW).map((r) => r.ownerSlug)).toEqual(['amy', 'zed']);
  });

  it('given a rejected resource, then it counts toward no one, as the site does not show it', () => {
    const visible = [res('alice-a', { githubStars: 10 }), res('bob-b', { githubStars: 20 })];
    const rejected = res('alice-x', {
      githubStars: 5000,
      curation: { status: 'rejected' } as CatalogResource['curation'],
    });
    const rejectedOnly = res('dave-d', {
      githubStars: 5000,
      curation: { status: 'rejected' } as CatalogResource['curation'],
    });
    expect(computeDevRanks([...visible, rejected, rejectedOnly], NOW)).toEqual(
      computeDevRanks(visible, NOW),
    );
  });
});

describe('computePluginPopularityRanks', () => {
  it('given resources, then more stars and recent activity rank higher and ranks are 1-based', () => {
    const ranks = computePluginPopularityRanks(
      [
        res('a-old', { githubStars: 900, defaultBranchCommittedAt: new Date(NOW - 900 * DAY).toISOString() }),
        res('b-hot', { githubStars: 900 }),
        res('c-small', { githubStars: 3 }),
      ],
      NOW,
    );
    expect(ranks.map((r) => [r.resourceId, r.popularityRank])).toEqual([
      ['b-hot', 1],
      ['c-small', 2],
      ['a-old', 3],
    ]);
  });

  it('given a rejected resource, then it is not ranked and the others keep the ranks the site shows', () => {
    const visible = [res('a-one', { githubStars: 10 }), res('b-two', { githubStars: 20 })];
    const rejected = res('c-gone', {
      githubStars: 5000,
      curation: { status: 'rejected' } as CatalogResource['curation'],
    });
    expect(computePluginPopularityRanks([rejected, ...visible], NOW)).toEqual(
      computePluginPopularityRanks(visible, NOW),
    );
  });

  it('given equal scores, then the tie breaks by id, so the order never depends on input order', () => {
    const a = res('z-one', { githubStars: 10 });
    const b = res('a-two', { githubStars: 10 });
    expect(computePluginPopularityRanks([a, b], NOW).map((r) => r.resourceId)).toEqual(['a-two', 'z-one']);
    expect(computePluginPopularityRanks([b, a], NOW).map((r) => r.resourceId)).toEqual(['a-two', 'z-one']);
  });
});

describe('rankReferenceTime', () => {
  it("given a catalog's generatedAt, then ranks are computed as of that moment", () => {
    expect(rankReferenceTime({ generatedAt: '2026-12-18T15:10:51.075Z' }, 1)).toBe(
      Date.parse('2026-12-18T15:10:51.075Z'),
    );
  });

  it('given no usable generatedAt, then it falls back to the given time', () => {
    expect(rankReferenceTime({}, 42)).toBe(42);
    expect(rankReferenceTime({ generatedAt: 'not a date' }, 42)).toBe(42);
  });
});
