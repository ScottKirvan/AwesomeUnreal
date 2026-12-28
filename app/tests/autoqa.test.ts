import { describe, expect, it } from 'vitest';
import {
  BLACKLIST_NOT_CHECKED,
  BLACKLIST_SOURCE,
  blacklistMatches,
  decideAutoqa,
  forkDiverges,
  needsDivergenceCheck,
  pass1Rules,
  redactCodeReview,
  validCodeReview,
  type ClaimedSubmission,
  type ListingSnapshot,
  type Pass1Result,
} from '../src/lib/autoqa.js';
import type { CatalogResource, CodeReviewReport } from '../src/lib/types.js';
import { makeResourceId } from '../src/lib/url.js';

const NOW = new Date('2026-12-27T00:00:00Z');

function record(overrides: Partial<CatalogResource> = {}): CatalogResource {
  return {
    id: 'x',
    subjectUrl: 'https://github.com/me/Plugin',
    name: 'Plugin',
    category: 'AI',
    categorySlug: 'ai',
    description: 'd',
    sourceType: 'github',
    githubOwner: 'me',
    githubRepo: 'Plugin',
    githubStars: 1,
    githubForks: 0,
    lastPushedAt: '2026-11-01T00:00:00Z',
    repoCreatedAt: '2024-01-01T00:00:00Z',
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
    updatedAt: NOW.toISOString(),
    ...overrides,
  };
}

const listing = (id: string, subjectUrl: string, overrides: Partial<ListingSnapshot> = {}): ListingSnapshot => ({
  id,
  subjectUrl,
  isFork: false,
  isArchived: false,
  forkParent: null,
  ...overrides,
});

const rulesOf = (r: CatalogResource, listings: ListingSnapshot[] = [], parentDiverges: boolean | null = null) =>
  pass1Rules(r, listings, { now: NOW, parentDiverges }).map((x) => [x.rule, x.outcome, x.needs ?? null]);

