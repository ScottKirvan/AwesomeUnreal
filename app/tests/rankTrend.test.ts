import { describe, expect, it } from 'vitest';
import {
  TREND_WINDOW_DAYS,
  parseRankHistory,
  rankChart,
  rankSummary,
  rankTrend,
} from '../src/lib/rankTrend.js';

const DAY = 86_400_000;
const NOW = Date.parse('2027-03-01T00:00:00Z');
const at = (daysAgo: number) => NOW - daysAgo * DAY;

describe('rankTrend', () => {
  it('given no history, then there is no trend', () => {
    expect(rankTrend([], 5, NOW)).toEqual({ direction: 'none' });
  });

  it('given a rank number that got smaller over the window, then it is up by the places gained', () => {
    const history = [
      { rank: 12, recordedAt: at(60) },
      { rank: 9, recordedAt: at(3) },
    ];
    expect(rankTrend(history, 9, NOW)).toEqual({ direction: 'up', places: 3, since: at(TREND_WINDOW_DAYS) });
  });

  it('given a rank number that got larger, then it is down by the places lost', () => {
    const history = [
      { rank: 4, recordedAt: at(40) },
      { rank: 7, recordedAt: at(1) },
    ];
    expect(rankTrend(history, 7, NOW)).toEqual({ direction: 'down', places: 3, since: at(TREND_WINDOW_DAYS) });
  });

  it('given changes before the window only, then the trend inside the window is unchanged', () => {
    const history = [
      { rank: 20, recordedAt: at(90) },
      { rank: 8, recordedAt: at(45) },
    ];
    expect(rankTrend(history, 8, NOW)).toEqual({ direction: 'same', places: 0, since: at(TREND_WINDOW_DAYS) });
  });

  it('given history younger than the window, then the trend is measured from the first recorded rank', () => {
    const history = [
      { rank: 10, recordedAt: at(2) },
      { rank: 6, recordedAt: at(1) },
    ];
    expect(rankTrend(history, 6, NOW)).toEqual({ direction: 'up', places: 4, since: at(2) });
  });

  it('given a single point equal to the current rank, then it is unchanged since that point', () => {
    expect(rankTrend([{ rank: 3, recordedAt: at(1) }], 3, NOW)).toEqual({
      direction: 'same',
      places: 0,
      since: at(1),
    });
  });

  it('given a window of a different length, then it measures from that window', () => {
    const history = [
      { rank: 10, recordedAt: at(10) },
      { rank: 5, recordedAt: at(3) },
    ];
    expect(rankTrend(history, 5, NOW, 2)).toEqual({ direction: 'same', places: 0, since: at(2) });
    expect(rankTrend(history, 5, NOW)).toEqual({ direction: 'up', places: 5, since: at(10) });
  });
});

describe('rankSummary', () => {
  it('given no history, then it holds only the current rank', () => {
    expect(rankSummary([], 4)).toEqual({ current: 4, best: 4, worst: 4, firstRecordedAt: null, changes: 0 });
  });

  it('given history, then best is the smallest rank number and worst the largest, including the current rank', () => {
    const history = [
      { rank: 9, recordedAt: at(20) },
      { rank: 3, recordedAt: at(10) },
      { rank: 5, recordedAt: at(1) },
    ];
    expect(rankSummary(history, 5)).toEqual({
      current: 5,
      best: 3,
      worst: 9,
      firstRecordedAt: at(20),
      changes: 2,
    });
  });
});

describe('rankChart', () => {
  const size = { width: 300, height: 100, padding: { top: 10, right: 10, bottom: 20, left: 30 } };

  it('given history, then the line steps from point to point and runs on to now at the current rank', () => {
    const history = [
      { rank: 4, recordedAt: at(10) },
      { rank: 2, recordedAt: at(5) },
    ];
    const chart = rankChart(history, 2, NOW, size);
    expect(chart.points.map((p) => p.rank)).toEqual([4, 2, 2]);
    expect(chart.points.map((p) => p.recordedAt)).toEqual([at(10), at(5), NOW]);
    // Rank 1 is best, so smaller rank numbers sit higher (smaller y).
    expect(chart.points[1].y).toBeLessThan(chart.points[0].y);
    expect(chart.points[0].x).toBe(30);
    expect(chart.points[2].x).toBe(290);
    expect(chart.path).toBe(
      `M${chart.points[0].x},${chart.points[0].y}H${chart.points[1].x}V${chart.points[1].y}H${chart.points[2].x}`,
    );
  });

  it('given a single point, then the line is flat from it to now and stays inside the plot', () => {
    const chart = rankChart([{ rank: 7, recordedAt: at(1) }], 7, NOW, size);
    expect(chart.points).toHaveLength(2);
    expect(chart.points[0].y).toBe(chart.points[1].y);
    for (const p of chart.points) {
      expect(p.y).toBeGreaterThanOrEqual(10);
      expect(p.y).toBeLessThanOrEqual(80);
    }
    expect(chart.yTicks.map((t) => t.rank)).toContain(7);
  });

  it('given ranks, then the rank axis ticks are whole ranks running from best (top) to worst', () => {
    const history = [
      { rank: 40, recordedAt: at(20) },
      { rank: 12, recordedAt: at(2) },
    ];
    const chart = rankChart(history, 12, NOW, size);
    const ranks = chart.yTicks.map((t) => t.rank);
    expect(ranks.every(Number.isInteger)).toBe(true);
    expect(Math.min(...ranks)).toBeLessThanOrEqual(12);
    expect(Math.max(...ranks)).toBeGreaterThanOrEqual(40);
    const ys = chart.yTicks.map((t) => t.y);
    expect([...ys].sort((a, b) => a - b)).toEqual(ys);
    expect(chart.xTicks.length).toBeGreaterThanOrEqual(2);
    expect(chart.xTicks[0].x).toBe(30);
    expect(chart.xTicks[chart.xTicks.length - 1].x).toBe(290);
  });
});

describe('parseRankHistory', () => {
  it('given a DEVmeter response, then it reads devRank', () => {
    expect(
      parseRankHistory({ ok: true, owner: 'a', history: [{ devRank: 3, score: 1, recordedAt: 5 }] }),
    ).toEqual([{ rank: 3, recordedAt: 5 }]);
  });

  it('given a popularity response, then it reads popularityRank', () => {
    expect(
      parseRankHistory({ ok: true, id: 'x', history: [{ popularityRank: 8, score: 1, stars: 2, recordedAt: 6 }] }),
    ).toEqual([{ rank: 8, recordedAt: 6 }]);
  });

  it('given points out of order or malformed, then it keeps the valid ones oldest first', () => {
    expect(
      parseRankHistory({
        ok: true,
        history: [
          { devRank: 2, recordedAt: 20 },
          { devRank: 'x', recordedAt: 30 },
          { devRank: 0, recordedAt: 31 },
          { devRank: 5, recordedAt: 10 },
        ],
      }),
    ).toEqual([
      { rank: 5, recordedAt: 10 },
      { rank: 2, recordedAt: 20 },
    ]);
  });

  it('given a body that is not a history response, then it throws', () => {
    expect(() => parseRankHistory({ ok: false })).toThrow();
    expect(() => parseRankHistory(null)).toThrow();
  });
});
