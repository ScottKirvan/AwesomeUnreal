import { packBentoTiles, shortDate, type FeedCardItem, type FeedCardKind } from './homeFeed.js';
import { fetchRecentReviews, type CommunityReviewItem } from './reviews.js';
import { socialGraphicDataUri } from './socialGraphic.js';
import { ueVersionLabel } from './ueVersionLabel.js';

/** Where review cards go in the mixed feed, so they're spread through it rather than bunched. */
export const REVIEW_CARD_SLOTS = [1, 6, 10, 15];

export function recentReviewToCard(review: CommunityReviewItem, base: string): FeedCardItem | null {
  const resource = review.resource;
  if (!resource) return null;
  const cleanBase = base.replace(/\/+$/, '');
  const handle = review.authorHandle ? `@${review.authorHandle.replace(/^@/, '')}` : undefined;
  const authorName = review.authorDisplayName || handle || 'A community member';
  const quotedTitle = review.title ? `“${review.title}”` : '';
  const excerpt = [quotedTitle, review.body ?? ''].filter(Boolean).join(' — ') || undefined;
  return {
    id: `review-${review.atUri}`,
    kind: 'review',
    title: `${handle ?? authorName} reviewed ${resource.name}`,
    excerpt,
    detailHref: `${cleanBase}/resources/${resource.id}/#community-reviews`,
    externalUrl: review.subjectUrl,
    subjectUrl: review.subjectUrl,
    authorName,
    authorHandle: handle,
    authorAvatarUrl:
      review.authorAvatarUrl ||
      (review.authorGithubLogin ? `https://github.com/${review.authorGithubLogin}.png?size=64` : null),
    tags: [resource.category, ...(review.ueVersion ? [ueVersionLabel(review.ueVersion)] : [])],
    metaText: shortDate(review.createdAt),
    imageUrl:
      resource.imageUrl ||
      socialGraphicDataUri({
        id: resource.id,
        name: resource.name,
        category: resource.category,
        categoryGroupSlug: resource.categoryGroupSlug ?? undefined,
      }),
    rating: review.rating,
    compatStatus: review.compatStatus,
    ueVersion: review.ueVersion,
    reason: 'Recent community review',
  };
}

export function withReviewCards<T>(feed: T[], reviews: T[]): T[] {
  const merged = [...feed];
  reviews.slice(0, REVIEW_CARD_SLOTS.length).forEach((review, i) => {
    merged.splice(Math.min(REVIEW_CARD_SLOTS[i], merged.length), 0, review);
  });
  return merged;
}

const TOKEN = {
  id: '__REVIEW_ID__',
  title: '__REVIEW_TITLE__',
  excerpt: '__REVIEW_EXCERPT__',
  href: '__REVIEW_HREF__',
  external: '__REVIEW_EXTERNAL__',
  subject: '__REVIEW_SUBJECT__',
  author: '__REVIEW_AUTHOR__',
  handle: '__REVIEW_HANDLE__',
  tag: '__REVIEW_TAG__',
  image: '__REVIEW_IMAGE__',
  avatar: '__REVIEW_AVATAR__',
  reason: '__REVIEW_REASON__',
} as const;

/** Rendered once into a `<template>` so browser-built review cards share FeedCard's markup and scoped styles. */
export const REVIEW_CARD_TEMPLATE_ITEM: FeedCardItem = {
  id: TOKEN.id,
  kind: 'review',
  title: TOKEN.title,
  excerpt: TOKEN.excerpt,
  detailHref: TOKEN.href,
  externalUrl: TOKEN.external,
  subjectUrl: TOKEN.subject,
  authorName: TOKEN.author,
  authorHandle: TOKEN.handle,
  authorAvatarUrl: TOKEN.avatar,
  tags: [TOKEN.tag],
  metaText: '',
  imageUrl: TOKEN.image,
  rating: 5,
  compatStatus: 'works',
  ueVersion: null,
  reason: TOKEN.reason,
};

// Values go in through setAttribute and text nodes only, never parsed as HTML.
function replaceTokens(root: Element, values: Record<string, string>) {
  const swap = (text: string) => text.replace(/__REVIEW_[A-Z]+__/g, (token) => values[token] ?? '');
  for (const el of [root, ...root.querySelectorAll('*')]) {
    for (const attr of Array.from(el.attributes)) {
      if (attr.value.includes('__REVIEW_')) el.setAttribute(attr.name, swap(attr.value));
    }
  }
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeValue?.includes('__REVIEW_')) node.nodeValue = swap(node.nodeValue);
  }
}

