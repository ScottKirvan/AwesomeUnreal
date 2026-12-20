import type { CatalogResource } from './types.js';

export interface SliceOptions {
  slices: number;
  now: Date;
}

// Safety net for skipped or cancelled scheduled runs: the slice alone would leave the
// backlog behind, so anything this stale is refreshed regardless of the slice size.
const OVERDUE_MS = 24 * 60 * 60 * 1000;

// Returns the subjectUrls of the cached resources this run should refresh: the
// ceil(githubEntryCount / slices) refreshed longest ago, plus any overdue ones.
// `cached` must be in README order, which breaks ties between equally stale entries.
export function pickStalest(
  cached: CatalogResource[],
  githubEntryCount: number,
  { slices, now }: SliceOptions,
): Set<string> {
  const sliceSize = Math.ceil(githubEntryCount / slices);
  const refreshedAt = (r: CatalogResource) => {
    const t = Date.parse(r.updatedAt);
    return Number.isNaN(t) ? Number.NEGATIVE_INFINITY : t;
  };

  const stalestFirst = cached
    .map((resource, readmeIndex) => ({ resource, readmeIndex, at: refreshedAt(resource) }))
    .sort((a, b) => a.at - b.at || a.readmeIndex - b.readmeIndex);

  const picked = new Set<string>();
  stalestFirst.forEach(({ resource, at }, rank) => {
    if (rank < sliceSize || now.getTime() - at >= OVERDUE_MS) picked.add(resource.subjectUrl);
  });
  return picked;
}

export function slicesPerDayFromCron(cron: string): number {
  const fields = cron.trim().split(/\s+/);
  if (fields.length !== 5) {
    throw new Error(`Unsupported cron "${cron}": expected 5 fields`);
  }
  const [minute, hour, dayOfMonth, month, dayOfWeek] = fields;
  if (!/^\d+$/.test(minute) || Number(minute) > 59) {
    throw new Error(`Unsupported cron "${cron}": the minute must be a single value (at most one run an hour)`);
  }
  if (dayOfMonth !== '*' || month !== '*' || dayOfWeek !== '*') {
    throw new Error(`Unsupported cron "${cron}": the schedule must run every day`);
  }
  return expandHours(hour, cron).size;
}

function expandHours(field: string, cron: string): Set<number> {
  const invalid = () => new Error(`Unsupported cron "${cron}": invalid hour field "${field}"`);
  const toHour = (s: string) => {
    if (!/^\d+$/.test(s) || Number(s) > 23) throw invalid();
    return Number(s);
  };

  const hours = new Set<number>();
  for (const part of field.split(',')) {
    const [range, stepText, extra] = part.split('/');
    if (extra !== undefined) throw invalid();
    const step = stepText === undefined ? 1 : Number(stepText);
    if (!Number.isInteger(step) || step < 1 || (stepText !== undefined && !/^\d+$/.test(stepText))) {
      throw invalid();
    }

    let start: number;
    let end: number;
    if (range === '*') {
      [start, end] = [0, 23];
    } else if (range.includes('-')) {
      const [from, to] = range.split('-');
      [start, end] = [toHour(from), toHour(to)];
      if (start > end) throw invalid();
    } else {
      start = toHour(range);
      end = stepText === undefined ? start : 23;
    }
    for (let h = start; h <= end; h += step) hours.add(h);
  }
  return hours;
}

export function resolveSlices(options: { slices?: string; schedule?: string }): number {
  if (options.slices !== undefined) {
    if (!/^\d+$/.test(options.slices) || Number(options.slices) < 1) {
      throw new Error(`--slices must be a positive whole number, got "${options.slices}"`);
    }
    return Number(options.slices);
  }
  if (options.schedule) {
    return slicesPerDayFromCron(options.schedule);
  }
  throw new Error('--mode slice needs --slices <n>, --schedule "<cron>" or --schedule-file <workflow.yml>');
}
