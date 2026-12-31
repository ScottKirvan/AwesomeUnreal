import { describe, expect, it } from 'vitest';
import { UE_UNTAGGED, matchesUeVersions } from '../src/lib/ueVersionFilter.js';

describe('matchesUeVersions', () => {
  it('matches every resource when nothing is selected', () => {
    expect(matchesUeVersions(['5.4'], new Set())).toBe(true);
    expect(matchesUeVersions([], new Set())).toBe(true);
  });

  it('matches a resource tagged with any selected version', () => {
    expect(matchesUeVersions(['5.4', '5.5'], new Set(['5.5', '4.27']))).toBe(true);
    expect(matchesUeVersions(['5.3'], new Set(['5.5', '4.27']))).toBe(false);
  });

  it('matches an untagged resource only when No version tag is selected', () => {
    expect(matchesUeVersions([], new Set(['5.4']))).toBe(false);
    expect(matchesUeVersions([], new Set([UE_UNTAGGED]))).toBe(true);
    expect(matchesUeVersions(['5.4'], new Set([UE_UNTAGGED]))).toBe(false);
  });

  it('combines No version tag with versions as either-or', () => {
    const selected = new Set([UE_UNTAGGED, '5.4']);
    expect(matchesUeVersions([], selected)).toBe(true);
    expect(matchesUeVersions(['5.4'], selected)).toBe(true);
    expect(matchesUeVersions(['4.26'], selected)).toBe(false);
  });
});
