import { fetchMyWatches, fetchStacks, unwatchResource, watchResource } from './communityCollections.js';
import {
  addHiddenFeedEntry,
  isUndergroundPinned,
  readHiddenFeedEntries,
  setUndergroundPinned,
  writeHiddenFeedEntries,
} from './hiddenFeed.js';
import { fillStacksRow } from './homeStackCards.js';
import { normalizeSubjectUrl } from './subjectUrl.js';

type CardAttributes = Pick<Element, 'getAttribute'>;

const ALL_KINDS = 'all';
const HIDDEN_BY_USER = 'is-hidden-by-user';

export function showsUnderFilter(kind: string | null, filter: string, hiddenByUser: boolean): boolean {
  return (filter === ALL_KINDS || kind === filter) && !hiddenByUser;
}

export function cardLink(card: CardAttributes, currentHref: string, origin: string): string {
  return new URL(card.getAttribute('data-detail-href') || currentHref, origin).href;
}

/** The toast for a menu action that only reports back; null for actions that do more. */
export function cardMenuMessage(action: string, card: CardAttributes): string | null {
  switch (action) {
    case 'why':
      return card.getAttribute('data-reason') || 'Recommended from the catalog';
    case 'follow':
      return `Following ${card.getAttribute('data-author') || 'creator'}`;
    case 'block-author':
      return `Blocked ${card.getAttribute('data-author') || 'creator'}`;
    case 'block-tag':
      return `Muted #${card.getAttribute('data-primary-tag') || 'tag'}`;
    case 'report':
      return 'Reported for review';
    case 'translate':
      return 'Translation requested';
    default:
      return null;
  }
}

export interface AddToStackTarget {
  title: string;
  subjectUrl: string;
}

export function addToStackTarget(card: CardAttributes, origin: string): AddToStackTarget | null {
  const title = card.getAttribute('data-title') || 'Item';
  const detailHref = card.getAttribute('data-detail-href') || '';
  const subjectUrl =
    card.getAttribute('data-subject-url') ||
    card.getAttribute('data-external-url') ||
    (detailHref ? `${origin}${detailHref}` : '');
  return subjectUrl ? { title, subjectUrl } : null;
}

/** What the Hidden list remembers of a hidden card; `base` has no trailing slash. */
export function hiddenFeedEntryFor(card: CardAttributes, base: string) {
  const id = card.getAttribute('data-card-id') || '';
  if (!id) return null;
  return {
    id,
    title: card.getAttribute('data-title') || id || 'Feed item',
    kind: card.getAttribute('data-card-kind') || 'item',
    detailHref: card.getAttribute('data-detail-href') || `${base}/`,
    authorName: card.getAttribute('data-author') || '',
  };
}

export function bookmarkToast(pressed: boolean): string {
  return pressed ? 'Saved to Read Later' : 'Removed from Read Later';
}

export function bookmarkFailureMessage(failure: { status: number; message?: string }): string {
  if (failure.status === 401) return 'Sign in on your Profile to save Read Later';
  return failure.message || 'Could not update Read Later';
}

export function undergroundPinLabel(pinned: boolean): string {
  return pinned ? 'Unpin from #1' : 'Pin to #1';
}

export function undergroundPinToast(pinned: boolean): string {
  return pinned ? 'UE Underground pinned to #1' : 'UE Underground unpinned from #1';
}

/**
 * Where the UE Underground card moves among the strip's cards: first when pinned, else right
 * after the first other card. `before: null` means the end of the strip; null means it stays.
 */
export function undergroundPinPlacement<T>(
  cards: readonly T[],
  ugCard: T,
  pinned: boolean,
  nextSibling: (card: T) => T | null,
): { before: T | null } | null {
  if (pinned) return cards[0] !== ugCard ? { before: cards[0] } : null;
  const others = cards.filter((c) => c !== ugCard);
  if (others.length > 0 && nextSibling(others[0]) !== ugCard) return { before: nextSibling(others[0]) };
  return null;
}

export interface HomeFeedInteractionsOptions {
  /** Holds the feed rows and their cards; its click events drive the card actions. */
  root: ParentNode & EventTarget;
  /** The feed filter tabs, each naming a card kind (or "all") in `data-feed-filter`. */
  tabs: Iterable<HTMLButtonElement>;
  /** The site base with no trailing slash. */
  base: string;
  notify: (message: string) => void;
  vote: (card: Element, clicked: 1 | -1) => Promise<void>;
}