export function fillReviewCard(card: HTMLElement, item: FeedCardItem): void {
  replaceTokens(card, {
    [TOKEN.id]: item.id,
    [TOKEN.title]: item.title,
    [TOKEN.excerpt]: item.excerpt ?? '',
    [TOKEN.href]: item.detailHref,
    [TOKEN.external]: item.externalUrl ?? item.detailHref,
    [TOKEN.subject]: item.subjectUrl ?? '',
    [TOKEN.author]: item.authorName,
    [TOKEN.handle]: item.authorHandle ?? item.authorName,
    [TOKEN.tag]: item.tags[0] ?? 'unreal',
    [TOKEN.image]: item.imageUrl ?? '',
    [TOKEN.avatar]: item.authorAvatarUrl ?? '',
    [TOKEN.reason]: item.reason,
  });

  if (!item.excerpt) card.querySelector('.feed-card-excerpt')?.remove();

  const stars = card.querySelector('.badge-stars');
  if (stars) {
    if (item.rating) stars.textContent = '★'.repeat(Math.round(item.rating));
    else stars.remove();
  }

  const compat = card.querySelector('.feed-card-badges .badge:not(.badge-stars)');
  if (compat) {
    if (item.compatStatus) {
      compat.textContent = item.ueVersion ? `${ueVersionLabel(item.ueVersion)} ${item.compatStatus}` : item.compatStatus;
      compat.classList.toggle('badge-green', item.compatStatus === 'works');
      compat.classList.toggle('badge-amber', item.compatStatus !== 'works');
    } else {
      compat.remove();
    }
  }

  const avatar = card.querySelector<HTMLImageElement>('.feed-card-author img');
  if (avatar && !item.authorAvatarUrl) {
    const monogram = card.ownerDocument.createElement('span');
    for (const attr of Array.from(avatar.attributes)) {
      if (attr.name.startsWith('data-astro-cid')) monogram.setAttribute(attr.name, attr.value);
    }
    monogram.className = 'author-monogram';
    monogram.setAttribute('aria-hidden', 'true');
    monogram.textContent = item.authorName.slice(0, 1).toUpperCase();
    avatar.replaceWith(monogram);
  }
}

/** The grid column just past the furthest column the tiles reach, where the strip's end card goes. */
export function bentoEndColumn(tiles: ReadonlyArray<{ colStart: number; colSpan: number }>): number {
  return Math.max(...tiles.map((t) => t.colStart + t.colSpan - 1)) + 1;
}

/**
 * Fills cloned review card templates with recent reviews of listed plugins and re-packs the
 * strip's bento grid with them, keeping its end card last. `base` has no trailing slash.
 */
export async function addRecentReviewCards(strip: HTMLElement | null, template: Element | null, base: string): Promise<void> {
  const prototype = template instanceof HTMLTemplateElement ? template.content.firstElementChild : null;
  if (!strip || !prototype) return;

  const reviewCards = (await fetchRecentReviews(base, REVIEW_CARD_SLOTS.length))
    .map((review) => recentReviewToCard(review, base))
    .filter((item) => item !== null)
    .map((item) => {
      const card = prototype.cloneNode(true) as HTMLElement;
      fillReviewCard(card, item);
      return card;
    });
  if (!reviewCards.length) return;

  const feedCards = Array.from(strip.querySelectorAll<HTMLElement>(':scope > .feed-card'));
  const tiles = packBentoTiles(
    withReviewCards(feedCards, reviewCards).map((el) => ({
      el,
      kind: el.getAttribute('data-card-kind') as FeedCardKind,
      span: el.classList.contains('feed-card--wide') ? ('wide' as const) : undefined,
    })),
    4,
  );
  const endCard = strip.querySelector<HTMLElement>('.strip-end-card');
  for (const tile of tiles) {
    tile.item.el.style.gridColumn = `${tile.colStart} / span ${tile.colSpan}`;
    tile.item.el.style.gridRow = `${tile.rowStart} / span ${tile.rowSpan}`;
    strip.insertBefore(tile.item.el, endCard);
  }
  if (endCard) {
    endCard.style.gridColumn = String(bentoEndColumn(tiles));
  }
}
