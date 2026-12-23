import { describe, expect, it } from 'vitest';
import { buildExampleReviews, resolveDisplayedReviews, type ResourceReview } from '../src/lib/reviews.js';

describe('buildExampleReviews', () => {
  it('generates 1 to 3 deterministic example reviews per resource', () => {
    const sample = {
      id: 'sample-plugin-1',
      name: 'Sample Plugin',
      subjectUrl: 'https://github.com/example/sample-plugin',
      ueVersions: ['5.6', '5.5'],
    };

    const first = buildExampleReviews(sample);
    const second = buildExampleReviews(sample);

    expect(first).toEqual(second);
    expect(first.length).toBeGreaterThanOrEqual(1);
    expect(first.length).toBeLessThanOrEqual(3);
    for (const rev of first) {
      expect(rev.isExample).toBe(true);
      expect(rev.subjectUrl).toBe(sample.subjectUrl);
      expect(rev.ueVersion).toBe('5.6');
      expect(rev.rating).toBeGreaterThanOrEqual(1);
      expect(rev.rating).toBeLessThanOrEqual(5);
    }
  });

  it('produces counts across the 1..3 range for varied resource ids', () => {
    const counts = new Set<number>();
    for (let i = 0; i < 20; i += 1) {
      const revs = buildExampleReviews({
        id: `resource-${i}`,
        name: `Resource ${i}`,
        subjectUrl: `https://github.com/org/repo-${i}`,
        ueVersions: [],
      });
      counts.add(revs.length);
    }
    expect(counts).toEqual(new Set([1, 2, 3]));
  });
});

describe('resolveDisplayedReviews', () => {
  const examples = buildExampleReviews({
    id: 'demo-repo',
    name: 'Demo Repo',
    subjectUrl: 'https://github.com/demo/repo',
    ueVersions: ['5.5'],
  });

  it('falls back to example reviews when no real reviews exist', () => {
    const result = resolveDisplayedReviews([], examples);
    expect(result.isExampleOnly).toBe(true);
    expect(result.reviews).toEqual(examples);
  });

  it('replaces all example reviews once the first real review is present', () => {
    const real: ResourceReview[] = [
      {
        atUri: 'at://did:plc:abc/org.awesomeunreal.review/1',
        authorDid: 'did:plc:abc',
        authorHandle: 'real-dev',
        subjectUrl: 'https://github.com/demo/repo',
        rating: 5,
        title: 'Works great in 5.5',
        body: 'Tested on Win64.',
        ueVersion: '5.5',
        compatStatus: 'works',
        platform: 'Win64',
        createdAt: '2026-12-01T00:00:00.000Z',
      },
    ];

    const result = resolveDisplayedReviews(real, examples);
    expect(result.isExampleOnly).toBe(false);
    expect(result.reviews).toEqual(real);
  });
});
