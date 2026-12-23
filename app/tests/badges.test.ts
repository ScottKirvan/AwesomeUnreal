import { describe, expect, it } from 'vitest';
import {
  evaluateMemberBadges,
  getBadgeIconUrl,
  loadBadgeManifest,
  MAVEN_STAR_THRESHOLD,
} from '../src/lib/badges.js';

describe('badge manifest & evaluation', () => {
  it('loads all 11 defined badges from public/badges/manifest.json', () => {
    const manifest = loadBadgeManifest();
    expect(manifest.defaultIcon).toBe('default.svg');
    const ids = manifest.badges.map((b) => b.id);
    expect(ids).toEqual([
      'og',
      'supporter',
      'maintainer',
      'contributor',
      'experimentalist',
      'maven',
      'hunter-seeker',
      'frequent-visitor',
      'stalker',
      'night-owl',
      'early-bird',
    ]);
  });

  it('awards Stage 1 badges from catalog stats and respects Stage 2 awardedIds', () => {
    const manifest = loadBadgeManifest();
    const evaluated = evaluateMemberBadges(
      {
        maintainedCount: 2,
        contributedCount: 1,
        totalStars: MAVEN_STAR_THRESHOLD,
        hasExperimentalOrBeta: true,
        awardedIds: ['og'],
      },
      manifest,
    );

    const earnedIds = evaluated.filter((b) => b.earned).map((b) => b.id);
    expect(earnedIds).toEqual(['og', 'maintainer', 'contributor', 'experimentalist', 'maven']);

    const lockedIds = evaluated.filter((b) => !b.earned).map((b) => b.id);
    expect(lockedIds).toContain('supporter');
    expect(lockedIds).toContain('night-owl');
  });

  it('does not award maven below the star threshold', () => {
    const evaluated = evaluateMemberBadges({
      maintainedCount: 1,
      contributedCount: 0,
      totalStars: MAVEN_STAR_THRESHOLD - 1,
    });
    const maven = evaluated.find((b) => b.id === 'maven');
    expect(maven?.earned).toBe(false);
  });

  it('resolves badge icon URLs cleanly', () => {
    expect(getBadgeIconUrl('/AwesomeUnreal/app/', 'default.svg')).toBe(
      '/AwesomeUnreal/app/badges/default.svg',
    );
    expect(getBadgeIconUrl('/AwesomeUnreal/app', '')).toBe(
      '/AwesomeUnreal/app/badges/default.svg',
    );
  });
});
