import {
  formatRankOf,
  parseRankHistory,
  rankChart,
  rankSummary,
  rankTrend,
  type RankPoint,
  type RankTrend,
} from './rankTrend.js';

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const DEFAULT_TIMEOUT_MS = 8000;

/**
 * Fetches a rank history (`/api/devrank-history` or `/api/plugin-rank-history`). Rejects on
 * an error status, a network failure (offline: the service worker doesn't cache `/api/`), a
 * malformed body, or no answer within `timeoutMs`.
 */
export async function loadRankHistory(
  url: string,
  { fetchImpl = (u, i) => fetch(u, i), timeoutMs = DEFAULT_TIMEOUT_MS }: { fetchImpl?: FetchLike; timeoutMs?: number } = {},
): Promise<RankPoint[]> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error('Rank history timed out'));
    }, timeoutMs);
  });
  try {
    const response = await Promise.race([
      fetchImpl(url, { signal: controller.signal, headers: { accept: 'application/json' } }),
      timedOut,
    ]);
    if (!response.ok) throw new Error(`Rank history answered ${response.status}`);
    return parseRankHistory(await Promise.race([response.json(), timedOut]));
  } finally {
    clearTimeout(timer);
  }
}

const dateFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const tickFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
// The trend window is 24 hours, so its start is shown to the minute.
const sinceFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

function trendWords(trend: RankTrend): string {
  if (trend.direction === 'none') return '';
  const places = `${trend.places} ${trend.places === 1 ? 'place' : 'places'}`;
  const since = `since ${sinceFormat.format(trend.since)}`;
  if (trend.direction === 'up') return `Up ${places} ${since}`;
  if (trend.direction === 'down') return `Down ${places} ${since}`;
  return `No change ${since}`;
}

/** Shows `trend` in a RankTrend element: an arrow and the places moved, or a dash for none. */
function renderTrend(el: HTMLElement, trend: RankTrend): void {
  if (trend.direction === 'none') {
    el.hidden = true;
    return;
  }
  for (const icon of el.querySelectorAll<SVGElement>('[data-trend-icon]')) {
    icon.toggleAttribute('hidden', icon.dataset.trendIcon !== trend.direction);
  }
  const places = el.querySelector<HTMLElement>('[data-trend-places]');
  if (places) places.textContent = trend.direction === 'same' ? '' : String(trend.places);
  const label = el.querySelector<HTMLElement>('[data-trend-label]');
  if (label) label.textContent = trendWords(trend);
  el.dataset.trend = trend.direction;
  el.title = trendWords(trend);
  el.hidden = false;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
  text?: string,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  if (text !== undefined) el.textContent = text;
  return el;
}

const CHART_HEIGHT = 200;
const PADDING = { top: 12, right: 16, bottom: 40, left: 52 };

function drawChart(container: HTMLElement, history: RankPoint[], currentRank: number, nowMs: number): void {
  const width = Math.max(240, Math.floor(container.clientWidth || 600));
  const chart = rankChart(history, currentRank, nowMs, { width, height: CHART_HEIGHT, padding: PADDING });
  const plotBottom = CHART_HEIGHT - PADDING.bottom;
  const svg = svgEl('svg', {
    width,
    height: CHART_HEIGHT,
    viewBox: `0 0 ${width} ${CHART_HEIGHT}`,
    class: 'rank-chart-svg',
    'aria-hidden': 'true',
  });

  for (const tick of chart.yTicks) {
    svg.append(
      svgEl('line', { x1: PADDING.left, x2: width - PADDING.right, y1: tick.y, y2: tick.y, class: 'rank-grid' }),
      svgEl('text', { x: PADDING.left - 8, y: tick.y, class: 'rank-tick rank-tick-y', 'dominant-baseline': 'middle', 'text-anchor': 'end' }, `#${tick.rank}`),
    );
  }
  svg.append(svgEl('line', { x1: PADDING.left, x2: width - PADDING.right, y1: plotBottom, y2: plotBottom, class: 'rank-axis' }));
  chart.xTicks.forEach((tick, i) => {
    const anchor = i === 0 ? 'start' : i === chart.xTicks.length - 1 ? 'end' : 'middle';
    svg.append(svgEl('text', { x: tick.x, y: plotBottom + 16, class: 'rank-tick rank-tick-x', 'text-anchor': anchor }, tickFormat.format(tick.time)));
  });
  svg.append(
    svgEl('text', { x: PADDING.left + (width - PADDING.left - PADDING.right) / 2, y: CHART_HEIGHT - 4, class: 'rank-axis-title', 'text-anchor': 'middle' }, 'Date'),
    svgEl('text', { x: 12, y: PADDING.top + (plotBottom - PADDING.top) / 2, class: 'rank-axis-title', 'text-anchor': 'middle', transform: `rotate(-90 12 ${PADDING.top + (plotBottom - PADDING.top) / 2})` }, 'Rank'),
    svgEl('path', { d: chart.path, class: 'rank-line', fill: 'none' }),
  );
  chart.points.forEach((p, i) => {
    const isNow = i === chart.points.length - 1 && p.recordedAt === nowMs;
    const marker = svgEl('circle', { cx: p.x, cy: p.y, r: 4, class: isNow ? 'rank-point rank-point-now' : 'rank-point' });
    marker.append(svgEl('title', {}, `#${p.rank} · ${isNow ? 'now' : dateFormat.format(p.recordedAt)}`));
    svg.append(marker);
  });
  container.replaceChildren(svg);
}