describe('pass 1 fork rules (au_vetting.md step 2)', () => {
  it('given an ordinary licensed, active repository, then no rule applies', () => {
    expect(rulesOf(record())).toEqual([]);
  });

  it('rule 1: given a fork whose upstream the catalog does not list, then it is allowed', () => {
    expect(rulesOf(record({ isFork: true, forkParent: 'up/Plugin' }))).toEqual([['fork-parent-not-listed', 'allow', null]]);
  });

  it('rule 2: given the upstream of a listed fork, then it is allowed and the replacement goes to an editor', () => {
    const forks = [listing('down-1', 'https://github.com/down/Plugin', { isFork: true, forkParent: 'ME/plugin' })];
    const [rule] = pass1Rules(record(), forks, { now: NOW, parentDiverges: null });
    expect([rule.rule, rule.outcome, rule.needs]).toEqual(['upstream-of-listed-fork', 'allow', 'editor']);
    expect(rule.detail).toContain('down-1');
  });

  it('rule 3: given a fork of an archived listing that diverges, then it is allowed and the replacement goes to an editor', () => {
    const parent = [listing('up-1', 'https://github.com/Up/Plugin', { isArchived: true })];
    const fork = record({ isFork: true, forkParent: 'up/plugin' });
    expect(needsDivergenceCheck(fork, parent)).toBe(true);
    expect(rulesOf(fork, parent, true)).toEqual([['fork-of-archived-listed', 'allow', 'editor']]);
  });

  it.each([
    ['an active listing', false, true],
    ['an archived listing it does not diverge from', true, false],
    ['an archived listing, when divergence is unknown', true, null],
  ])('given a fork of %s, then it is held for an editor', (_case, archived, diverges) => {
    const parent = [listing('up-1', 'https://github.com/up/Plugin', { isArchived: archived })];
    const fork = record({ isFork: true, forkParent: 'up/Plugin' });
    expect(needsDivergenceCheck(fork, parent)).toBe(archived);
    expect(rulesOf(fork, parent, diverges)).toEqual([['fork-of-listed', 'hold', 'editor']]);
  });

  it("rule 4: given a license GitHub can't classify, then it is held, saying the license needs checking rather than that there is none", () => {
    const signals = [{ code: 'custom-license' as const, label: 'Custom License (NOASSERTION)', evidence: 'GitHub reports NOASSERTION' }];
    const [rule] = pass1Rules(record({ license: null, reviewSignals: signals }), [], { now: NOW, parentDiverges: null });

    expect([rule.rule, rule.outcome, rule.needs]).toEqual(['questionable-license', 'hold', 'petition']);
    expect(rule.detail).not.toContain('no open-source license');
    expect(rule.detail).toContain('Custom License (NOASSERTION)');
  });

  it('rule 4: given no open-source license, then a petition is required', () => {
    expect(rulesOf(record({ license: null }))).toEqual([['questionable-license', 'hold', 'petition']]);
  });

  it('rule 4: given royalty or custom terms in its README, then a petition is required', () => {
    const signals = [{ code: 'royalty-eula' as const, label: 'Royalty / Custom EULA', evidence: '' }];
    expect(rulesOf(record({ reviewSignals: signals }))).toEqual([['questionable-license', 'hold', 'petition']]);
  });

  it.each([
    [{ isArchived: true }],
    [{ lastPushedAt: '2023-12-26T00:00:00Z' }],
  ])('rule 4: given an abandoned repository (%j), then a petition is required', (overrides) => {
    expect(rulesOf(record(overrides))).toEqual([['abandoned', 'hold', 'petition']]);
  });

  it('given a push just inside the abandonment window, then it is not abandoned', () => {
    expect(rulesOf(record({ lastPushedAt: '2023-12-28T00:00:00Z' }))).toEqual([]);
  });

  it('given a URL that is not a GitHub repository, then pass 1 has no fork, license or activity rule for it', () => {
    expect(rulesOf(record({ sourceType: 'external', githubOwner: undefined, githubRepo: undefined, license: null }))).toEqual([]);
  });
});

describe('blacklistMatches (rejected submissions, au_vetting.md step 4)', () => {
  const rejected = (id: string, subjectUrl: string, forkParent: string | null | undefined = null) => ({ id, subjectUrl, reason: `why ${id}`, forkParent });
  const relations = (subjectUrl: string, fork: Partial<CatalogResource>, rejections: ReturnType<typeof rejected>[]) =>
    blacklistMatches(subjectUrl, { isFork: false, ...fork }, rejections).map((m) => [m.submissionId, m.relation]);

  it.each([
    ['the same repository', 'https://github.com/me/Plugin', {}, [rejected('a', 'https://github.com/me/Plugin')], [['a', 'same']]],
    ['the same repository in another case', 'https://github.com/me/plugin', {}, [rejected('a', 'https://github.com/ME/Plugin')], [['a', 'same']]],
    ['the repository it forks', 'https://github.com/me/Plugin', { isFork: true, forkParent: 'Up/Plugin' }, [rejected('a', 'https://github.com/up/plugin')], [['a', 'fork-of-rejected']]],
    ['a fork of it', 'https://github.com/me/Plugin', {}, [rejected('a', 'https://github.com/fk/Plugin', 'ME/plugin')], [['a', 'upstream-of-rejected']]],
    ['the same non-GitHub URL', 'https://example.com/tool', {}, [rejected('a', 'https://example.com/tool')], [['a', 'same']]],
    ['an unrelated repository', 'https://github.com/me/Plugin', {}, [rejected('a', 'https://github.com/other/Plugin', 'other/base')], []],
    ['a fork whose upstream is unknown', 'https://github.com/me/Plugin', {}, [rejected('a', 'https://github.com/fk/Plugin', undefined)], []],
    ['a non-GitHub URL that differs only in path case', 'https://example.com/Tool', {}, [rejected('a', 'https://example.com/tool')], []],
  ])('given a rejection of %s, then it matches as expected', (_case, url, fork, rejections, expected) => {
    expect(relations(url, fork, rejections)).toEqual(expected);
  });
});

