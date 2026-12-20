import { describe, expect, it } from 'vitest';
import { planEnrich } from '../src/lib/incremental.js';
import { resolveSlices, slicesPerDayFromCron } from '../src/lib/slice.js';
import type { CatalogOutput, CatalogResource, ParsedEntry } from '../src/lib/types.js';

const HOUR = 60 * 60 * 1000;
const NOW = new Date('2026-12-19T12:00:00Z');

function githubEntry(n: number): ParsedEntry {
  return {
    id: `repo${n}-000000`,
    subjectUrl: `https://github.com/Foo/Repo${n}`,
    name: `Repo ${n}`,
    category: 'Tools',
    categorySlug: 'tools',
    description: `Repo ${n} desc`,
    sourceType: 'github',
    githubOwner: 'Foo',
    githubRepo: `Repo${n}`,
  };
}

function externalEntry(n: number): ParsedEntry {
  return {
    id: `site${n}-000000`,
    subjectUrl: `https://example.com/site${n}`,
    name: `Site ${n}`,
    category: 'Links',
    categorySlug: 'links',
    description: `Site ${n} desc`,
    sourceType: 'external',
  };
}

function cached(entry: ParsedEntry, hoursAgo: number, extra: Partial<CatalogResource> = {}): CatalogResource {
  return {
    ...entry,
    githubStars: 10,
    githubForks: 1,
    lastPushedAt: null,
    repoCreatedAt: null,
    isArchived: false,
    license: null,
    headSha: 'sha',
    topics: [],
    fundingLinks: [],
    ueVersions: [],
    upluginMeta: null,
    moduleType: 'runtime',
    hasBuildCs: false,
    aiReviewSummary: { status: 'stub', summary: null },
    readmeHtmlPath: null,
    updatedAt: new Date(NOW.getTime() - hoursAgo * HOUR).toISOString(),
    enrichmentStatus: 'ok',
    ...extra,
  };
}

function catalogOf(resources: CatalogResource[]): CatalogOutput {
  return {
    generatedAt: NOW.toISOString(),
    sourceRepo: 'ScottKirvan/awesome-unreal',
    totalCount: resources.length,
    categories: [],
    resources,
  };
}

const ids = (entries: ParsedEntry[]) => entries.map((e) => e.id);

describe('slicesPerDayFromCron', () => {
  it.each([
    ['30 */6 * * *', 4],
    ['0 0,6,12,18 * * *', 4],
    ['0 * * * *', 24],
    ['15 3 * * *', 1],
    ['0 */5 * * *', 5],
    ['0 2-10/4 * * *', 3],
    ['0 1-3,20 * * *', 4],
    ['0 18/3 * * *', 2],
  ])('counts the runs per day of %s as %i', (cron, expected) => {
    expect(slicesPerDayFromCron(cron)).toBe(expected);
  });

  it.each([
    ['*/10 * * * *', 'more than one run an hour'],
    ['0 0 * * 1', 'not every day'],
    ['0 0 1 * *', 'not every day'],
    ['0 25 * * *', 'hour out of range'],
    ['0 */0 * * *', 'zero step'],
    ['not a cron', 'malformed'],
    ['0 6 * *', 'too few fields'],
  ])('rejects %s (%s)', (cron) => {
    expect(() => slicesPerDayFromCron(cron)).toThrow(/cron/i);
  });
});

describe('resolveSlices', () => {
  it('uses an explicit slice count', () => {
    expect(resolveSlices({ slices: '3' })).toBe(3);
  });

  it('derives the slice count from the schedule that started the run', () => {
    expect(resolveSlices({ schedule: '30 */6 * * *' })).toBe(4);
  });

  it('prefers an explicit slice count over the schedule', () => {
    expect(resolveSlices({ slices: '2', schedule: '30 */6 * * *' })).toBe(2);
  });

  it.each(['0', '-1', '1.5', 'four', ''])('rejects the slice count %j', (slices) => {
    expect(() => resolveSlices({ slices })).toThrow(/--slices/);
  });

  it('requires a slice count or a schedule', () => {
    expect(() => resolveSlices({})).toThrow(/--slices.*--schedule/);
  });
});

