// Trend, summary and chart geometry for a rank history (DEVmeter or plugin popularity),
// shared by both rank cards. Rank 1 is the leader, so a smaller rank number is an
// improvement ("up").

const DAY_MS = 86_400_000;

/** How far back the badge's trend and the card's change look: the last 24 hours. */
export const TREND_WINDOW_MS = 24 * 3_600_000;

/** The card's "of" the ranking's size, as built and as filled in the browser. */
export function formatRankOf(total: number): string {
  return `of ${total.toLocaleString('en-US')}`;
}

export interface RankPoint {
  rank: number;
  recordedAt: number;
}

export type RankTrend =
  | { direction: 'none' }
  | { direction: 'up' | 'down' | 'same'; places: number; since: number };

/**
 * The history API's response as rank points, oldest first. It reads `devRank`
 * (`/api/devrank-history`) or `popularityRank` (`/api/plugin-rank-history`) and drops
 * malformed points; a body that is not a history response throws.
 */
export function parseRankHistory(body: unknown): RankPoint[] {
  const history = (body as { ok?: unknown; history?: unknown } | null)?.history;
  if ((body as { ok?: unknown } | null)?.ok !== true || !Array.isArray(history)) {
    throw new Error('Not a rank history response');
  }
  const points: RankPoint[] = [];
  for (const raw of history as Array<Record<string, unknown>>) {
    const rank = raw?.devRank ?? raw?.popularityRank;
    const recordedAt = raw?.recordedAt;
    if (typeof rank !== 'number' || !Number.isInteger(rank) || rank < 1) continue;
    if (typeof recordedAt !== 'number' || !Number.isFinite(recordedAt)) continue;
    points.push({ rank, recordedAt });
  }
  return points.sort((a, b) => a.recordedAt - b.recordedAt);
}

/**
 * How the current rank compares with the rank held when the window began (history holds a
 * point only when the rank changed, so that is the last point at or before the window's
 * start). History younger than the window is measured from its first point.
 */
export function rankTrend(
  history: readonly RankPoint[],
  currentRank: number,
  nowMs: number,
  windowMs = TREND_WINDOW_MS,
): RankTrend {
  if (history.length === 0) return { direction: 'none' };
  const windowStart = nowMs - windowMs;
  const before = history.filter((p) => p.recordedAt <= windowStart);
  const baseline = before.length > 0 ? before[before.length - 1] : history[0];
  const since = before.length > 0 ? windowStart : history[0].recordedAt;
  const gained = baseline.rank - currentRank;
  return {
    direction: gained > 0 ? 'up' : gained < 0 ? 'down' : 'same',
    places: Math.abs(gained),
    since,
  };
}

interface RankSummary {
  current: number;
  best: number;
  worst: number;
  firstRecordedAt: number | null;
  changes: number;
}

export function rankSummary(history: readonly RankPoint[], currentRank: number): RankSummary {
  const ranks = [...history.map((p) => p.rank), currentRank];
  return {
    current: currentRank,
    best: Math.min(...ranks),
    worst: Math.max(...ranks),
    firstRecordedAt: history.length > 0 ? history[0].recordedAt : null,
    changes: Math.max(0, history.length - 1),
  };
}

interface ChartSize {
  width: number;
  height: number;
  padding: { top: number; right: number; bottom: number; left: number };
}

interface ChartPoint extends RankPoint {
  x: number;
  y: number;
}

interface RankChart {
  points: ChartPoint[];
  path: string;
  yTicks: Array<{ rank: number; y: number }>;
  xTicks: Array<{ time: number; x: number }>;
}

function niceStep(raw: number): number {
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 5, 10]) if (m * magnitude >= raw) return m * magnitude;
  return 10 * magnitude;
}

const round = (n: number) => Math.round(n * 10) / 10;

/**
 * A step line of the rank over time, carried on to now at the current rank. Rank 1 is at
 * the top. The time axis spans at least a day, so a single point still draws a line.
 */
export function rankChart(
  history: readonly RankPoint[],
  currentRank: number,
  nowMs: number,
  size: ChartSize,
): RankChart {
  const { top, right, bottom, left } = size.padding;
  const plotW = size.width - left - right;
  const plotH = size.height - top - bottom;
  const series: RankPoint[] = [...history];
  const last = series[series.length - 1];
  if (!last || last.recordedAt < nowMs) series.push({ rank: currentRank, recordedAt: nowMs });

  const start = Math.min(series[0].recordedAt, nowMs - DAY_MS);
  const end = Math.max(nowMs, series[series.length - 1].recordedAt);
  const ranks = series.map((p) => p.rank);
  let lo = Math.min(...ranks);
  let hi = Math.max(...ranks);
  if (lo === hi) {
    lo = Math.max(1, lo - 1);
    hi = hi + 1;
  }

  const xOf = (t: number) => round(left + ((t - start) / (end - start)) * plotW);
  const yOf = (rank: number) => round(top + ((rank - lo) / (hi - lo)) * plotH);
  const points = series.map((p) => ({ ...p, x: xOf(p.recordedAt), y: yOf(p.rank) }));

  let path = `M${points[0].x},${points[0].y}`;
  for (let i = 1; i < points.length; i++) {
    path += `H${points[i].x}`;
    if (points[i].y !== points[i - 1].y) path += `V${points[i].y}`;
  }

  const step = Math.max(1, niceStep((hi - lo) / 4));
  const tickRanks = new Set([lo, hi]);
  for (let r = Math.ceil(lo / step) * step; r < hi; r += step) {
    if (r - lo >= step / 2 && hi - r >= step / 2) tickRanks.add(r);
  }
  const yTicks = [...tickRanks].sort((a, b) => a - b).map((rank) => ({ rank, y: yOf(rank) }));
  const xTicks = [start, start + (end - start) / 2, end].map((time) => ({ time, x: xOf(time) }));

  return { points, path, yTicks, xTicks };
}
