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

// A resource as catalog-load.mjs passes it: a parsed catalog.json record, so absent fields are
// absent (not undefined), unset dates are null, and a non-GitHub link has no owner. The
// defaults are the ones enrichEntry writes before GitHub data is added.
function catalogRecord(fields: Record<string, unknown>): CatalogResource {
  return JSON.parse(
    JSON.stringify({
      subjectUrl: `https://github.com/${String(fields.githubOwner ?? 'x')}/${String(fields.id)}`,
      name: String(fields.id),
      category: 'Camera',
      categorySlug: 'camera',
      description: '',
      sourceType: 'github',
      githubStars: 0,
      githubForks: 0,
      lastPushedAt: null,
      repoCreatedAt: null,
      isArchived: false,
      license: null,
      headSha: null,
      topics: [],
      fundingLinks: [],
      ueVersions: [],
      upluginMeta: null,
      moduleType: 'unknown',
      hasBuildCs: false,
      aiReviewSummary: { status: 'stub', summary: null },
      readmeHtmlPath: null,
      updatedAt: '2026-12-18T15:10:49.913Z',
      ...fields,
    }),
  ) as CatalogResource;
}

function nonGithubRecord(id: string): CatalogResource {
  return catalogRecord({ id, subjectUrl: `https://example.com/${id}`, sourceType: 'website' });
}

const daysAgo = (days: number) => new Date(NOW - days * DAY).toISOString();
const contributor = (login: string, isBot?: boolean) => ({
  login,
  avatarUrl: null,
  contributions: 1,
  ...(isBot ? { isBot } : {}),
});
const devRankOf = (ranks: ReturnType<typeof computeDevRanks>, slug: string) => ranks.find((r) => r.ownerSlug === slug);
const devScore = (records: CatalogResource[]) => computeDevRanks(records, NOW)[0].score;
const popScore = (records: CatalogResource[]) => computePluginPopularityRanks(records, NOW)[0].score;

