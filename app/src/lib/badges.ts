import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export type BadgeId =
  | 'og'
  | 'supporter'
  | 'maintainer'
  | 'contributor'
  | 'experimentalist'
  | 'maven'
  | 'hunter-seeker'
  | 'frequent-visitor'
  | 'stalker'
  | 'night-owl'
  | 'early-bird';

export type BadgeCategory = 'membership' | 'contribution' | 'impact' | 'activity';
export type BadgeStage = 'stage1' | 'stage2';

export interface BadgeDefinition {
  id: BadgeId;
  name: string;
  description: string;
  category: BadgeCategory;
  stage: BadgeStage;
  accent: string;
  icon: string;
}

export interface BadgeManifest {
  version: number;
  defaultIcon: string;
  badges: BadgeDefinition[];
}

export interface MemberBadgeInput {
  maintainedCount: number;
  contributedCount: number;
  totalStars: number;
  hasExperimentalOrBeta?: boolean;
  /** Optional Stage 2 awarded badge IDs from D1/ATProto. */
  awardedIds?: BadgeId[];
}

export interface EvaluatedBadge extends BadgeDefinition {
  earned: boolean;
}

export const MAVEN_STAR_THRESHOLD = 500;

const FALLBACK_MANIFEST: BadgeManifest = {
  version: 1,
  defaultIcon: 'default.svg',
  badges: [
    {
      id: 'og',
      name: 'OG',
      description: 'One of the first 100 members of Awesome Unreal.',
      category: 'membership',
      stage: 'stage2',
      accent: '#f59e0b',
      icon: 'default.svg',
    },
    {
      id: 'supporter',
      name: 'Supporter',
      description: 'Financial supporter helping keep Awesome Unreal running.',
      category: 'membership',
      stage: 'stage2',
      accent: '#10b981',
      icon: 'default.svg',
    },
    {
      id: 'maintainer',
      name: 'Maintainer',
      description: 'Maintains one or more open-source Unreal Engine resources in the catalog.',
      category: 'contribution',
      stage: 'stage1',
      accent: '#14b8a6',
      icon: 'default.svg',
    },
    {
      id: 'contributor',
      name: 'Contributor',
      description: 'Contributed commits to catalog repositories on GitHub.',
      category: 'contribution',
      stage: 'stage1',
      accent: '#38bdf8',
      icon: 'default.svg',
    },
    {
      id: 'experimentalist',
      name: 'Experimentalist',
      description: 'Ships or tests beta and experimental Unreal Engine plugins.',
      category: 'contribution',
      stage: 'stage1',
      accent: '#a855f7',
      icon: 'default.svg',
    },
    {
      id: 'maven',
      name: 'Maven',
      description: 'High-impact creator with 500+ total GitHub stars across maintained resources.',
      category: 'impact',
      stage: 'stage1',
      accent: '#f59e0b',
      icon: 'default.svg',
    },
    {
      id: 'hunter-seeker',
      name: 'Hunter / Seeker',
      description: 'Files actionable GitHub issues and bug reports.',
      category: 'activity',
      stage: 'stage2',
      accent: '#ef4444',
      icon: 'default.svg',
    },
    {
      id: 'frequent-visitor',
      name: 'Frequent Visitor',
      description: 'Regularly drops into the Awesome Unreal catalog.',
      category: 'activity',
      stage: 'stage2',
      accent: '#3b82f6',
      icon: 'default.svg',
    },
    {
      id: 'stalker',
      name: 'Stalker',
      description: 'Follows and tracks a wide roster of Unreal Engine maintainers.',
      category: 'activity',
      stage: 'stage2',
      accent: '#ec4899',
      icon: 'default.svg',
    },
    {
      id: 'night-owl',
      name: 'Night Owl',
      description: 'Active late-night Unreal Engine builder.',
      category: 'activity',
      stage: 'stage2',
      accent: '#6366f1',
      icon: 'default.svg',
    },
    {
      id: 'early-bird',
      name: 'Early Bird',
      description: 'First on the scene in the early morning hours.',
      category: 'activity',
      stage: 'stage2',
      accent: '#eab308',
      icon: 'default.svg',
    },
  ],
};

export function loadBadgeManifest(
  manifestPath = path.resolve(process.cwd(), 'public/badges/manifest.json'),
): BadgeManifest {
  if (!existsSync(manifestPath)) {
    return FALLBACK_MANIFEST;
  }
  try {
    const raw = JSON.parse(readFileSync(manifestPath, 'utf8')) as BadgeManifest;
    if (!Array.isArray(raw.badges) || raw.badges.length === 0) {
      return FALLBACK_MANIFEST;
    }
    return raw;
  } catch {
    return FALLBACK_MANIFEST;
  }
}

export function getBadgeIconUrl(base: string, icon: string, defaultIcon = 'default.svg'): string {
  const cleanBase = base.replace(/\/+$/, '');
  const file = (icon || defaultIcon).replace(/^\/+/, '');
  return `${cleanBase}/badges/${file}`;
}

export function evaluateMemberBadges(
  input: MemberBadgeInput,
  manifest: BadgeManifest = loadBadgeManifest(),
): EvaluatedBadge[] {
  const explicit = new Set<BadgeId>(input.awardedIds ?? []);

  return manifest.badges.map((def) => {
    let earned = explicit.has(def.id);
    if (!earned) {
      switch (def.id) {
        case 'maintainer':
          earned = input.maintainedCount > 0;
          break;
        case 'contributor':
          earned = input.contributedCount > 0;
          break;
        case 'experimentalist':
          earned = Boolean(input.hasExperimentalOrBeta);
          break;
        case 'maven':
          earned = input.totalStars >= MAVEN_STAR_THRESHOLD;
          break;
        default:
          earned = false;
      }
    }
    return {
      ...def,
      icon: def.icon || manifest.defaultIcon,
      earned,
    };
  });
}