/**
 * Wires the feed tabs, card menus and card actions, then applies the persisted UE Underground pin
 * and hidden cards. The returned steps are run by the page in its hydration order.
 */
export function initHomeFeedInteractions({ root, tabs, base, notify, vote }: HomeFeedInteractionsOptions) {
  const tabList = Array.from(tabs);
  let activeFilter = ALL_KINDS;

  function applyTabFilter() {
    root.querySelectorAll<HTMLElement>('.feed-row-section').forEach((sec) => {
      if (sec.classList.contains('underground-picks-section')) {
        sec.hidden = activeFilter !== ALL_KINDS;
        return;
      }
      let visibleCount = 0;
      sec.querySelectorAll<HTMLElement>('.feed-card').forEach((card) => {
        const show = showsUnderFilter(card.getAttribute('data-card-kind'), activeFilter, card.classList.contains(HIDDEN_BY_USER));
        card.hidden = !show;
        if (show) visibleCount += 1;
      });
      sec.classList.toggle('is-filtered', activeFilter !== ALL_KINDS);
      sec.hidden = visibleCount === 0;
    });
  }

  function closeAllMenus() {
    root.querySelectorAll<HTMLElement>('.kebab-menu').forEach((m) => {
      m.hidden = true;
    });
    root.querySelectorAll('.kebab-btn').forEach((b) => {
      b.setAttribute('aria-expanded', 'false');
    });
  }

  function setBookmarkState(subjectUrl: string, pressed: boolean) {
    const normalized = normalizeSubjectUrl(subjectUrl);
    root.querySelectorAll<HTMLElement>('.feed-card').forEach((card) => {
      const cardUrl = card.getAttribute('data-subject-url');
      if (!cardUrl || normalizeSubjectUrl(cardUrl) !== normalized) return;
      const btn = card.querySelector('.bookmark-btn');
      if (btn) {
        btn.setAttribute('aria-pressed', String(pressed));
        btn.classList.toggle('is-active', pressed);
      }
    });
  }

  async function hydrateWatches() {
    const watches = await fetchMyWatches(base);
    if (!watches.length) return;
    const watchedSet = new Set(watches.map((w) => normalizeSubjectUrl(w.subjectUrl)));
    root.querySelectorAll<HTMLElement>('.feed-card').forEach((card) => {
      const cardUrl = card.getAttribute('data-subject-url');
      if (!cardUrl) return;
      if (watchedSet.has(normalizeSubjectUrl(cardUrl))) {
        const btn = card.querySelector('.bookmark-btn');
        if (btn) {
          btn.setAttribute('aria-pressed', 'true');
          btn.classList.add('is-active');
        }
      }
    });
  }

  async function hydrateStacks() {
    const stacks = await fetchStacks(base);
    if (!stacks.length) return;
    const strip = root.querySelector<HTMLElement>('section[data-row-id="stacks"] .feed-strip');
    if (!strip) return;
    fillStacksRow(strip, stacks, base);
    applyTabFilter();
  }

  function applyPersistedHidden() {
    const hiddenIds = new Set(readHiddenFeedEntries().map((e) => e.id));
    root.querySelectorAll<HTMLElement>('.feed-card').forEach((card) => {
      const id = card.getAttribute('data-card-id') || '';
      if (id && hiddenIds.has(id)) {
        card.classList.add(HIDDEN_BY_USER);
      }
    });
    applyTabFilter();
  }

  function applyUndergroundPinState(pinned: boolean) {
    const strip = root.querySelector<HTMLElement>('section[data-row-id="spotlight"] .feed-strip');
    const ugCard = strip?.querySelector<HTMLElement>('.feed-card[data-card-kind="underground"]');
    if (!strip || !ugCard) return;
    const cards = Array.from(strip.querySelectorAll<HTMLElement>('.feed-card'));
    const placement = undergroundPinPlacement<Element>(cards, ugCard, pinned, (c) => c.nextElementSibling);
    if (placement) strip.insertBefore(ugCard, placement.before);
    const pinBtn = ugCard.querySelector<HTMLButtonElement>('[data-menu-action="toggle-pin"]');
    if (pinBtn) {
      pinBtn.textContent = undergroundPinLabel(pinned);
    }
  }

  function hideCard(card: HTMLElement) {
    card.classList.add(HIDDEN_BY_USER);
    card.hidden = true;
    applyTabFilter();
  }

  async function toggleBookmark(card: HTMLElement, bookmarkBtn: Element) {
    const pressed = bookmarkBtn.getAttribute('aria-pressed') === 'true';
    const subjectUrl = card.getAttribute('data-subject-url') || '';
    if (!subjectUrl) {
      bookmarkBtn.setAttribute('aria-pressed', String(!pressed));
      bookmarkBtn.classList.toggle('is-active', !pressed);
      notify(bookmarkToast(!pressed));
      return;
    }

    const nextPressed = !pressed;
    setBookmarkState(subjectUrl, nextPressed);
    const result = nextPressed ? await watchResource(base, subjectUrl) : await unwatchResource(base, subjectUrl);
    if (!result.ok) {
      setBookmarkState(subjectUrl, pressed);
      notify(bookmarkFailureMessage(result));
      return;
    }
    notify(bookmarkToast(nextPressed));
  }

  async function runMenuAction(card: HTMLElement, action: string | null) {
    if (action === 'add-to-stack') {
      const target = addToStackTarget(card, window.location.origin);
      if (target) {
        window.dispatchEvent(new CustomEvent('au:add-to-stack', { detail: target }));
      }
    } else if (action === 'hide') {
      const entry = hiddenFeedEntryFor(card, base);
      if (entry) {
        writeHiddenFeedEntries(addHiddenFeedEntry(readHiddenFeedEntries(), entry));
      }
      hideCard(card);
      notify('Hidden from feed (view in menu → Hidden)');
    } else if (action === 'toggle-pin') {
      const nextPinned = !isUndergroundPinned();
      setUndergroundPinned(nextPinned);
      applyUndergroundPinState(nextPinned);
      notify(undergroundPinToast(nextPinned));
    } else if (action === 'share') {
      const fullUrl = cardLink(card, window.location.href, window.location.origin);
      try {
        await navigator.clipboard.writeText(fullUrl);
      } catch {}
      notify('Share link copied');
    } else if (action === 'bookmark') {
      card.querySelector('.bookmark-btn')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    } else if (action === 'downvote') {
      card.querySelector('.downvote-btn')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    } else if (action === 'block-author') {
      hideCard(card);
      notify(cardMenuMessage(action, card)!);
    } else if (action) {
      const message = cardMenuMessage(action, card);
      if (message) notify(message);
    }
  }

  // Each click reaches at most one branch: kebab, bookmark, vote, copy link or menu item.
  async function handleCardClick(e: Event) {
    const target = e.target;
    if (!(target instanceof Element)) return;

    const kebabBtn = target.closest('.kebab-btn');
    if (kebabBtn) {
      e.preventDefault();
      const wrap = kebabBtn.closest('.kebab-wrap');
      const menu = wrap?.querySelector<HTMLElement>('.kebab-menu');
      if (!menu) return;
      const willOpen = menu.hidden;
      closeAllMenus();
      menu.hidden = !willOpen;
      kebabBtn.setAttribute('aria-expanded', String(willOpen));
      return;
    }

    const card = target.closest<HTMLElement>('.feed-card');
    if (!card) return;

    const bookmarkBtn = target.closest('.bookmark-btn');
    if (bookmarkBtn) {
      await toggleBookmark(card, bookmarkBtn);
      return;
    }

    const upvoteBtn = target.closest('.upvote-btn');
    const downvoteBtn = target.closest('.downvote-btn');
    if (upvoteBtn || downvoteBtn) {
      await vote(card, upvoteBtn ? 1 : -1);
      return;
    }

    const copyBtn = target.closest('.copy-link-btn');
    if (copyBtn) {
      const fullUrl = cardLink(card, window.location.href, window.location.origin);
      try {
        await navigator.clipboard.writeText(fullUrl);
        notify('Link copied');
      } catch {
        notify(fullUrl);
      }
      return;
    }

    const menuBtn = target.closest('[data-menu-action]');
    if (menuBtn) {
      const action = menuBtn.getAttribute('data-menu-action');
      closeAllMenus();
      await runMenuAction(card, action);
    }
  }

  tabList.forEach((tab) => {
    tab.addEventListener('click', () => {
      activeFilter = tab.getAttribute('data-feed-filter') || ALL_KINDS;
      tabList.forEach((t) => t.classList.toggle('is-active', t === tab));
      applyTabFilter();
    });
  });

  root.addEventListener('click', (e) => {
    if (!(e.target instanceof Element) || !e.target.closest('.kebab-wrap')) {
      closeAllMenus();
    }
  });

  applyUndergroundPinState(isUndergroundPinned());
  applyPersistedHidden();

  root.addEventListener('click', (e) => {
    void handleCardClick(e);
  });

  return { applyPersistedHidden, hydrateWatches, hydrateStacks };
}