function describeChart(history: RankPoint[], currentRank: number): string {
  if (history.length === 0) return '';
  const parts = history.map((p) => `#${p.rank} on ${dateFormat.format(p.recordedAt)}`);
  return `Rank over time: ${parts.join(', ')}; #${currentRank} now.`;
}

/**
 * Hydrates a RankHistoryCard: fetches its history, then fills the chart, the stats and every
 * trend element it names (the page's badge, and the card's own change cell). The current rank
 * comes from the page, so it shows whether or not the fetch succeeds.
 */
async function hydrateRankHistoryCard(root: HTMLElement, nowMs = Date.now()): Promise<void> {
  const url = root.dataset.historyUrl ?? '';
  const currentRank = Number(root.dataset.currentRank);
  const chartEl = root.querySelector<HTMLElement>('[data-rank-chart]');
  const status = root.querySelector<HTMLElement>('[data-rank-status]');
  const retry = root.querySelector<HTMLButtonElement>('[data-rank-retry]');
  const trendEls = (root.dataset.trendTargets ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .map((id) => document.getElementById(id))
    .filter((el): el is HTMLElement => el !== null);
  const stat = (name: string) => root.querySelector<HTMLElement>(`[data-stat="${name}"]`);
  const setState = (state: string, message: string) => {
    root.dataset.state = state;
    if (status) {
      status.textContent = message;
      status.hidden = message === '';
    }
  };

  setState('loading', 'Loading rank history…');
  if (retry) retry.hidden = true;
  for (const el of trendEls) el.hidden = true;
  let history: RankPoint[];
  // The card can be refilled for another member while this load is in flight.
  const superseded = () => root.dataset.historyUrl !== url || Number(root.dataset.currentRank) !== currentRank;
  try {
    history = await loadRankHistory(url);
  } catch {
    if (superseded()) return;
    setState('error', 'Rank history is unavailable right now.');
    if (chartEl) chartEl.hidden = true;
    if (retry) retry.hidden = false;
    return;
  }

  if (superseded()) return;
  const summary = rankSummary(history, currentRank);
  const trend = rankTrend(history, currentRank, nowMs);
  for (const el of trendEls) renderTrend(el, trend);
  const best = stat('best');
  const worst = stat('worst');
  const since = stat('since');
  const change = stat('change-none');
  if (best) best.textContent = `#${summary.best}`;
  if (worst) worst.textContent = `#${summary.worst}`;
  if (since) since.textContent = summary.firstRecordedAt === null ? '—' : dateFormat.format(summary.firstRecordedAt);
  if (change) change.hidden = trend.direction !== 'none';

  if (history.length === 0) {
    setState('empty', 'No rank history recorded yet.');
    if (chartEl) chartEl.hidden = true;
    return;
  }
  setState(history.length === 1 ? 'single' : 'history', '');
  if (chartEl) {
    chartEl.hidden = false;
    chartEl.setAttribute('aria-label', describeChart(history, currentRank));
    drawChart(chartEl, history, currentRank, nowMs);
    if (typeof ResizeObserver !== 'undefined') {
      let lastWidth = chartEl.clientWidth;
      new ResizeObserver(() => {
        if (chartEl.clientWidth === lastWidth) return;
        lastWidth = chartEl.clientWidth;
        drawChart(chartEl, history, currentRank, nowMs);
      }).observe(chartEl);
    }
  }
}

const withRetry = new WeakSet<HTMLElement>();

function mountRankHistoryCard(root: HTMLElement): void {
  if (!withRetry.has(root)) {
    withRetry.add(root);
    root.querySelector<HTMLButtonElement>('[data-rank-retry]')?.addEventListener('click', () => {
      void hydrateRankHistoryCard(root);
    });
  }
  void hydrateRankHistoryCard(root);
}

/**
 * Hydrates every RankHistoryCard on the page that has its rank, with a retry on each one that
 * fails. A card rendered without a rank waits for showRankHistoryCard.
 */
export function hydrateRankHistoryCards(doc: Document = document): void {
  for (const root of doc.querySelectorAll<HTMLElement>('[data-rank-history]:not([data-rank-deferred])')) {
    mountRankHistoryCard(root);
  }
}

/** Fills a RankHistoryCard rendered without a rank with `rank`, shows it and hydrates it. */
export function showRankHistoryCard(
  root: HTMLElement,
  rank: { historyUrl: string; currentRank: number; total: number },
): void {
  if (root.dataset.historyUrl === rank.historyUrl && Number(root.dataset.currentRank) === rank.currentRank && !root.hidden) {
    return;
  }
  root.dataset.historyUrl = rank.historyUrl;
  root.dataset.currentRank = String(rank.currentRank);
  const current = root.querySelector<HTMLElement>('[data-stat="current-rank"]');
  const of = root.querySelector<HTMLElement>('[data-stat="current-of"]');
  if (current) current.textContent = `#${rank.currentRank}`;
  if (of) of.textContent = formatRankOf(rank.total);
  root.hidden = false;
  mountRankHistoryCard(root);
}

/** Hides a card shown with showRankHistoryCard, for a profile with no rank. */
export function hideRankHistoryCard(root: HTMLElement): void {
  root.hidden = true;
  delete root.dataset.historyUrl;
  delete root.dataset.currentRank;
}
