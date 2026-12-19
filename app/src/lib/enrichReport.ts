import type { EnrichFailure } from './githubEnricher.js';
import type { EnrichmentFailureReason } from './types.js';

export interface EnrichFailureRecord {
  id: string;
  subjectUrl: string;
  failure: EnrichFailure;
  keptLastGoodData: boolean;
}

const ANNOTATION_TITLES: Record<EnrichmentFailureReason, string> = {
  rate_limited: 'GitHub rate limit hit',
  not_found: 'GitHub repos not found',
  error: 'GitHub enrichment errors',
};

const ANNOTATION_MESSAGES: Record<EnrichmentFailureReason, (count: number) => string> = {
  rate_limited: (n) =>
    `GitHub API rate limit hit for ${n} entr${n === 1 ? 'y' : 'ies'}; they will be retried on the next run.`,
  not_found: (n) => `${n} GitHub repo${n === 1 ? '' : 's'} returned not found.`,
  error: (n) =>
    `${n} entr${n === 1 ? 'y' : 'ies'} failed to enrich with an HTTP or network error; they will be retried on the next run.`,
};

function describeHttp(failure: EnrichFailure): string {
  return failure.httpStatus === null ? 'no HTTP response' : `HTTP ${failure.httpStatus}`;
}

function describeKept(r: EnrichFailureRecord): string | null {
  if (!r.keptLastGoodData) return null;
  return r.failure.stage === 'funding' ? 'funding links only' : 'all';
}

function countByReason(records: EnrichFailureRecord[]): Map<EnrichmentFailureReason, number> {
  const counts = new Map<EnrichmentFailureReason, number>();
  for (const r of records) {
    counts.set(r.failure.reason, (counts.get(r.failure.reason) ?? 0) + 1);
  }
  return counts;
}

// One annotation per reason: GitHub Actions only displays a handful of annotations per step.
export function formatEnrichFailureLog(records: EnrichFailureRecord[]): string[] {
  if (records.length === 0) return [];

  const lines = [`Enrichment failed for ${records.length} entr${records.length === 1 ? 'y' : 'ies'}:`];
  for (const r of records) {
    const keptScope = describeKept(r);
    let kept = '';
    if (keptScope === 'all') kept = '; kept last good data';
    else if (keptScope) kept = '; kept fresh data and last good funding links';
    lines.push(
      `  [${r.failure.reason}] ${r.id} (${r.subjectUrl}): ${describeHttp(r.failure)} from ${r.failure.url}: ${r.failure.detail}${kept}`,
    );
  }
  for (const [reason, count] of countByReason(records)) {
    lines.push(`::warning title=${ANNOTATION_TITLES[reason]}::${ANNOTATION_MESSAGES[reason](count)}`);
  }
  return lines;
}

function escapeTableCell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

export function formatEnrichStepSummary(records: EnrichFailureRecord[]): string {
  if (records.length === 0) return '';

  const rows = records.map(
    (r) =>
      `| ${escapeTableCell(r.id)} | ${r.failure.reason} | ${describeHttp(r.failure)} | ${escapeTableCell(r.failure.url)} | ${describeKept(r) ?? 'no'} | ${escapeTableCell(r.failure.detail)} |`,
  );
  return [
    `### Catalog enrichment: ${records.length} failed entr${records.length === 1 ? 'y' : 'ies'}`,
    '',
    '| Entry | Reason | Response | URL | Kept last good data | Detail |',
    '| --- | --- | --- | --- | --- | --- |',
    ...rows,
    '',
  ].join('\n');
}