describe('forkDiverges (GitHub compare API)', () => {
  const answers = (compare: unknown, status = 200) => {
    const calls: string[] = [];
    const fetchFn = (async (url: string) => {
      calls.push(url);
      if (url.endsWith('/repos/me/Plugin')) {
        return Response.json({ default_branch: 'dev', parent: { full_name: 'up/Plugin', default_branch: 'main', owner: { login: 'up' } } });
      }
      return Response.json(compare, { status });
    }) as typeof fetch;
    return { calls, fetchFn };
  };

  it('given commits ahead of the parent, then it diverges, compared across the fork network', async () => {
    const { calls, fetchFn } = answers({ ahead_by: 2 });
    expect(await forkDiverges('me', 'Plugin', { fetchFn })).toBe(true);
    expect(calls[1]).toBe(`https://api.github.com/repos/up/Plugin/compare/${encodeURIComponent('up:main...me:dev')}`);
  });

  it('given no commits ahead, then it does not diverge', async () => {
    expect(await forkDiverges('me', 'Plugin', answers({ ahead_by: 0 }))).toBe(false);
  });

  it('given GitHub fails, then it is unknown', async () => {
    expect(await forkDiverges('me', 'Plugin', answers({}, 500))).toBeNull();
  });
});

function report(safetyFindings: CodeReviewReport['buckets'][number]['findings'] = []): CodeReviewReport {
  return {
    scope: 'full',
    evaluatedAt: NOW.toISOString(),
    overallScore: 70,
    buckets: [
      { id: 'safety', label: 'Safety', score: 100, findings: safetyFindings },
      { id: 'quality', label: 'Code Quality', score: 40, findings: [] },
    ],
  };
}

const claim: ClaimedSubmission = {
  id: 'sub-1',
  name: 'Plugin',
  nameSource: 'github',
  description: 'd',
  subjectUrl: 'https://github.com/me/Plugin',
  category: 'AI',
};

function pass1(overrides: Partial<Pass1Result> = {}): Pass1Result {
  return { record: record(), failure: null, rules: [], existingListingId: null, scanUrl: claim.subjectUrl, rejections: [], ...overrides };
}

const decide = (overrides: Partial<Parameters<typeof decideAutoqa>[0]> = {}) =>
  decideAutoqa({ runId: 9, now: NOW.toISOString(), claim, pass1: pass1(), scanResult: 'success', review: report(), commitSha: 'abc', branch: 'main', ...overrides });

