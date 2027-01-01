import { buildStreakGrid, type ActivityFeedItem, type ActivityResponse } from './accountClient.js';
import {
  badge,
  createSubjectLink,
  formatShortDate,
  publishedReviewHref,
  publishedReviewLabel,
  resetList,
  resourceFor,
  type ResourceMap,
} from './collectionCards.js';

export function dayCountLabel(days: number): string {
  return `${days} ${days === 1 ? 'day' : 'days'}`;
}

export function streakCellTitle(cell: { date: string; count: number }): string {
  return `${cell.date}: ${cell.count} ${cell.count === 1 ? 'action' : 'actions'}`;
}

function feedCard(item: ActivityFeedItem, resourceMap: ResourceMap): HTMLElement {
  const card = document.createElement('article');
  card.className = 'card collection-card';

  const head = document.createElement('div');
  head.className = 'collection-card-head';

  const titleWrap = document.createElement('div');
  titleWrap.appendChild(badge(item.kind, 'badge'));

  const titleEl = document.createElement('span');
  titleEl.className = 'collection-title';
  titleEl.style.marginLeft = '0.5rem';
  titleEl.textContent = item.title;
  titleWrap.appendChild(titleEl);
  head.appendChild(titleWrap);

  const dateStr = formatShortDate(item.createdAt);
  if (dateStr) head.appendChild(badge(dateStr, 'collection-date'));

  card.appendChild(head);

  if (item.subjectUrl) {
    const match = resourceFor(resourceMap, item.subjectUrl);
    if (item.kind === 'review' && match) {
      const pubLink = document.createElement('a');
      pubLink.className = 'collection-link';
      pubLink.href = publishedReviewHref(match);
      pubLink.textContent = publishedReviewLabel(match);
      card.appendChild(pubLink);
    } else {
      card.appendChild(createSubjectLink(item.subjectUrl));
    }
  }
  if (item.detail) {
    const detailEl = document.createElement('p');
    detailEl.className = 'collection-desc';
    detailEl.textContent = item.detail;
    card.appendChild(detailEl);
  }
  return card;
}

const watchedGrids = new WeakSet<HTMLElement>();

/**
 * Scrolls the grid to its newest (rightmost) days now and each time it goes from hidden to shown.
 * It's usually filled while its view is hidden, when it has no width to scroll.
 */
function showNewestDays(grid: HTMLElement): void {
  const scrollToNewest = () => {
    grid.scrollLeft = grid.scrollWidth;
  };
  scrollToNewest();
  if (watchedGrids.has(grid) || typeof ResizeObserver === 'undefined') return;
  watchedGrids.add(grid);
  let wasHidden = grid.clientWidth === 0;
  new ResizeObserver(() => {
    const hidden = grid.clientWidth === 0;
    if (wasHidden && !hidden) scrollToNewest();
    wasHidden = hidden;
  }).observe(grid);
}

/** Fills the Activity view (`section`): streak counts, the 52-week grid and the activity feed. */
export function renderActivityView(section: ParentNode, activity: ActivityResponse, resourceMap: ResourceMap): void {
  const currentStreakEl = section.querySelector<HTMLElement>('#activity-current-streak');
  const longestStreakEl = section.querySelector<HTMLElement>('#activity-longest-streak');
  const gridEl = section.querySelector<HTMLElement>('#activity-streak-grid');
  const feedListEl = section.querySelector<HTMLElement>('#activity-feed-list');
  const feedEmptyEl = section.querySelector<HTMLElement>('#activity-feed-empty');

  if (currentStreakEl) currentStreakEl.textContent = dayCountLabel(activity.currentStreak);
  if (longestStreakEl) longestStreakEl.textContent = dayCountLabel(activity.longestStreak);

  if (gridEl) {
    gridEl.replaceChildren();
    for (const cell of buildStreakGrid(activity.days)) {
      const el = document.createElement('span');
      el.className = 'streak-cell';
      el.setAttribute('data-level', String(cell.level));
      el.setAttribute('data-date', cell.date);
      el.title = streakCellTitle(cell);
      gridEl.appendChild(el);
    }
    showNewestDays(gridEl);
  }

  if (feedListEl && feedEmptyEl && resetList(feedListEl, feedEmptyEl, activity.feed.length)) {
    for (const item of activity.feed) feedListEl.appendChild(feedCard(item, resourceMap));
  }
}
