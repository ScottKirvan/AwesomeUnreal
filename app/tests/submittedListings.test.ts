import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { enrichEntry } from '../src/lib/githubEnricher.js';
import { findNewPluginsForCodeReview, mergeEnrichedResources, planEnrich } from '../src/lib/incremental.js';
import {
  applySubmittedListings,
  mergeSubmittedEntries,
  parseListedSubmissions,
  type ListedSubmission,
} from '../src/lib/submittedListings.js';
import type { CatalogOutput, CatalogResource, ParsedEntry } from '../src/lib/types.js';
import { makeResourceId } from '../src/lib/url.js';

const NOW = '2026-12-27T00:00:00.000Z';

function readmeEntry(subjectUrl: string, name: string, overrides: Partial<ParsedEntry> = {}): ParsedEntry {
  const gh = /^https:\/\/github\.com\/([^/]+)\/([^/]+)$/.exec(subjectUrl);
  return {
    id: makeResourceId(subjectUrl, name),
    subjectUrl,
    name,
    category: 'Networking',
    categorySlug: 'networking',
    categoryGroup: 'Plugins',
    categoryGroupSlug: 'plugins',
    description: `${name} from the README`,
    sourceType: gh ? 'github' : 'external',
    ...(gh ? { githubOwner: gh[1], githubRepo: gh[2] } : {}),
    ...overrides,
  };
}

function listed(subjectUrl: string, name: string, overrides: Partial<ListedSubmission> = {}): ListedSubmission {
  return {
    id: `sub-${name}`,
    name,
    description: `${name}, as submitted`,
    subjectUrl,
    category: 'Networking',
    status: 'published',
    resourceId: makeResourceId(subjectUrl, name),
    autoqa: null,
    ...overrides,
  };
}

// Stands in for enrichEntry on GitHub entries, which needs the network.
function fakeEnrich(entry: ParsedEntry): CatalogResource {
  return {
    ...entry,
    githubStars: 3,
    githubForks: 0,
    lastPushedAt: null,
    repoCreatedAt: null,
    isArchived: false,
    license: 'MIT',
    headSha: null,
    topics: [],
    fundingLinks: [],
    ueVersions: [],
    upluginMeta: null,
    moduleType: 'unknown',
    hasBuildCs: false,
    aiReviewSummary: { status: 'stub', summary: null },
    readmeHtmlPath: null,
    updatedAt: NOW,
  };
}

// One enrichment run as app/scripts/enrich.ts does it, from the README entries, the listed
// submissions and the previous run's catalog.
async function enrichRun(readme: ParsedEntry[], submissions: ListedSubmission[], previous: CatalogResource[] | null) {
  const entries = mergeSubmittedEntries(readme, submissions);
  const cache: CatalogOutput | null = previous
    ? { generatedAt: NOW, sourceRepo: 'x', totalCount: previous.length, categories: [], resources: previous }
    : null;
  const { toEnrich, cachedToKeep } = planEnrich(entries, cache, 'incremental');
  const fresh = await Promise.all(
    toEnrich.map(async (e) => (e.sourceType === 'github' ? fakeEnrich(e) : (await enrichEntry(e, { now: NOW })).resource)),
  );
  return applySubmittedListings(mergeEnrichedResources(entries, cachedToKeep, fresh), entries, submissions);
}

