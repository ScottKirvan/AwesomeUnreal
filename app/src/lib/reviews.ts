import { normalizeBase } from './authLoginUi.js';
import { normalizeSubjectUrl } from './subjectUrl.js';
import type { CatalogResource } from './types.js';

export type ReviewCompatStatus = 'works' | 'needs-patch' | 'broken';
export type UePlatform = 'Win64' | 'Linux' | 'Mac' | 'Android' | 'IOS';

/**
 * Mirrors the enriched review returned by `GET /api/reviews`.
 */
export interface CommunityReviewItem {
  atUri: string;
  authorDid: string;
  authorHandle: string | null;
  authorDisplayName: string | null;
  authorAvatarUrl: string | null;
  authorGithubLogin: string | null;
  subjectUrl: string;
  rating: number | null;
  title: string | null;
  body: string | null;
  ueVersion: string | null;
  compatStatus: ReviewCompatStatus | null;
  platform: UePlatform | null;
  createdAt: string;
}

/**
 * Mirrors the summary object returned by `GET /api/ratings-summary`.
 */
export interface RatingSummaryItem {
  ratingCount: number;
  averageRating: number | null;
  reviewCount: number;
  compat: {
    works: number;
    'needs-patch': number;
    broken: number;
  };
}

export interface SubmitReviewCompatibility {
  ueVersion: string;
  status: ReviewCompatStatus;
  platform?: UePlatform;
  notes?: string;
}

export interface SubmitReviewPayload {
  subjectUrl: string;
  rating?: number;
  title?: string;
  body?: string;
  compatibility?: SubmitReviewCompatibility;
}

export type ReviewMutationResult =
  | { ok: true; atUri?: string; review?: CommunityReviewItem }
  | { ok: false; status: number; error: string; message?: string };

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

async function parseErrorResponse(
  res: Response,
  fallbackMessage: string,
): Promise<{ status: number; error: string; message?: string }> {
  try {
    const data = (await res.json()) as {
      error?: unknown;
      message?: unknown;
      issues?: Array<{ path?: unknown; message?: unknown }>;
    } | null;
    const error = typeof data?.error === 'string' ? data.error : `http_${res.status}`;
    if (typeof data?.message === 'string' && data.message.trim()) {
      return { status: res.status, error, message: data.message };
    }
    if (Array.isArray(data?.issues) && data.issues.length > 0) {
      const first = data.issues[0];
      const msg = typeof first?.message === 'string' ? first.message : fallbackMessage;
      return { status: res.status, error, message: msg };
    }
    return { status: res.status, error, message: fallbackMessage };
  } catch {
    return { status: res.status, error: `http_${res.status}`, message: fallbackMessage };
  }
}

/**
 * Fetches community reviews for a resource from `GET /api/reviews?subjectUrl=...`.
 * Returns `[]` cleanly on 404 or network errors (e.g. static Stage 1 hosting).
 */
export async function fetchResourceReviews(
  base: string,
  subjectUrl: string,
  fetchFn: typeof fetch = fetch,
): Promise<CommunityReviewItem[]> {
  try {
    const url = `${normalizeBase(base)}/api/reviews?subjectUrl=${encodeURIComponent(subjectUrl)}`;
    const res = await fetchFn(url, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { reviews?: unknown } | null;
    return Array.isArray(data?.reviews) ? (data.reviews as CommunityReviewItem[]) : [];
  } catch {
    return [];
  }
}

/**
 * Fetches aggregated ratings summary from `GET /api/ratings-summary?subjectUrl=...`.
 * Returns `null` cleanly on 404 or network errors.
 */
export async function fetchRatingsSummary(
  base: string,
  subjectUrl: string,
  fetchFn: typeof fetch = fetch,
): Promise<RatingSummaryItem | null> {
  try {
    const url = `${normalizeBase(base)}/api/ratings-summary?subjectUrl=${encodeURIComponent(subjectUrl)}`;
    const res = await fetchFn(url, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      summaries?: Record<string, RatingSummaryItem> | null;
    } | null;
    if (!data?.summaries || typeof data.summaries !== 'object') return null;

    const normalized = normalizeSubjectUrl(subjectUrl);
    return (
      data.summaries[normalized] ??
      data.summaries[subjectUrl] ??
      Object.values(data.summaries)[0] ??
      null
    );
  } catch {
    return null;
  }
}

/**
 * Submits a community review via `POST /api/reviews` with same-origin credentials.
 */
export async function submitReview(
  base: string,
  payload: SubmitReviewPayload,
  fetchFn: typeof fetch = fetch,
): Promise<ReviewMutationResult> {
  try {
    const res = await fetchFn(`${normalizeBase(base)}/api/reviews`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await parseErrorResponse(res, 'Failed to submit review.');
      return { ok: false, ...err };
    }
    const data = (await res.json()) as {
      atUri?: string;
      review?: CommunityReviewItem;
    } | null;
    return {
      ok: true,
      atUri: data?.atUri,
      review: data?.review,
    };
  } catch {
    return {
      ok: false,
      status: 0,
      error: 'network_error',
      message: 'Network error while submitting review.',
    };
  }
}

/**
 * Deletes a community review via `DELETE /api/reviews?atUri=...` with same-origin credentials.
 */
export async function deleteReview(
  base: string,
  atUri: string,
  fetchFn: typeof fetch = fetch,
): Promise<ReviewMutationResult> {
  try {
    const url = `${normalizeBase(base)}/api/reviews?atUri=${encodeURIComponent(atUri)}`;
    const res = await fetchFn(url, {
      method: 'DELETE',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      const err = await parseErrorResponse(res, 'Failed to delete review.');
      return { ok: false, ...err };
    }
    return { ok: true };
  } catch {
    return {
      ok: false,
      status: 0,
      error: 'network_error',
      message: 'Network error while deleting review.',
    };
  }
}
