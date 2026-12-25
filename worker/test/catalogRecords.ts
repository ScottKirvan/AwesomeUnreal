import type { CatalogResource } from '../../app/src/lib/types.js';

// Deterministic, so every run sees the same catalog.
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

const CATEGORIES = [
  { category: 'Ability System', categorySlug: 'ability-system', categoryGroup: 'Plugins', categoryGroupSlug: 'plugins' },
  { category: 'AI', categorySlug: 'ai', categoryGroup: 'Plugins', categoryGroupSlug: 'plugins' },
  { category: 'Audio', categorySlug: 'audio', categoryGroup: 'Plugins', categoryGroupSlug: 'plugins' },
  { category: 'Networking Tools', categorySlug: 'networking', categoryGroup: 'Tools', categoryGroupSlug: 'tools' },
  { category: 'Editor Utilities', categorySlug: 'editor-utilities', categoryGroup: 'Tools', categoryGroupSlug: 'tools' },
  { category: 'Sample Projects', categorySlug: 'samples', categoryGroup: 'Learning', categoryGroupSlug: 'learning' },
  { category: 'Tutorials', categorySlug: 'tutorials', categoryGroup: 'Learning', categoryGroupSlug: 'learning' },
  { category: 'Misc', categorySlug: 'misc' },
];
const WORDS = ['Voxel', 'terrain', 'Gameplay', 'ability', 'Über', 'shader', 'Dialogue', 'ink', 'Rope', 'physics', 'Mesh', 'runtime', 'Água', 'quest', 'Inventory', 'grid'];
const PREFIXES = ['', '', '', '_', '[', 'Ö', 'a', '1', '"'];
const LICENSES = ['MIT', 'Apache-2.0', 'GPL-3.0', 'BSD-3-Clause', null];
const MODULE_TYPES = ['runtime', 'editor', 'both', 'unknown'] as const;
const UE_VERSIONS = ['UE4', 'UE5', '4.27', '5.3', '5.4', '5.7'];
const TOPICS = ['unreal-engine', 'ue5', 'gameplay-ability-system', 'marching-cubes', 'worldgen', 'multiplayer', 'cpp'];
const DAY = 86_400_000;
const NOW = Date.parse('2026-12-20T00:00:00Z');

function pick<T>(next: () => number, items: readonly T[]): T {
  return items[Math.floor(next() * items.length)];
}

function some<T>(next: () => number, items: readonly T[], chance: number): T[] {
  return items.filter(() => next() < chance);
}

function date(next: () => number, maxDaysAgo: number): string {
  return new Date(NOW - Math.floor(next() * maxDaysAgo) * DAY).toISOString();
}

// About the size and variety of a live catalog record (median about 2.5 KB).
export function catalogRecords(count: number, seed = 1): CatalogResource[] {
  const next = random(seed);
  return Array.from({ length: count }, (_, i) => {
    const github = next() < 0.9;
    const owner = `owner${i % 37}`;
    const repo = `repo-${i}`;
    const name = `${pick(next, PREFIXES)}${pick(next, WORDS)} ${pick(next, WORDS)} ${i}`;
    const stars = Math.floor(next() ** 3 * 5000);
    const pushed = next() < 0.9 ? date(next, 3000) : null;
    const record: CatalogResource = {
      id: `res-${i}`,
      subjectUrl: github ? `https://github.com/${owner}/${repo}` : `https://example.test/tools/${repo}`,
      name,
      ...pick(next, CATEGORIES),
      description: `${pick(next, WORDS)} ${pick(next, WORDS)} helpers for Unreal Engine. ${'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(4 + Math.floor(next() * 8))}`,
      sourceType: github ? 'github' : 'external',
      ...(github ? { githubOwner: owner, githubRepo: repo } : {}),
      githubStars: stars,
      ...(next() < 0.7 ? { starsLastYear: Math.floor(stars * next()) } : {}),
      githubForks: Math.floor(stars * next() * 0.3),
      lastPushedAt: pushed,
      ...(pushed && next() < 0.5 ? { defaultBranchCommittedAt: date(next, 3000) } : {}),
      repoCreatedAt: next() < 0.95 ? date(next, 4000) : null,
      isArchived: next() < 0.15,
      license: pick(next, LICENSES),
      headSha: github ? 'a'.repeat(40) : null,
      topics: some(next, TOPICS, 0.3),
      fundingLinks: next() < 0.2 ? [{ platform: 'github', url: `https://github.com/sponsors/${owner}` }] : [],
      ueVersions: some(next, UE_VERSIONS, 0.3),
      upluginMeta:
        next() < 0.6
          ? {
              friendlyName: name, versionName: '1.0', engineVersion: '5.4.0', isBetaVersion: false,
              ...(next() < 0.5 ? { createdBy: next() < 0.2 ? '' : `Maker ${i % 11}` } : {}),
              modules: [{ name: 'Main', type: 'Runtime' }], plugins: [], supportedTargetPlatforms: ['Win64'],
              hasPrebuiltBinaries: false, upluginPath: `${repo}.uplugin`,
            }
          : null,
      moduleType: pick(next, MODULE_TYPES),
      hasBuildCs: next() < 0.7,
      aiReviewSummary: { status: 'stub', summary: null },
      readmeHtmlPath: github ? `readmes/res-${i}.html` : null,
      updatedAt: '2026-12-20T00:00:00Z',
      ...(github
        ? {
            imageUrl: `https://raw.githubusercontent.com/${owner}/${repo}/main/docs/screenshot.png`,
            latestRelease: { tagName: 'v1.2.0', name: `${name} 1.2`, publishedAt: date(next, 900), url: `https://github.com/${owner}/${repo}/releases/tag/v1.2.0` },
            memberProfile: {
              login: owner, name: `Owner ${i % 37}`, bio: 'Gameplay programmer building tools for Unreal Engine.',
              company: 'Indie Studio', location: 'Somewhere', websiteUrl: `https://${owner}.example.test`,
              avatarUrl: `https://avatars.githubusercontent.com/u/${1000 + (i % 37)}?v=4`,
              socialAccounts: [{ provider: 'MASTODON', displayName: `@${owner}`, url: `https://example.social/@${owner}` }],
              hasSponsorsListing: false,
            },
            contributors: [
              { login: owner, avatarUrl: `https://avatars.githubusercontent.com/u/${1000 + (i % 37)}?v=4`, contributions: 50 },
              { login: `helper${i % 13}`, avatarUrl: `https://avatars.githubusercontent.com/u/${2000 + (i % 13)}?v=4`, contributions: 3 },
              { login: `artist${i % 7}`, avatarUrl: `https://avatars.githubusercontent.com/u/${3000 + (i % 7)}?v=4`, contributions: 2 },
              { login: `tester${i % 3}`, avatarUrl: `https://avatars.githubusercontent.com/u/${4000 + (i % 3)}?v=4`, contributions: 1 },
              { login: `dependabot${i % 5}[bot]`, avatarUrl: null, contributions: 9, isBot: true },
            ],
          }
        : {}),
      ...(next() < 0.05 ? { isStaging: true } : {}),
      ...(next() < 0.05 ? { isFork: true, forkParent: `upstream/${repo}` } : {}),
      ...(i % 50 === 7 ? { curation: { status: 'rejected', note: 'Not a UE resource', reviewedAt: '2026-12-01T00:00:00Z' } } : {}),
      ...(i % 50 === 8 ? { curation: { status: 'flagged', note: 'Needs an account', reviewedAt: '2026-12-01T00:00:00Z' } } : {}),
    };
    return record;
  });
}
