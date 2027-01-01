import {
  fetchImpressions,
  fetchVotes,
  formatImpressionsCount,
  normalizeEngagementKeys,
  recordImpressions,
  submitVote,
  type VoteValue,
} from './engagementClient.js';
import { normalizeSubjectUrl } from './subjectUrl.js';

export interface RatingSummary {
  reviewCount?: number;
  averageRating?: number | null;
}

export interface VoteState {
  vote: VoteValue;
  upvotes: number;
}

export const IMPRESSIONS_SEEN_STORAGE_KEY = 'au_feed_impressions_seen_v1';

const RATINGS_SUMMARY_BATCH = 20;
const IMPRESSION_FLUSH_DELAY_MS = 300;
const ENGAGEMENT_CARDS = '.feed-card[data-engagement-key]';
const SUBJECT_CARDS = '.feed-card[data-subject-url]';

export function cardEngagementKey(card: Pick<Element, 'getAttribute'>): string {
  const raw =
    card.getAttribute('data-engagement-key') ||
    card.getAttribute('data-subject-url') ||
    card.getAttribute('data-card-id') ||
    '';
  const trimmed = raw.trim();
  return trimmed ? normalizeSubjectUrl(trimmed) : '';
}

/** The vote and optimistic upvote count after clicking up (1) or down (-1); a repeat click clears the vote. */
export function castVote(previous: VoteState, clicked: 1 | -1): VoteState {
  const vote: VoteValue = previous.vote === clicked ? 0 : clicked;
  let upvotes = previous.upvotes;
  if (previous.vote === 1 && vote !== 1) upvotes = Math.max(0, upvotes - 1);
  else if (previous.vote !== 1 && vote === 1) upvotes += 1;
  return { vote, upvotes };
}

export function voteFailureMessage(failure: { status: number; message: string }): string {
  if (failure.status === 401) return 'Sign in on your Profile to vote';
  return failure.message || 'Could not save vote';
}

export function liveRatingBadgeText(summary: RatingSummary): string | null {
  if (!summary.reviewCount || typeof summary.averageRating !== 'number') return null;
  return `★ ${summary.averageRating.toFixed(1)} (${summary.reviewCount})`;
}

export function parseSeenImpressions(raw: string | null): Set<string> {
  const seen = new Set<string>();
  if (!raw) return seen;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (typeof item === 'string') seen.add(item);
      }
    }
  } catch {
    // A malformed list counts as nothing seen.
  }
  return seen;
}

/** `base` has no trailing slash. Failed batches are skipped, so a static or offline site yields `{}`. */
export async function fetchRatingsSummaries(
  base: string,
  subjectUrls: readonly string[],
): Promise<Record<string, RatingSummary>> {
  const summaries: Record<string, RatingSummary> = {};
  for (let i = 0; i < subjectUrls.length; i += RATINGS_SUMMARY_BATCH) {
    const chunk = subjectUrls.slice(i, i + RATINGS_SUMMARY_BATCH);
    try {
      const res = await fetch(`${base}/api/ratings-summary?subjectUrls=${encodeURIComponent(chunk.join(','))}`, {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) continue;
      const data = (await res.json()) as { summaries?: Record<string, RatingSummary> } | null;
      if (data?.summaries) Object.assign(summaries, data.summaries);
    } catch {
      // Static or offline site
    }
  }
  return summaries;
}

function engagementCards(root: ParentNode): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(ENGAGEMENT_CARDS));
}

function applyCardVoteState(root: ParentNode, key: string, upvotes: number, myVote: VoteValue) {
  for (const card of engagementCards(root)) {
    if (cardEngagementKey(card) !== key) continue;
    const upBtn = card.querySelector('.upvote-btn');
    const downBtn = card.querySelector('.downvote-btn');
    const countEl = card.querySelector('.upvote-count');
    if (countEl) countEl.textContent = String(upvotes);
    if (upBtn) {
      upBtn.setAttribute('aria-pressed', String(myVote === 1));
      upBtn.classList.toggle('is-active', myVote === 1);
    }
    if (downBtn) {
      downBtn.setAttribute('aria-pressed', String(myVote === -1));
      downBtn.classList.toggle('is-active', myVote === -1);
    }
  }
}

function applyImpressionsMap(root: ParentNode, impressions: Record<string, number>) {
  for (const card of engagementCards(root)) {
    const key = cardEngagementKey(card);
    if (!key || impressions[key] === undefined) continue;
    const el = card.querySelector('.impressions-count');
    if (el) el.textContent = formatImpressionsCount(impressions[key]);
  }
}