describe('given listed submissions and the README entries', () => {
  const readme = [readmeEntry('https://github.com/a/listed', 'Listed')];

  it('when neither has the other, then each submission is appended as a staging entry in the category the README gives its name', () => {
    const submission = listed('https://github.com/b/new', 'New');
    const entries = mergeSubmittedEntries(readme, [submission]);
    expect(entries.map((e) => e.id)).toEqual([readme[0].id, submission.resourceId]);
    expect(entries[1]).toEqual({
      id: submission.resourceId,
      subjectUrl: 'https://github.com/b/new',
      name: 'New',
      category: 'Networking',
      categorySlug: 'networking',
      categoryGroup: 'Plugins',
      categoryGroupSlug: 'plugins',
      description: 'New, as submitted',
      sourceType: 'github',
      githubOwner: 'b',
      githubRepo: 'new',
      isStaging: true,
      submission: { id: 'sub-New', autoqa: null },
    });
  });

  it('when a submission names a category the README lacks, then its slug is made from the name', () => {
    const [, entry] = mergeSubmittedEntries(readme, [listed('https://example.com/x', 'X', { category: 'Brand New & Odd' })]);
    expect(entry.categorySlug).toBe('brand-new-and-odd');
    expect(entry.categoryGroup).toBeUndefined();
    expect(entry.sourceType).toBe('external');
  });

  it('when there are none, then the entries are unchanged', () => {
    expect(mergeSubmittedEntries(readme, [])).toEqual(readme);
  });

  it('when the README lists a submission\'s GitHub URL in another letter case, then there is one entry, with the submission\'s id', () => {
    const submission = listed('https://github.com/owner/repo', 'repo');
    const gained = readmeEntry('https://github.com/Owner/Repo', 'Repo');
    expect(gained.id).not.toBe(submission.resourceId);
    const entries = mergeSubmittedEntries([...readme, gained], [submission]);
    expect(entries).toHaveLength(2);
    expect(entries[1]).toEqual({ ...gained, id: submission.resourceId });
  });

  it('when the README lists a submission\'s non-GitHub URL under another name, then there is one entry, with the submission\'s id', () => {
    const submission = listed('https://example.com/tool', 'Submitted Name');
    const gained = readmeEntry('https://example.com/tool', 'README Name');
    expect(gained.id).not.toBe(submission.resourceId);
    const entries = mergeSubmittedEntries([...readme, gained], [submission]);
    expect(entries.map((e) => [e.id, e.name, e.isStaging, e.submission])).toEqual([
      [readme[0].id, 'Listed', undefined, undefined],
      [submission.resourceId, 'README Name', undefined, undefined],
    ]);
  });

  it('when two listed submissions share a subject key, then the first is kept', () => {
    const entries = mergeSubmittedEntries([], [listed('https://github.com/a/x', 'x'), listed('https://github.com/A/X', 'X')]);
    expect(entries.map((e) => e.submission?.id)).toEqual(['sub-x']);
  });
});

describe('given enrichment runs before and after the README gains a published submission', () => {
  const other = readmeEntry('https://github.com/a/listed', 'Listed');

  it.each([
    ['a GitHub repository, spelled in another case by the README', 'https://github.com/owner/repo', 'repo', 'https://github.com/Owner/Repo', 'Repo'],
    ['a non-GitHub URL, named differently by the README', 'https://example.com/tool', 'Submitted Name', 'https://example.com/tool', 'README Name'],
  ])('when it is %s, then the ordinary listing replaces it: one listing, the same id, no staging marks', async (_case, url, name, readmeUrl, readmeName) => {
    const review = { scope: 'full' as const, evaluatedAt: NOW, buckets: [] };
    const submission = listed(url, name, {
      autoqa: {
        outcome: { version: 1, runId: 7, evaluatedAt: NOW, rules: [], safety: { verdict: 'safe', failedChecks: [] }, blacklist: { checked: false, reason: 'none' } },
        codeReview: review,
      },
    });

    const before = await enrichRun([other], [submission], null);
    expect(before.map((r) => r.id)).toEqual([other.id, submission.resourceId]);
    expect(before[1]).toMatchObject({ isStaging: true, submission: { id: submission.id }, codeReview: review, name });

    const after = await enrichRun([other, readmeEntry(readmeUrl, readmeName)], [submission], before);
    expect(after.map((r) => r.id)).toEqual([other.id, submission.resourceId]);
    expect(after[1].name).toBe(readmeName);
    expect(after[1].subjectUrl).toBe(readmeUrl);
    expect(after[1].isStaging).toBeUndefined();
    expect(after[1].submission).toBeUndefined();
    expect(after[1].codeReview).toBeUndefined();

    const later = await enrichRun([other, readmeEntry(readmeUrl, readmeName)], [submission], after);
    expect(later).toEqual(after);
  });

  it('when a later run reads the same listed submissions, then the submitted listing is kept unchanged', async () => {
    const submission = listed('https://example.com/kept', 'Kept');
    const first = await enrichRun([other], [submission], null);
    expect(await enrichRun([other], [submission], first)).toEqual(first);
  });

  it('when the submission is no longer listed (an editor unpublished it), then the next run drops it', async () => {
    const submission = listed('https://example.com/gone', 'Gone');
    const first = await enrichRun([other], [submission], null);
    expect((await enrichRun([other], [], first)).map((r) => r.id)).toEqual([other.id]);
  });
});

