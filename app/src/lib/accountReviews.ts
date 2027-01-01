import {
  badge,
  bindPendingAction,
  createSubjectLink,
  formatShortDate,
  publishedReviewHref,
  publishedReviewLabel,
  resetList,
  resourceFor,
  type ResourceMap,
} from './collectionCards.js';
import { hydrateMemberReviews } from './memberProfileClient.js';
import { deleteReview, type CommunityReviewItem } from './reviews.js';
import { ueVersionLabel } from './ueVersionLabel.js';

/** Five stars, filled to the rounded rating, or null when there is no 1–5 rating. */
export function reviewStars(rating: number | null | undefined): string | null {
  if (typeof rating !== 'number' || rating < 1 || rating > 5) return null;
  const n = Math.round(rating);
  return '★'.repeat(n) + '☆'.repeat(5 - n);
}

export function reviewTitle(review: Pick<CommunityReviewItem, 'title'>): string {
  return review.title?.trim() || 'Community Review';
}

export function editReviewHref(base: string, resourceId: string): string {
  return `${base}/write-review/?id=${encodeURIComponent(resourceId)}`;
}

export function myReviewsUrl(base: string, did: string): string {
  return `${base}/api/reviews?authorDid=${encodeURIComponent(did)}`;
}

function actionLink(href: string, text: string): HTMLAnchorElement {
  const link = document.createElement('a');
  link.href = href;
  link.className = 'stack-visibility-btn';
  link.textContent = text;
  return link;
}

function reviewCard(
  base: string,
  rev: CommunityReviewItem,
  resourceMap: ResourceMap,
  onDeleted: () => Promise<void>,
): HTMLElement {
  const match = resourceFor(resourceMap, rev.subjectUrl);
  const publishedHref = match ? publishedReviewHref(match) : '';

  const card = document.createElement('article');
  card.className = 'card collection-card';

  const head = document.createElement('div');
  head.className = 'collection-card-head';

  const titleGroup = document.createElement('div');
  titleGroup.className = 'collection-card-title-group';
  const stars = reviewStars(rev.rating);
  if (stars) titleGroup.appendChild(badge(stars, 'collection-stars'));

  if (publishedHref) {
    const titleLink = document.createElement('a');
    titleLink.className = 'collection-card-title stack-row-title-link';
    titleLink.href = publishedHref;
    titleLink.textContent = reviewTitle(rev);
    titleGroup.appendChild(titleLink);
  } else {
    const title = document.createElement('strong');
    title.className = 'collection-card-title';
    title.textContent = reviewTitle(rev);
    titleGroup.appendChild(title);
  }

  if (rev.ueVersion) titleGroup.appendChild(badge(ueVersionLabel(rev.ueVersion)));
  if (rev.compatStatus) titleGroup.appendChild(badge(rev.compatStatus));
  head.appendChild(titleGroup);

  const actions = document.createElement('div');
  actions.className = 'collection-card-actions';
  const dateStr = formatShortDate(rev.createdAt);
  if (dateStr) actions.appendChild(badge(dateStr, 'collection-date'));
  if (publishedHref) actions.appendChild(actionLink(publishedHref, 'View Published'));
  if (match) actions.appendChild(actionLink(editReviewHref(base, match.id), 'Edit'));

  const delBtn = document.createElement('button');
  delBtn.type = 'button';
  delBtn.className = 'collection-delete-btn';
  delBtn.textContent = 'Delete';
  bindPendingAction(delBtn, { label: 'Delete', pending: 'Deleting…' }, () => deleteReview(base, rev.atUri), onDeleted);
  actions.appendChild(delBtn);

  head.appendChild(actions);
  card.appendChild(head);

  if (rev.body) {
    const bodyEl = document.createElement('p');
    bodyEl.className = 'collection-body';
    bodyEl.textContent = rev.body;
    card.appendChild(bodyEl);
  }

  const meta = document.createElement('div');
  meta.className = 'collection-card-meta';
  if (publishedHref && match) {
    const pubLink = document.createElement('a');
    pubLink.className = 'collection-link';
    pubLink.href = publishedHref;
    pubLink.textContent = publishedReviewLabel(match);
    meta.appendChild(pubLink);
  } else {
    meta.appendChild(createSubjectLink(rev.subjectUrl));
  }
  card.appendChild(meta);
  return card;
}

export interface MyReviewsOptions {
  base: string;
  did: string;
  resourceMap: ResourceMap;
}

/**
 * Fills the My Reviews view (`section`: its list and empty state) with the member's reviews;
 * deleting one also refreshes the public profile's reviews.
 */
export async function hydrateMyReviews(section: ParentNode, { base, did, resourceMap }: MyReviewsOptions): Promise<void> {
  const listEl = section.querySelector<HTMLElement>('#my-reviews-list');
  const emptyEl = section.querySelector<HTMLElement>('#my-reviews-empty');
  if (!did || !listEl || !emptyEl) return;

  const loadAndRender = async () => {
    try {
      const res = await fetch(myReviewsUrl(base, did), {
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
      });
      const data = res.ok ? ((await res.json()) as { reviews?: unknown }) : null;
      const reviews = Array.isArray(data?.reviews) ? (data.reviews as CommunityReviewItem[]) : [];

      if (!resetList(listEl, emptyEl, reviews.length)) return;
      const onDeleted = async () => {
        await Promise.all([loadAndRender(), hydrateMemberReviews(base, did)]);
      };
      for (const rev of reviews) listEl.appendChild(reviewCard(base, rev, resourceMap, onDeleted));
    } catch {
      // Keep current list on transient error
    }
  };

  await loadAndRender();
}