async function hydrateRatingsSummaries(root: ParentNode, base: string) {
  const urlSet = new Set<string>();
  root.querySelectorAll<HTMLElement>(SUBJECT_CARDS).forEach((card) => {
    const raw = card.getAttribute('data-subject-url');
    if (raw) urlSet.add(normalizeSubjectUrl(raw));
  });
  if (!urlSet.size) return;

  const summaries = await fetchRatingsSummaries(base, Array.from(urlSet));

  root.querySelectorAll<HTMLElement>(SUBJECT_CARDS).forEach((card) => {
    const raw = card.getAttribute('data-subject-url');
    if (!raw) return;
    const summary = summaries[normalizeSubjectUrl(raw)];
    if (!summary) return;

    const commentCountEl = card.querySelector('.comments-count');
    if (commentCountEl && typeof summary.reviewCount === 'number') {
      commentCountEl.textContent = String(summary.reviewCount);
    }
    const badgeText = liveRatingBadgeText(summary);
    if (badgeText) {
      const badgesEl = card.querySelector('.feed-card-badges');
      if (badgesEl && !badgesEl.querySelector('.live-rating-badge')) {
        const badge = document.createElement('span');
        badge.className = 'badge badge-green live-rating-badge';
        badge.textContent = badgeText;
        badgesEl.appendChild(badge);
      }
    }
  });
}

async function hydrateVotesAndImpressions(root: ParentNode, base: string) {
  const keys = normalizeEngagementKeys(engagementCards(root).map(cardEngagementKey).filter(Boolean));
  if (!keys.length) return;
  const [votesRes, impressionsRes] = await Promise.all([fetchVotes(base, keys), fetchImpressions(base, keys)]);
  if (votesRes.ok) {
    for (const key of keys) {
      const count = votesRes.counts[key];
      if (!count) continue;
      applyCardVoteState(root, key, count.upvotes, votesRes.myVotes[key] ?? 0);
    }
  }
  if (impressionsRes.ok) {
    applyImpressionsMap(root, impressionsRes.impressions);
  }
}

function setupImpressionTracking(root: ParentNode, base: string) {
  if (typeof IntersectionObserver === 'undefined') return;
  let seen = new Set<string>();
  try {
    seen = parseSeenImpressions(window.sessionStorage.getItem(IMPRESSIONS_SEEN_STORAGE_KEY));
  } catch {
    // sessionStorage can be unavailable
  }

  const pending = new Set<string>();
  let flushTimer: ReturnType<typeof setTimeout> | undefined;

  async function flushPending() {
    const batch = Array.from(pending);
    pending.clear();
    if (!batch.length) return;
    const res = await recordImpressions(base, batch);
    if (res.ok) applyImpressionsMap(root, res.impressions);
  }

  const observer = new IntersectionObserver(
    (entries) => {
      let queued = false;
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const card = entry.target as HTMLElement;
        if (card.hidden || card.classList.contains('is-hidden-by-user')) continue;
        observer.unobserve(card);
        const key = cardEngagementKey(card);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        pending.add(key);
        queued = true;
      }
      if (!queued) return;
      try {
        window.sessionStorage.setItem(IMPRESSIONS_SEEN_STORAGE_KEY, JSON.stringify(Array.from(seen)));
      } catch {
        // sessionStorage can be unavailable
      }
      clearTimeout(flushTimer);
      flushTimer = setTimeout(() => {
        void flushPending();
      }, IMPRESSION_FLUSH_DELAY_MS);
    },
    { threshold: 0.4 },
  );

  for (const card of engagementCards(root)) {
    const key = cardEngagementKey(card);
    if (key && !seen.has(key)) observer.observe(card);
  }
}

async function voteOnCard(root: ParentNode, base: string, card: Element, clicked: 1 | -1, notify: (message: string) => void) {
  const key = cardEngagementKey(card);
  if (!key) return;
  const prevUp = card.querySelector('.upvote-btn')?.getAttribute('aria-pressed') === 'true';
  const prevDown = card.querySelector('.downvote-btn')?.getAttribute('aria-pressed') === 'true';
  const previous: VoteState = {
    vote: prevUp ? 1 : prevDown ? -1 : 0,
    upvotes: Number(card.querySelector('.upvote-count')?.textContent || '0'),
  };
  const optimistic = castVote(previous, clicked);

  applyCardVoteState(root, key, optimistic.upvotes, optimistic.vote);
  const result = await submitVote(base, key, optimistic.vote);
  if (result.ok) {
    applyCardVoteState(root, key, result.upvotes, result.myVote);
  } else {
    applyCardVoteState(root, key, previous.upvotes, previous.vote);
    notify(voteFailureMessage(result));
  }
}

export interface HomeEngagementOptions {
  /** Holds the feed cards; every card under it with the same engagement key shows the same counts. */
  root: ParentNode;
  /** The site base with no trailing slash. */
  base: string;
  notify: (message: string) => void;
}

export function initHomeEngagement({ root, base, notify }: HomeEngagementOptions) {
  return {
    /** Fills ratings, votes and impression counts, then starts recording impressions of cards in view. */
    hydrate() {
      void hydrateRatingsSummaries(root, base);
      void hydrateVotesAndImpressions(root, base);
      setupImpressionTracking(root, base);
    },
    vote: (card: Element, clicked: 1 | -1) => voteOnCard(root, base, card, clicked, notify),
  };
}
