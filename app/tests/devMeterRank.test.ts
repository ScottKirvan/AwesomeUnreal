import { describe, expect, it } from 'vitest';
import { devMeterBadge, devMeterRankOf, devRankHistoryUrl } from '../src/lib/devMeterRank.js';

describe('devMeterRankOf', () => {
  const ranking = ['alpha', 'beta', 'gamma'];

  it('given a ranked login, then it is its 1-based place and the ranking size', () => {
    expect(devMeterRankOf(ranking, 'beta')).toEqual({ devRank: 2, total: 3 });
  });

  it('given a login in another case or with spaces, then it matches the lower-case owner slug', () => {
    expect(devMeterRankOf(ranking, ' Gamma ')).toEqual({ devRank: 3, total: 3 });
  });

  it('given a login with no rank, then it is null', () => {
    expect(devMeterRankOf(ranking, 'delta')).toBeNull();
  });

  it('given no login, then it is null', () => {
    expect(devMeterRankOf(ranking, null)).toBeNull();
    expect(devMeterRankOf(ranking, undefined)).toBeNull();
    expect(devMeterRankOf(ranking, '  ')).toBeNull();
  });
});

describe('devMeterBadge', () => {
  it('given a rank and total, then it labels the rank and titles it "of" the total', () => {
    expect(devMeterBadge({ devRank: 12, total: 842 })).toEqual({
      label: 'DEVmeter #12',
      title: 'DEVmeter #12 of 842',
      highlighted: false,
    });
  });

  it('given a top-10 rank, then it is highlighted', () => {
    expect(devMeterBadge({ devRank: 10, total: 842 }).highlighted).toBe(true);
    expect(devMeterBadge({ devRank: 11, total: 842 }).highlighted).toBe(false);
  });
});

describe('devRankHistoryUrl', () => {
  it('given a base and owner, then it asks for the lower-case owner under the base', () => {
    expect(devRankHistoryUrl('/au/', 'Some Owner')).toBe('/au/api/devrank-history?owner=some%20owner');
    expect(devRankHistoryUrl('', 'x')).toBe('/api/devrank-history?owner=x');
  });
});
