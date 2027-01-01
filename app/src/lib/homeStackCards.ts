import type { CommunityStackItem } from './communityCollections.js';
import { ueVersionLabel } from './ueVersionLabel.js';

const STACK_CARD_LIMIT = 8;

export interface StackCardContent {
  detailHref: string;
  author: string;
  handle: string;
  primaryTag: string;
  metaText: string;
  countText: string;
}

/** `base` has no trailing slash. */
export function stackCardContent(stack: CommunityStackItem, base: string): StackCardContent {
  const author = stack.authorDisplayName || stack.authorHandle || '@community';
  const count = stack.items.length;
  return {
    detailHref: `${base}/stacks/?stack=${encodeURIComponent(stack.atUri)}`,
    author,
    handle: stack.authorHandle ? `@${stack.authorHandle.replace(/^@/, '')}` : author,
    primaryTag: 'Project Stack',
    metaText: `${count} plugin${count === 1 ? '' : 's'}${stack.targetUeVersion ? ` · ${ueVersionLabel(stack.targetUeVersion)}+` : ''}`,
    countText: `${count} plugins`,
  };
}

function createStackCard(stack: CommunityStackItem, base: string): HTMLElement {
  const { detailHref, author, handle, primaryTag, metaText, countText } = stackCardContent(stack, base);

  const article = document.createElement('article');
  article.className = 'feed-card feed-card--stack';
  article.setAttribute('data-card-id', stack.atUri);
  article.setAttribute('data-card-kind', 'stack');
  article.setAttribute('data-detail-href', detailHref);
  article.setAttribute('data-external-url', detailHref);
  article.setAttribute('data-subject-url', '');
  article.setAttribute('data-reason', 'Live community project stack');
  article.setAttribute('data-author', author);
  article.setAttribute('data-primary-tag', primaryTag);

  const top = document.createElement('div');
  top.className = 'feed-card-top';
  const authorWrap = document.createElement('div');
  authorWrap.className = 'feed-card-author';
  if (stack.authorAvatarUrl) {
    const img = document.createElement('img');
    img.src = stack.authorAvatarUrl;
    img.alt = author;
    img.width = 28;
    img.height = 28;
    img.loading = 'lazy';
    authorWrap.appendChild(img);
  } else {
    const mono = document.createElement('span');
    mono.className = 'author-monogram';
    mono.setAttribute('aria-hidden', 'true');
    mono.textContent = author.slice(0, 1).toUpperCase();
    authorWrap.appendChild(mono);
  }
  const label = document.createElement('span');
  label.className = 'author-label';
  label.textContent = handle;
  authorWrap.appendChild(label);

  const actions = document.createElement('div');
  actions.className = 'feed-card-hover-actions';
  const openPill = document.createElement('a');
  openPill.href = detailHref;
  openPill.className = 'open-pill';
  openPill.textContent = 'Open →';
  actions.appendChild(openPill);
  top.append(authorWrap, actions);

  const body = document.createElement('a');
  body.href = detailHref;
  body.className = 'feed-card-body feed-card-body--stack';
  const collage = document.createElement('div');
  collage.className = 'feed-card-collage feed-card-collage--top';
  const placeholder = document.createElement('div');
  placeholder.className = 'collage-placeholder';
  placeholder.setAttribute('aria-hidden', 'true');
  placeholder.textContent = 'Project Stack';
  collage.appendChild(placeholder);
  body.appendChild(collage);

  const titleEl = document.createElement('h3');
  titleEl.className = 'feed-card-title';
  titleEl.textContent = stack.name;
  body.appendChild(titleEl);

  const curatorEl = document.createElement('div');
  curatorEl.className = 'stack-curator';
  const byLabel = document.createElement('span');
  byLabel.className = 'stack-curator-label';
  byLabel.textContent = 'by curator:';
  curatorEl.appendChild(byLabel);
  const curatorHandle = document.createElement('span');
  curatorHandle.className = 'stack-curator-handle';
  curatorHandle.textContent = handle;
  curatorEl.appendChild(curatorHandle);
  body.appendChild(curatorEl);

  const metaEl = document.createElement('div');
  metaEl.className = 'feed-card-meta';
  metaEl.textContent = metaText;
  body.appendChild(metaEl);

  const bottom = document.createElement('div');
  bottom.className = 'feed-card-bottom';
  const openCount = document.createElement('span');
  openCount.className = 'impressions';
  openCount.textContent = countText;
  bottom.appendChild(openCount);

  article.append(top, body, bottom);
  return article;
}

/** Replaces the strip's cards with cards for the first eight stacks, kept before its end card. */
export function fillStacksRow(strip: HTMLElement, stacks: CommunityStackItem[], base: string): void {
  const endCard = strip.querySelector('.strip-end-card');
  strip.querySelectorAll('.feed-card').forEach((c) => c.remove());
  for (const stack of stacks.slice(0, STACK_CARD_LIMIT)) {
    const article = createStackCard(stack, base);
    if (endCard) strip.insertBefore(article, endCard);
    else strip.appendChild(article);
  }
}