describe('given a newly enriched submitted plugin that autoQA reviewed', () => {
  it('then the deploy does not queue another code review for it, as enrich.ts asks', () => {
    const review = { scope: 'full' as const, evaluatedAt: NOW, buckets: [] };
    const submission = listed('https://github.com/me/NewPlugin', 'NewPlugin', {
      autoqa: { outcome: { version: 1, runId: 1, evaluatedAt: NOW, rules: [], safety: { verdict: 'safe', failedChecks: [] }, blacklist: { checked: false, reason: 'none' } }, codeReview: review },
    });
    const entries = mergeSubmittedEntries([], [submission]);
    const fresh = [{ ...fakeEnrich(entries[0]), upluginMeta: { modules: [], plugins: [], supportedTargetPlatforms: [], hasPrebuiltBinaries: false, upluginPath: 'NewPlugin.uplugin' } }];
    const cache: CatalogOutput = { generatedAt: NOW, sourceRepo: 'x', totalCount: 0, categories: [], resources: [] };
    expect(findNewPluginsForCodeReview(fresh, cache)).toHaveLength(1);
    expect(findNewPluginsForCodeReview(applySubmittedListings(fresh, entries, [submission]), cache)).toEqual([]);
  });
});

describe('given a cached record whose entry now has another id', () => {
  it('then it is enriched afresh rather than kept under its old id', () => {
    const entry = readmeEntry('https://example.com/moved', 'Moved');
    const cached = { ...fakeEnrich(entry), id: 'old-id-000000' };
    const plan = planEnrich([entry], { generatedAt: NOW, sourceRepo: 'x', totalCount: 1, categories: [], resources: [cached] }, 'incremental');
    expect(plan.cachedToKeep).toEqual([]);
    expect(plan.toEnrich.map((e) => e.id)).toEqual([entry.id]);
  });
});

describe('parseListedSubmissions', () => {
  it('given the file autoQA writes, then it returns its submissions', () => {
    const submission = listed('https://example.com/a', 'A');
    expect(parseListedSubmissions({ submissions: [submission] })).toEqual([submission]);
  });

  it.each([
    [{}, /no "submissions" array/],
    [{ submissions: [1] }, /submissions\[0\] is not an object/],
    [{ submissions: [{ ...listed('https://example.com/a', 'A'), resourceId: '' }] }, /no string resourceId/],
    [{ submissions: [{ ...listed('https://example.com/a', 'A'), autoqa: 'x' }] }, /autoqa is not an object/],
  ])('given %j, then it refuses it', (file, message) => {
    expect(() => parseListedSubmissions(file)).toThrow(message);
  });
});

describe('given the committed fixture catalog the site builds and the Worker tests use', () => {
  const fixture = JSON.parse(
    readFileSync(path.resolve(process.cwd(), '../worker/test/fixtures/app-public/catalog.json'), 'utf8'),
  ) as CatalogOutput;
  const submittedRecord = fixture.resources.find((r) => r.submission);

  it('then its submitted listing is exactly what enrichment makes of the listed submission it came from', async () => {
    expect(submittedRecord).toBeDefined();
    const file = JSON.parse(
      readFileSync(path.resolve(process.cwd(), '../worker/test/fixtures/listed-submissions.json'), 'utf8'),
    );
    const submissions = parseListedSubmissions(file);
    const readme = fixture.resources.filter((r) => !r.submission);
    const [record] = (await enrichRun(readme, submissions, readme)).filter((r) => r.submission);
    expect(record).toEqual({ ...submittedRecord, updatedAt: NOW });
  });
});

describe('submittedBy metadata on listed submissions', () => {
  it('carries submittedBy from listed submission onto entry and resource, and clears it when removed', () => {
    const sub: ListedSubmission = {
      ...listed('https://example.com/sub', 'Sub'),
      submittedBy: { did: 'did:plc:alice', handle: 'alice.bsky.social', displayName: 'Alice' },
    };
    expect(parseListedSubmissions({ submissions: [sub] })[0].submittedBy).toEqual(sub.submittedBy);
    expect(() =>
      parseListedSubmissions({ submissions: [{ ...sub, submittedBy: { did: '' } }] }),
    ).toThrow(/submittedBy must have a non-empty string did/);

    const entries = mergeSubmittedEntries([], [sub]);
    expect(entries[0].submittedBy).toEqual(sub.submittedBy);

    const applied = applySubmittedListings([fakeEnrich(entries[0])], entries, [sub]);
    expect(applied[0].submittedBy).toEqual(sub.submittedBy);

    const cleared = applySubmittedListings(applied, [readmeEntry(sub.subjectUrl, sub.name)], []);
    expect(cleared[0].submittedBy).toBeUndefined();
  });
});