describe('computeDevRanks, given the records catalog-load passes', () => {
  it('given no resources, then no one is ranked', () => {
    expect(computeDevRanks([], NOW)).toEqual([]);
  });

  it('given only non-GitHub links with no owner or contributors, then no one is ranked', () => {
    expect(computeDevRanks([nonGithubRecord('site-a'), nonGithubRecord('site-b')], NOW)).toEqual([]);
  });

  it('given every resource is rejected, then no one is ranked', () => {
    const rejected = catalogRecord({
      id: 'r',
      githubOwner: 'alice',
      githubStars: 50,
      curation: { status: 'rejected', note: '', reviewedAt: '' },
    });
    expect(computeDevRanks([rejected], NOW)).toEqual([]);
  });

  it('given equal scores, then ranks still run 1..n with no gaps and no shared rank', () => {
    const ranks = computeDevRanks(
      [
        catalogRecord({ id: 'a', githubOwner: 'amy', githubStars: 10 }),
        catalogRecord({ id: 'b', githubOwner: 'bea', githubStars: 10 }),
        catalogRecord({ id: 'c', githubOwner: 'cat', githubStars: 10 }),
      ],
      NOW,
    );
    expect(ranks.map((r) => r.devRank)).toEqual([1, 2, 3]);
    expect(new Set(ranks.map((r) => r.score)).size).toBe(1);
  });

  it('given an owner whose name differs in case across repos, then they are one member under a lower-case slug', () => {
    const ranks = computeDevRanks(
      [
        catalogRecord({ id: 'a', githubOwner: 'RemRemRemRe', githubStars: 4 }),
        catalogRecord({ id: 'b', githubOwner: 'remremremre', githubStars: 5 }),
      ],
      NOW,
    );
    expect(ranks.map((r) => r.ownerSlug)).toEqual(['remremremre']);
    expect(ranks[0].score).toBeCloseTo(Math.log10(1 + 9) * 1.4 + 2 * 0.6, 10);
  });

  it('given an owner with stars and no commit date, then the score is 1.4 × log10(1 + stars) plus 0.6 per repo, with no recency', () => {
    expect(devScore([catalogRecord({ id: 'a', githubOwner: 'alice', githubStars: 9 })])).toBeCloseTo(1.4 + 0.6, 10);
  });

  it('given a repo with no githubStars field at all, then it counts as zero stars', () => {
    const record = catalogRecord({ id: 'a', githubOwner: 'alice' });
    delete (record as Partial<CatalogResource>).githubStars;
    expect(devScore([record])).toBeCloseTo(0.6, 10);
  });

  it('given a commit just now, then recency adds 1; after 45 days it adds 1/e', () => {
    const base = devScore([catalogRecord({ id: 'a', githubOwner: 'alice' })]);
    expect(devScore([catalogRecord({ id: 'a', githubOwner: 'alice', lastPushedAt: daysAgo(0) })]) - base).toBeCloseTo(1, 10);
    expect(devScore([catalogRecord({ id: 'a', githubOwner: 'alice', lastPushedAt: daysAgo(45) })]) - base).toBeCloseTo(
      Math.exp(-1),
      10,
    );
  });

  it('given a default-branch commit date, then it is used over lastPushedAt; when it is null, lastPushedAt is', () => {
    const base = devScore([catalogRecord({ id: 'a', githubOwner: 'alice' })]);
    const branch = catalogRecord({
      id: 'a',
      githubOwner: 'alice',
      defaultBranchCommittedAt: daysAgo(0),
      lastPushedAt: daysAgo(900),
    });
    const nullBranch = catalogRecord({
      id: 'a',
      githubOwner: 'alice',
      defaultBranchCommittedAt: null,
      lastPushedAt: daysAgo(0),
    });
    expect(devScore([branch]) - base).toBeCloseTo(1, 10);
    expect(devScore([nullBranch]) - base).toBeCloseTo(1, 10);
  });

  it('given an unparseable commit date, then it counts as no date', () => {
    const base = devScore([catalogRecord({ id: 'a', githubOwner: 'alice' })]);
    expect(devScore([catalogRecord({ id: 'a', githubOwner: 'alice', lastPushedAt: 'not a date' })])).toBe(base);
  });

  it("given an owner's several repos, then only the most recent commit counts toward recency", () => {
    const score = devScore([
      catalogRecord({ id: 'a', githubOwner: 'alice', lastPushedAt: daysAgo(900) }),
      catalogRecord({ id: 'b', githubOwner: 'alice', lastPushedAt: daysAgo(0) }),
    ]);
    expect(score).toBeCloseTo(2 * 0.6 + 1, 10);
  });

  it('given a commit dated after the ranking moment, then recency is more than 1 (it is not capped)', () => {
    const base = devScore([catalogRecord({ id: 'a', githubOwner: 'alice' })]);
    const future = devScore([
      catalogRecord({ id: 'a', githubOwner: 'alice', lastPushedAt: new Date(NOW + 45 * DAY).toISOString() }),
    ]);
    expect(future - base).toBeCloseTo(Math.E, 10);
  });

  it("given a contributor to someone else's repo, then a quarter of its stars and 0.85 per repo count for them", () => {
    const ranks = computeDevRanks(
      [catalogRecord({ id: 'a', githubOwner: 'alice', githubStars: 99, contributors: [contributor('carol')] })],
      NOW,
    );
    expect(devRankOf(ranks, 'carol')?.score).toBeCloseTo(Math.log10(1 + 99 * 0.25) * 1.4 + 0.85, 10);
  });

  it('given a contributor to two repos, then they get a breadth bonus of 1.2', () => {
    const ranks = computeDevRanks(
      [
        catalogRecord({ id: 'a', githubOwner: 'alice', contributors: [contributor('carol')] }),
        catalogRecord({ id: 'b', githubOwner: 'bob', contributors: [contributor('carol')] }),
      ],
      NOW,
    );
    expect(devRankOf(ranks, 'carol')?.score).toBeCloseTo(2 * 0.85 + 1.2, 10);
  });

  it('given an owner who also contributes to one other repo, then they get a breadth bonus of 0.5 and that repo counts', () => {
    const ranks = computeDevRanks(
      [
        catalogRecord({ id: 'a', githubOwner: 'alice' }),
        catalogRecord({ id: 'b', githubOwner: 'bob', githubStars: 3, contributors: [contributor('Alice')] }),
      ],
      NOW,
    );
    expect(devRankOf(ranks, 'alice')?.score).toBeCloseTo(Math.log10(1 + 3 * 0.25) * 1.4 + 0.6 + 0.85 + 0.5, 10);
  });

  it("given an owner listed among their own repo's contributors in any case, then that repo counts once, as maintained", () => {
    const listed = computeDevRanks(
      [
        catalogRecord({
          id: 'a',
          githubOwner: 'RemRemRemRe',
          githubStars: 4,
          contributors: [contributor('remremremre')],
        }),
      ],
      NOW,
    );
    expect(listed).toEqual(computeDevRanks([catalogRecord({ id: 'a', githubOwner: 'RemRemRemRe', githubStars: 4 })], NOW));
  });

  it('given a contributor listed twice on one repo under different cases, then the repo counts once for them', () => {
    const withContributors = (logins: string[]) =>
      computeDevRanks(
        [catalogRecord({ id: 'a', githubOwner: 'alice', githubStars: 8, contributors: logins.map((l) => contributor(l)) })],
        NOW,
      );
    expect(withContributors(['Carol', 'carol'])).toEqual(withContributors(['carol']));
  });

  it('given bots, then only those marked isBot are left out; a "[bot]" login without isBot is ranked', () => {
    const ranks = computeDevRanks(
      [
        catalogRecord({
          id: 'a',
          githubOwner: 'alice',
          contributors: [contributor('dependabot[bot]', true), contributor('renovate[bot]')],
        }),
      ],
      NOW,
    );
    expect(ranks.map((r) => r.ownerSlug).sort()).toEqual(['alice', 'renovate[bot]']);
  });

  it("given a rejected repo's contributors, then it counts toward none of them", () => {
    const ranks = computeDevRanks(
      [
        catalogRecord({
          id: 'a',
          githubOwner: 'alice',
          contributors: [contributor('carol')],
          curation: { status: 'rejected', note: '', reviewedAt: '' },
        }),
        catalogRecord({ id: 'b', githubOwner: 'bob' }),
      ],
      NOW,
    );
    expect(ranks.map((r) => r.ownerSlug)).toEqual(['bob']);
  });

  it('given flagged, approved or null curation, then the repo still counts', () => {
    const withCuration = (curation: unknown) =>
      computeDevRanks([catalogRecord({ id: 'a', githubOwner: 'alice', githubStars: 9, curation })], NOW);
    const plain = withCuration(undefined);
    expect(withCuration(null)).toEqual(plain);
    expect(withCuration({ status: 'flagged', note: '', reviewedAt: '' })).toEqual(plain);
    expect(withCuration({ status: 'approved', note: '', reviewedAt: '' })).toEqual(plain);
  });

  it('given contributors on a resource with no owner, then the contributors are still ranked', () => {
    const ranks = computeDevRanks(
      [catalogRecord({ id: 'a', githubOwner: undefined, githubStars: 9, contributors: [contributor('carol')] })],
      NOW,
    );
    expect(ranks.map((r) => r.ownerSlug)).toEqual(['carol']);
  });

  it('given a mixed catalog like the one loaded on deploy, then every GitHub owner and non-bot contributor is ranked and links are not', () => {
    const records = [
      catalogRecord({
        id: 'remremremre-remabilityutility-1fd781',
        githubOwner: 'RemRemRemRe',
        githubStars: 4,
        lastPushedAt: '2026-11-18T19:09:44Z',
        ueVersions: ['UE5'],
        contributors: [
          contributor('FixtureContributor'),
          contributor('RemRemRemRe'),
          contributor('dependabot[bot]', true),
        ],
      }),
      catalogRecord({ id: 'example-org-pendingtoolkit-0b8b0f', githubOwner: 'example-org', githubStars: 3 }),
      catalogRecord({
        id: 'fixture-cams-orbitcamerakit-d3a17a',
        githubOwner: 'fixture-cams',
        githubStars: 40,
        lastPushedAt: '2026-12-10T09:00:00Z',
      }),
      catalogRecord({
        id: 'fixture-fx-legacyweatherfx-5ed0c2',
        githubOwner: 'fixture-fx',
        githubStars: 60,
        lastPushedAt: '2022-03-01T08:00:00Z',
        isArchived: true,
      }),
      nonGithubRecord('unreal-docs-site'),
    ];
    const ranks = computeDevRanks(records, Date.parse('2026-12-18T15:10:51.075Z'));
    expect(ranks.map((r) => [r.ownerSlug, r.devRank])).toEqual([
      ['fixture-cams', 1],
      ['fixture-fx', 2],
      ['remremremre', 3],
      ['fixturecontributor', 4],
      ['example-org', 5],
    ]);
  });
});