describe('pass 2 and the verdict (au_vetting.md step 4)', () => {
  it('given a safe review and nothing holding it, then it is published under its subject URL id, carrying the review', () => {
    const decision = decide();
    expect(decision.status).toBe('published');
    expect(decision.detail).toBeNull();
    expect(decision.resourceId).toBe(makeResourceId(claim.subjectUrl, claim.name));
    expect(decision.record.codeReview).toEqual({ ...report(), branch: 'main' });
    expect(decision.record.outcome).toEqual({
      version: 1,
      runId: 9,
      evaluatedAt: NOW.toISOString(),
      rules: [],
      safety: { verdict: 'safe', failedChecks: [], overallScore: 70, commitSha: 'abc', branch: 'main' },
      blacklist: { checked: true, against: BLACKLIST_SOURCE, rejectionsChecked: 0, matches: [] },
      repository: { forkParent: null },
    });
  });

  it('given the catalog already lists its subject URL, then it publishes under that listing\'s id', () => {
    expect(decide({ pass1: pass1({ existingListingId: 'listed-123456' }) }).resourceId).toBe('listed-123456');
  });

  it('given a failing Safety check, then it is held, naming the checks, and not published', () => {
    const decision = decide({
      review: report([{ bucket: 'safety', severity: 'fail', rule: 'uplugin-build-steps', message: 'm', penalty: 30 }, { bucket: 'safety', severity: 'warn', rule: 'helper-scripts-present', message: 'm', penalty: 10 }]),
    });
    expect(decision.status).toBe('held');
    expect(decision.resourceId).toBeNull();
    expect(decision.detail).toContain('uplugin-build-steps');
    expect(decision.detail).not.toContain('helper-scripts-present');
    expect(decision.record.outcome.safety.verdict).toBe('unsafe');
  });

  it('given a pass 1 hold and a safe review, then it is held with pass 1\'s reason', () => {
    const rules = pass1Rules(record({ license: null }), [], { now: NOW, parentDiverges: null });
    const decision = decide({ pass1: pass1({ rules }) });
    expect(decision.status).toBe('held');
    expect(decision.detail).toBe('GitHub reports no open-source license.');
  });

  it('given a URL that is not a GitHub repository, then nothing is scanned and it is held for an editor', () => {
    const decision = decide({ pass1: pass1({ scanUrl: null }), scanResult: 'skipped', review: null });
    expect(decision.status).toBe('held');
    expect(decision.record.outcome.safety.verdict).toBe('not_scanned');
    expect(decision.record.outcome.rules.map((r) => r.rule)).toEqual(['not-github']);
    expect(decision.record.codeReview).toBeNull();
  });

  it.each([
    ['pass 1 did not finish', { pass1: null }, /Pass 1/],
    ['enrichment failed', { pass1: pass1({ failure: { reason: 'not_found', stage: 'repo', url: 'u', httpStatus: 404, detail: 'Not Found' } }) }, /not_found/],
    ['the scan job failed', { scanResult: 'failure', review: null }, /scan job failure/],
    ['the scan was cancelled', { scanResult: 'cancelled', review: null }, /scan job cancelled/],
    ['the report has no Safety bucket', { review: { scope: 'full', buckets: [] } }, /Safety bucket/],
  ])('given %s, then it is autoqa_failed with the reason', (_case, overrides, reason) => {
    const decision = decide(overrides as Partial<Parameters<typeof decideAutoqa>[0]>);
    expect(decision.status).toBe('autoqa_failed');
    expect(decision.detail).toMatch(reason);
    expect(decision.resourceId).toBeNull();
  });

  it('given a secret found by gitleaks, then its location is not kept in the stored review', () => {
    const leaky = report([{ bucket: 'safety', severity: 'fail', rule: 'gitleaks-secrets', message: 'm', evidence: 'Source/Key.cpp:3', penalty: 30 }]);
    const decision = decide({ review: leaky });
    const finding = decision.record.codeReview!.buckets[0].findings[0];
    expect(finding.evidence).toBeUndefined();
    expect(finding.message).toMatch(/restricted/);
    expect(leaky.buckets[0].findings[0].evidence).toBe('Source/Key.cpp:3');
    expect(redactCodeReview(leaky)).toEqual(decision.record.codeReview && { ...decision.record.codeReview, branch: undefined });
  });

  it('given pass 1 did not finish, then the outcome says the blacklist was not checked', () => {
    expect(decide({ pass1: null }).record.outcome.blacklist).toEqual({ checked: false, reason: BLACKLIST_NOT_CHECKED });
  });

  it('given a matching rejection with no recorded reason, then it is held, saying so', () => {
    const rejections = [{ id: 'old', subjectUrl: claim.subjectUrl, reason: null, forkParent: null }];
    const decision = decide({ pass1: pass1({ rejections }) });
    expect(decision.status).toBe('held');
    expect(decision.detail).toBe(`An editor rejected this resource (submission old, ${claim.subjectUrl}): no reason was recorded.`);
  });

  it('validCodeReview accepts only a full report with a Safety bucket', () => {
    expect(validCodeReview(report())).not.toBeNull();
    expect(validCodeReview({ ...report(), scope: 'tree' })).toBeNull();
    expect(validCodeReview('nope')).toBeNull();
  });
});