describe('planEnrich in slice mode', () => {
  const entries = Array.from({ length: 8 }, (_, i) => githubEntry(i + 1));

  it('given 8 healthy GitHub entries and 4 slices, when a run plans, then it enriches only the 2 refreshed longest ago', () => {
    const catalog = catalogOf(entries.map((e, i) => cached(e, [5, 20, 1, 18, 7, 3, 2, 6][i])));
    const plan = planEnrich(entries, catalog, 'slice', undefined, { slices: 4, now: NOW });
    expect(ids(plan.toEnrich)).toEqual(['repo2-000000', 'repo4-000000']);
    expect(plan.cachedToKeep).toHaveLength(6);
  });

  it('given a GitHub entry count that does not divide evenly, then the slice size rounds up', () => {
    const nine = [...entries, githubEntry(9)];
    const catalog = catalogOf(nine.map((e, i) => cached(e, i)));
    const plan = planEnrich(nine, catalog, 'slice', undefined, { slices: 4, now: NOW });
    expect(plan.toEnrich).toHaveLength(3);
  });

  it('given a full enrichment followed by the 4-a-day schedule, when two days of runs happen, then each run takes a quarter and every entry is enriched once a day', () => {
    let catalog = catalogOf(entries.map((e) => cached(e, 0)));
    const enrichedPerRun: string[][] = [];

    for (let run = 1; run <= 8; run += 1) {
      const now = new Date(NOW.getTime() + run * 6 * HOUR);
      const plan = planEnrich(entries, catalog, 'slice', undefined, { slices: 4, now });
      enrichedPerRun.push(ids(plan.toEnrich));
      const refreshed = plan.toEnrich.map((e) => cached(e, 0, { updatedAt: now.toISOString() }));
      catalog = catalogOf([...plan.cachedToKeep, ...refreshed]);
    }

    expect(enrichedPerRun.map((run) => run.length)).toEqual([2, 2, 2, 2, 2, 2, 2, 2]);
    expect(enrichedPerRun.slice(0, 4).flat().sort()).toEqual(ids(entries).sort());
    expect(enrichedPerRun.slice(4).flat().sort()).toEqual(ids(entries).sort());
  });

  it('given failed entries, then they are enriched on top of the slice', () => {
    const catalog = catalogOf(
      entries.map((e, i) =>
        cached(e, i, i === 0 ? { enrichmentStatus: 'rate_limited' } : i === 1 ? { enrichmentStatus: 'not_found' } : {}),
      ),
    );
    const plan = planEnrich(entries, catalog, 'slice', undefined, { slices: 4, now: NOW });
    expect(ids(plan.toEnrich)).toEqual(['repo1-000000', 'repo2-000000', 'repo7-000000', 'repo8-000000']);
    expect(plan.cachedToKeep.map((r) => r.id)).not.toContain('repo1-000000');
  });

  it('given entries new to the README, then they are enriched on top of the slice', () => {
    const catalog = catalogOf(entries.slice(0, 6).map((e, i) => cached(e, i)));
    const plan = planEnrich(entries, catalog, 'slice', undefined, { slices: 4, now: NOW });
    expect(ids(plan.toEnrich)).toEqual(['repo5-000000', 'repo6-000000', 'repo7-000000', 'repo8-000000']);
  });

  it('given entries not refreshed for a day or more (a skipped run), then they are all enriched even beyond the slice', () => {
    const catalog = catalogOf(entries.map((e, i) => cached(e, i < 3 ? 24 + i : i)));
    const plan = planEnrich(entries, catalog, 'slice', undefined, { slices: 4, now: NOW });
    expect(ids(plan.toEnrich)).toEqual(['repo1-000000', 'repo2-000000', 'repo3-000000']);
  });

  it('given external entries, then they are always refreshed (no GitHub calls) and do not count towards the slice', () => {
    const mixed = [externalEntry(1), ...entries.slice(0, 4), externalEntry(2)];
    const catalog = catalogOf(mixed.map((e, i) => cached(e, i)));
    const plan = planEnrich(mixed, catalog, 'slice', undefined, { slices: 4, now: NOW });
    expect(ids(plan.toEnrich)).toEqual(['site1-000000', 'repo4-000000', 'site2-000000']);
  });

  it('given equally stale entries, then README order breaks the tie, and an unreadable updatedAt counts as oldest', () => {
    const catalog = catalogOf(
      entries.map((e, i) => cached(e, 3, i === 6 ? { updatedAt: 'not a date' } : {})),
    );
    const plan = planEnrich(entries, catalog, 'slice', undefined, { slices: 4, now: NOW });
    expect(ids(plan.toEnrich)).toEqual(['repo1-000000', 'repo7-000000']);
  });

  it('keeps cached entries with the README text refreshed', () => {
    const catalog = catalogOf(entries.map((e, i) => cached({ ...e, name: 'Old name' }, i)));
    const plan = planEnrich(entries, catalog, 'slice', undefined, { slices: 4, now: NOW });
    const kept = plan.cachedToKeep.find((r) => r.id === 'repo1-000000');
    expect(kept?.name).toBe('Repo 1');
    expect(kept?.githubStars).toBe(10);
  });

  it('given the cached catalog is missing, then every entry is enriched', () => {
    const plan = planEnrich(entries, null, 'slice', undefined, { slices: 4, now: NOW });
    expect(plan.toEnrich).toEqual(entries);
    expect(plan.cachedToKeep).toEqual([]);
  });

  it('requires a slice count', () => {
    expect(() => planEnrich(entries, catalogOf([]), 'slice')).toThrow(/slice/);
  });
});
