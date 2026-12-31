import { normalizeBase } from './authLoginUi.js';
import { normalizeSubjectUrl } from './subjectUrl.js';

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
  /** The catalog entry the review is about, or null when its subject isn't listed. */
  resource?: ReviewedResource | null;
}

export interface ReviewedResource {
  id: string;
  name: string;
  category: string;
  categoryGroupSlug: string | null;
  imageUrl: string | null;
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

/** Fetches the newest reviews across the site from `GET /api/reviews?recent=`; `[]` on any failure. */
export async function fetchRecentReviews(
  base: string,
  limit: number,
  fetchFn: typeof fetch = fetch,
): Promise<CommunityReviewItem[]> {
  try {
    const res = await fetchFn(`${normalizeBase(base)}/api/reviews?recent=${limit}`, {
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
