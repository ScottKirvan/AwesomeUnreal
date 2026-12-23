import type { CatalogResource } from './types.js';

export type ReviewCompatStatus = 'works' | 'needs-patch' | 'broken';

/**
 * Mirrors the Stage 2 D1 `reviews` table and `org.awesomeunreal.review` record
 * returned by `GET /api/resources/:id`.
 */
export interface ResourceReview {
  atUri: string;
  authorDid: string;
  authorHandle: string;
  subjectUrl: string;
  rating: number;
  title: string;
  body: string;
  ueVersion: string | null;
  compatStatus: ReviewCompatStatus;
  platform: string;
  createdAt: string;
  isExample?: boolean;
}

interface ExampleTemplate {
  authorHandle: string;
  rating: number;
  compatStatus: ReviewCompatStatus;
  platform: string;
  title: string;
  body: string;
  daysAgo: number;
}

const EXAMPLE_TEMPLATES: ExampleTemplate[] = [
  {
    authorHandle: 'example-dev',
    rating: 5,
    compatStatus: 'works',
    platform: 'Win64',
    title: 'Sample review: Smooth drop-in setup',
    body: 'Example placeholder showing how a community review will appear here once reviews are enabled. Includes engine compatibility, platform, and integration notes.',
    daysAgo: 12,
  },
  {
    authorHandle: 'sample-tech-artist',
    rating: 4,
    compatStatus: 'works',
    platform: 'Linux',
    title: 'Sample review: Solid in packaged builds',
    body: 'Placeholder review demonstrating a second community entry. Real user reviews from ATProto / Cloudflare D1 will replace these examples automatically.',
    daysAgo: 27,
  },
  {
    authorHandle: 'demo-gameplay-eng',
    rating: 4,
    compatStatus: 'needs-patch',
    platform: 'Win64',
    title: 'Sample review: Minor tweak needed for latest UE',
    body: 'Example compatibility report showing how engine-version caveats and workarounds will be surfaced for other Unreal developers.',
    daysAgo: 41,
  },
];

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Generates 1 to 3 deterministic example reviews for any catalog resource.
 * Replaced automatically as soon as at least one real review exists.
 */
export function buildExampleReviews(
  resource: Pick<CatalogResource, 'id' | 'name' | 'subjectUrl' | 'ueVersions'> &
    Partial<Pick<CatalogResource, 'upluginMeta'>>,
): ResourceReview[] {
  const seed = hashSeed(resource.id || resource.subjectUrl);
  const count = (seed % 3) + 1; // 1..3
  const defaultUe =
    resource.ueVersions && resource.ueVersions.length > 0
      ? resource.ueVersions[0]
      : resource.upluginMeta?.engineVersion || '5.5';
  const defaultPlatform =
    resource.upluginMeta?.supportedTargetPlatforms?.[0] || 'Win64';

  const reviews: ResourceReview[] = [];
  for (let i = 0; i < count; i += 1) {
    const tpl = EXAMPLE_TEMPLATES[(seed + i) % EXAMPLE_TEMPLATES.length];
    const createdDate = new Date(Date.UTC(2026, 10, 1) - tpl.daysAgo * 86_400_000);
    reviews.push({
      atUri: `example://awesomeunreal.org/review/${resource.id}/${i + 1}`,
      authorDid: `did:example:${tpl.authorHandle}`,
      authorHandle: tpl.authorHandle,
      subjectUrl: resource.subjectUrl,
      rating: tpl.rating,
      title: tpl.title,
      body: tpl.body,
      ueVersion: defaultUe,
      compatStatus: tpl.compatStatus,
      platform: i === 0 ? defaultPlatform : tpl.platform,
      createdAt: createdDate.toISOString(),
      isExample: true,
    });
  }
  return reviews;
}

/**
 * Returns real reviews when present, otherwise falls back to example reviews.
 */
export function resolveDisplayedReviews(
  realReviews: ResourceReview[],
  exampleReviews: ResourceReview[],
): { reviews: ResourceReview[]; isExampleOnly: boolean } {
  if (realReviews.length > 0) {
    return { reviews: realReviews, isExampleOnly: false };
  }
  return { reviews: exampleReviews, isExampleOnly: true };
}