describe('computePluginPopularityRanks, given the records catalog-load passes', () => {
  it('given no resources, then none are ranked', () => {
    expect(computePluginPopularityRanks([], NOW)).toEqual([]);
  });

  it('given equal scores, then ranks still run 1..n by id with no gaps and no shared rank', () => {
    const ranks = computePluginPopularityRanks([nonGithubRecord('c'), nonGithubRecord('a'), nonGithubRecord('b')], NOW);
    expect(ranks.map((r) => [r.resourceId, r.popularityRank])).toEqual([
      ['a', 1],
      ['b', 2],
      ['c', 3],
    ]);
  });

  it('given non-GitHub links, then they are ranked too, at score 0, below every repo with stars', () => {
    const ranks = computePluginPopularityRanks(
      [nonGithubRecord('aaa-site'), catalogRecord({ id: 'zzz-repo', githubOwner: 'z', githubStars: 1 })],
      NOW,
    );
    expect(ranks).toEqual([
      expect.objectContaining({ resourceId: 'zzz-repo', popularityRank: 1 }),
      { resourceId: 'aaa-site', popularityRank: 2, score: 0, stars: 0 },
    ]);
  });

  it('given a repo with no stars, then its score is 0 however recent it is, tying with non-GitHub links', () => {
    const ranks = computePluginPopularityRanks(
      [catalogRecord({ id: 'b-repo', githubOwner: 'b', lastPushedAt: daysAgo(0) }), nonGithubRecord('a-site')],
      NOW,
    );
    expect(ranks.map((r) => [r.resourceId, r.score])).toEqual([
      ['a-site', 0],
      ['b-repo', 0],
    ]);
  });

  it('given 9 stars, no forks and a commit just now, then the score is 1 and the entry reports the stars', () => {
    const [entry] = computePluginPopularityRanks([catalogRecord({ id: 'a', githubStars: 9, lastPushedAt: daysAgo(0) })], NOW);
    expect(entry.score).toBeCloseTo(1, 10);
    expect(entry.stars).toBe(9);
  });

  it('given forks, then they add 0.3 × log10(1 + forks)', () => {
    expect(popScore([catalogRecord({ id: 'a', githubStars: 9, githubForks: 9, lastPushedAt: daysAgo(0) })])).toBeCloseTo(1.3, 10);
  });

  it('given a commit 45 days old, then the score is half of one made just now', () => {
    const fresh = popScore([catalogRecord({ id: 'a', githubStars: 9, lastPushedAt: daysAgo(0) })]);
    const older = popScore([catalogRecord({ id: 'a', githubStars: 9, lastPushedAt: daysAgo(45) })]);
    expect(older / fresh).toBeCloseTo(0.5, 10);
  });

  it('given a commit dated after the ranking moment, then it counts as just now (recency is capped at 1)', () => {
    const fresh = popScore([catalogRecord({ id: 'a', githubStars: 9, lastPushedAt: daysAgo(0) })]);
    expect(popScore([catalogRecord({ id: 'a', githubStars: 9, lastPushedAt: daysAgo(-30) })])).toBeCloseTo(fresh, 10);
  });

  it('given no commit date, or one that does not parse, then the repo is scored as ten years stale', () => {
    const stale = popScore([catalogRecord({ id: 'a', githubStars: 9, lastPushedAt: daysAgo(3650) })]);
    const none = popScore([catalogRecord({ id: 'a', githubStars: 9 })]);
    expect(none).toBeGreaterThan(0);
    expect(none / stale).toBeCloseTo(1, 10);
    expect(popScore([catalogRecord({ id: 'a', githubStars: 9, lastPushedAt: 'garbage' })])).toBe(none);
  });

  it('given a default-branch commit date, then it is used over lastPushedAt; when it is null, lastPushedAt is', () => {
    const fresh = popScore([catalogRecord({ id: 'a', githubStars: 9, lastPushedAt: daysAgo(0) })]);
    const branch = catalogRecord({ id: 'a', githubStars: 9, defaultBranchCommittedAt: daysAgo(0), lastPushedAt: daysAgo(900) });
    const nullBranch = catalogRecord({ id: 'a', githubStars: 9, defaultBranchCommittedAt: null, lastPushedAt: daysAgo(0) });
    expect(popScore([branch])).toBeCloseTo(fresh, 10);
    expect(popScore([nullBranch])).toBeCloseTo(fresh, 10);
  });

  it('given stars past 1500, then they score no higher than 1500, and the tie breaks by id', () => {
    const ranks = computePluginPopularityRanks(
      [
        catalogRecord({ id: 'b-huge', githubStars: 50_000, lastPushedAt: daysAgo(0) }),
        catalogRecord({ id: 'a-capped', githubStars: 1500, lastPushedAt: daysAgo(0) }),
      ],
      NOW,
    );
    expect(ranks.map((r) => [r.resourceId, r.stars])).toEqual([
      ['a-capped', 1500],
      ['b-huge', 50_000],
    ]);
    expect(ranks[0].score).toBe(ranks[1].score);
  });

  it('given forks past 300, then they score no higher than 300', () => {
    const withForks = (githubForks: number) =>
      popScore([catalogRecord({ id: 'a', githubStars: 9, githubForks, lastPushedAt: daysAgo(0) })]);
    expect(withForks(10_000)).toBe(withForks(300));
  });

  it('given starsLastYear, then it is scored instead of total stars, while the entry still reports total stars', () => {
    const [entry] = computePluginPopularityRanks(
      [catalogRecord({ id: 'a', githubStars: 5000, starsLastYear: 9, lastPushedAt: daysAgo(0) })],
      NOW,
    );
    expect(entry.score).toBeCloseTo(1, 10);
    expect(entry.stars).toBe(5000);
  });

  it('given starsLastYear of 0, then the repo scores 0 however many total stars it has', () => {
    expect(popScore([catalogRecord({ id: 'a', githubStars: 5000, starsLastYear: 0, lastPushedAt: daysAgo(0) })])).toBe(0);
  });

  it('given a UE5 version, then the score gets a 1.2 bonus; UE4 versions and none do not', () => {
    const withVersions = (ueVersions: string[]) =>
      popScore([catalogRecord({ id: 'a', githubStars: 9, lastPushedAt: daysAgo(0), ueVersions })]);
    expect(withVersions(['UE5'])).toBeCloseTo(1.2, 10);
    expect(withVersions(['5.4', '4.27'])).toBeCloseTo(1.2, 10);
    expect(withVersions(['4.27'])).toBeCloseTo(1, 10);
    expect(withVersions([])).toBeCloseTo(1, 10);
  });

  it('given a record with no ueVersions field, then it scores as if it listed none', () => {
    const record = catalogRecord({ id: 'a', githubStars: 9, lastPushedAt: daysAgo(0) });
    delete (record as Partial<CatalogResource>).ueVersions;
    expect(popScore([record])).toBeCloseTo(1, 10);
  });

  it('given an archived repo, then its score is a tenth', () => {
    expect(popScore([catalogRecord({ id: 'a', githubStars: 9, lastPushedAt: daysAgo(0), isArchived: true })])).toBeCloseTo(0.1, 10);
  });

  it('given a curation popularityMultiplier, then the score is scaled by it, and a negative one counts as 0', () => {
    const withCuration = (curation: unknown) =>
      popScore([catalogRecord({ id: 'a', githubStars: 9, lastPushedAt: daysAgo(0), curation })]);
    expect(withCuration({ status: 'flagged', note: '', reviewedAt: '', popularityMultiplier: 0.5 })).toBeCloseTo(0.5, 10);
    expect(withCuration({ status: 'approved', note: '', reviewedAt: '', popularityMultiplier: 2 })).toBeCloseTo(2, 10);
    expect(withCuration({ note: '', reviewedAt: '', popularityMultiplier: -3 })).toBe(0);
    expect(withCuration(null)).toBeCloseTo(1, 10);
  });

  it('given funding links, a creation date, a name or an owner, then the score does not change', () => {
    const base = popScore([catalogRecord({ id: 'a', githubStars: 9, lastPushedAt: daysAgo(0) })]);
    const extra = catalogRecord({
      id: 'a',
      githubStars: 9,
      lastPushedAt: daysAgo(0),
      fundingLinks: [{ platform: 'github', url: 'https://github.com/sponsors/a' }],
      repoCreatedAt: daysAgo(100),
      name: 'Zzz',
      githubOwner: 'someone',
    });
    expect(popScore([extra])).toBe(base);
  });

  it('given a record with no githubStars or githubForks fields, then it reports 0 stars and scores 0', () => {
    const record = catalogRecord({ id: 'a', lastPushedAt: daysAgo(0) });
    delete (record as Partial<CatalogResource>).githubStars;
    delete (record as Partial<CatalogResource>).githubForks;
    expect(computePluginPopularityRanks([record], NOW)).toEqual([{ resourceId: 'a', popularityRank: 1, score: 0, stars: 0 }]);
  });

  it('given the same resources in another order, then the ranks are the same', () => {
    const records = [
      catalogRecord({ id: 'a', githubStars: 100, lastPushedAt: daysAgo(10) }),
      catalogRecord({ id: 'b', githubStars: 40, lastPushedAt: daysAgo(1) }),
      nonGithubRecord('c'),
      catalogRecord({ id: 'd', githubStars: 600, lastPushedAt: daysAgo(400), isArchived: true }),
    ];
    expect(computePluginPopularityRanks([...records].reverse(), NOW)).toEqual(computePluginPopularityRanks(records, NOW));
  });
});
