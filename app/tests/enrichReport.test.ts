import { describe, expect, it } from 'vitest';
import {
  formatEnrichFailureLog,
  formatEnrichStepSummary,
  type EnrichFailureRecord,
} from '../src/lib/enrichReport.js';

const rateLimited: EnrichFailureRecord = {
  id: 'foo-bar-123456',
  subjectUrl: 'https://github.com/Foo/Bar',
  failure: {
    reason: 'rate_limited',
    stage: 'repo',
    url: 'https://api.github.com/repos/Foo/Bar',
    httpStatus: 403,
    detail: 'API rate limit exceeded',
  },
  keptLastGoodData: true,
};

const notFound: EnrichFailureRecord = {
  id: 'gone-repo-abcdef',
  subjectUrl: 'https://github.com/Gone/Repo',
  failure: {
    reason: 'not_found',
    stage: 'repo',
    url: 'https://api.github.com/repos/Gone/Repo',
    httpStatus: 404,
    detail: 'Not Found',
  },
  keptLastGoodData: false,
};

const networkError: EnrichFailureRecord = {
  id: 'net-err-fedcba',
  subjectUrl: 'https://github.com/Net/Err',
  failure: {
    reason: 'error',
    stage: 'repo',
    url: 'https://api.github.com/repos/Net/Err',
    httpStatus: null,
    detail: 'fetch failed',
  },
  keptLastGoodData: false,
};

describe('formatEnrichFailureLog', () => {
  it('reports nothing when every entry enriched successfully', () => {
    expect(formatEnrichFailureLog([])).toEqual([]);
  });

  it('logs each failed entry with its reason, HTTP status and URL', () => {
    const log = formatEnrichFailureLog([rateLimited, notFound, networkError]).join('\n');
    expect(log).toContain('foo-bar-123456');
    expect(log).toContain('rate_limited');
    expect(log).toContain('HTTP 403');
    expect(log).toContain('https://api.github.com/repos/Foo/Bar');
    expect(log).toContain('kept last good data');
    expect(log).toContain('gone-repo-abcdef');
    expect(log).toContain('not_found');
    expect(log).toContain('net-err-fedcba');
    expect(log).toContain('fetch failed');
  });

  it('says only the funding links were kept when only the funding lookup failed', () => {
    const fundingOnly: EnrichFailureRecord = {
      ...rateLimited,
      failure: { ...rateLimited.failure, stage: 'funding', url: 'https://api.github.com/graphql' },
    };
    const log = formatEnrichFailureLog([fundingOnly]).join('\n');
    expect(log).toContain('kept fresh data and last good funding links');
    expect(log).not.toContain('kept last good data');
    expect(formatEnrichStepSummary([fundingOnly])).toContain('funding links only');
  });

  it('emits a GitHub Actions warning annotation when the rate limit is hit', () => {
    const lines = formatEnrichFailureLog([rateLimited]);
    const annotation = lines.find((l) => l.startsWith('::warning'));
    expect(annotation).toBeDefined();
    expect(annotation).toMatch(/rate limit/i);
    expect(annotation).toContain('1');
  });

  it('emits one annotation per failure reason, not one per entry', () => {
    const lines = formatEnrichFailureLog([rateLimited, { ...rateLimited, id: 'x' }, notFound]);
    const annotations = lines.filter((l) => l.startsWith('::warning'));
    expect(annotations).toHaveLength(2);
    expect(annotations.find((a) => /rate limit/i.test(a))).toContain('2');
  });
});

describe('formatEnrichStepSummary', () => {
  it('is empty when nothing failed', () => {
    expect(formatEnrichStepSummary([])).toBe('');
  });

  it('summarises failures as a markdown table', () => {
    const summary = formatEnrichStepSummary([rateLimited, notFound]);
    expect(summary).toContain('| foo-bar-123456 |');
    expect(summary).toContain('rate_limited');
    expect(summary).toContain('| gone-repo-abcdef |');
  });
});
