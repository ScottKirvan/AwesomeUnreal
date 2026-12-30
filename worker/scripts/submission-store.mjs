import { Buffer } from 'node:buffer';
import { LISTED_STATUSES } from '../../app/src/lib/submittedListings.js';
import { MAX_STATEMENT_BYTES, sqlText } from './catalog-load.mjs';

// autoQA's reads and writes of submissions (cloudflare.md §3, "autoQA"). Every write is
// one guarded UPDATE ... RETURNING, so a claim or a verdict lands once even if two runs
// overlap: SQLite runs each statement atomically.

const LISTED_STATUSES_SQL = LISTED_STATUSES.map((status) => `'${status}'`).join(', ');

// A run that has held a claim this long has stopped: a run's jobs are capped well below it
// (the scanner's job has GitHub's default 6-hour limit). `[Proposed — unconfirmed]`
export const STALE_CLAIM_HOURS = 8;

// D1 documents PRAGMA table_info (https://developers.cloudflare.com/d1/sql-api/sql-statements/).
export const SCHEMA_SQL = 'PRAGMA table_info(submissions)';

/**
 * Whether 0007_submission_autoqa.sql has been applied. A deploy applies migrations after
 * its enrich job reads the listed submissions, and autoQA can run before that deploy.
 * @param {Record<string, unknown>[]} rows the rows of SCHEMA_SQL
 */
export function hasAutoqaColumn(rows) {
  return rows.some((row) => row.name === 'autoqa_json');
}

/** @param {number} runId */
function runIdSql(runId) {
  if (!Number.isSafeInteger(runId) || runId <= 0) throw new Error(`The run id must be a positive whole number, not ${runId}`);
  return String(runId);
}

/**
 * Claims that a stopped run never released are failed, naming the run, so they don't stay
 * in autoqa for good.
 * @param {string} now ISO time
 */
export function sweepSql(now) {
  const cutoff = new Date(Date.parse(now) - STALE_CLAIM_HOURS * 3_600_000).toISOString();
  return (
    `UPDATE submissions SET status = 'autoqa_failed', ` +
    `status_detail = 'autoQA run ' || coalesce(autoqa_run_id, 'unknown') || ' stopped before it finished.', ` +
    `updated_at = ${sqlText(now)} WHERE status = 'autoqa' AND updated_at < ${sqlText(cutoff)} RETURNING id`
  );
}

/**
 * Claims one submission for this run: the oldest received one, or the one named (which may
 * also be one that failed, to retry it).
 * @param {{ runId: number, now: string, submissionId?: string }} options
 */
export function claimSql({ runId, now, submissionId }) {
  const pick = submissionId
    ? `id = ${sqlText(submissionId)} AND status IN ('received', 'autoqa_failed')`
    : `status = 'received' AND id = (SELECT id FROM submissions WHERE status = 'received' ORDER BY created_at, id LIMIT 1)`;
  return (
    `UPDATE submissions SET status = 'autoqa', autoqa_run_id = ${runIdSql(runId)}, status_detail = NULL, ` +
    `updated_at = ${sqlText(now)} WHERE ${pick} ` +
    'RETURNING id, name, name_source, description, subject_url, category'
  );
}

export const WAITING_SQL = "SELECT count(*) AS waiting FROM submissions WHERE status = 'received'";

/** @param {string} id */
export function statusSql(id) {
  return `SELECT status FROM submissions WHERE id = ${sqlText(id)}`;
}

/**
 * @param {Record<string, unknown>} row a row claimSql returned
 * @returns {import('../../app/src/lib/autoqa.js').ClaimedSubmission}
 */
export function claimedSubmission(row) {
  return {
    id: String(row.id),
    name: String(row.name),
    nameSource: String(row.name_source),
    description: String(row.description),
    subjectUrl: String(row.subject_url),
    category: String(row.category),
  };
}

// The largest autoqa_json that still fits D1's statement limit as a hex literal, with
// room for the rest of the UPDATE.
export const MAX_AUTOQA_JSON_BYTES = Math.floor((MAX_STATEMENT_BYTES - 4_000) / 2);

/**
 * autoqa_json for the record, made smaller when it would not fit: first without the
 * findings' evidence, then without the findings (the bucket scores stay).
 * @param {import('../../app/src/lib/submittedListings.js').AutoqaRecord} record
 */
export function autoqaJson(record) {
  const fits = (/** @type {string} */ text) => Buffer.byteLength(text, 'utf8') <= MAX_AUTOQA_JSON_BYTES;
  const full = JSON.stringify(record);
  if (fits(full) || !record.codeReview) {
    if (!fits(full)) throw new Error(`autoQA's outcome is ${Buffer.byteLength(full)} bytes, over ${MAX_AUTOQA_JSON_BYTES}`);
    return full;
  }
  const review = record.codeReview;
  const noEvidence = JSON.stringify({
    ...record,
    codeReview: { ...review, buckets: review.buckets.map((b) => ({ ...b, findings: b.findings.map(({ evidence: _e, ...f }) => f) })) },
  });
  if (fits(noEvidence)) return noEvidence;
  const scoresOnly = JSON.stringify({ ...record, codeReview: { ...review, buckets: review.buckets.map((b) => ({ ...b, findings: [] })) } });
  if (fits(scoresOnly)) return scoresOnly;
  throw new Error(`autoQA's outcome is ${Buffer.byteLength(scoresOnly)} bytes even without findings, over ${MAX_AUTOQA_JSON_BYTES}`);
}

/**
 * Records the verdict, only while this run still holds the claim.
 * @param {{ id: string, runId: number, now: string, decision: import('../../app/src/lib/autoqa.js').AutoqaDecision }} options
 */
export function finishSql({ id, runId, now, decision }) {
  const nullable = (/** @type {string | null} */ value) => (value === null ? 'NULL' : sqlText(value));
  return (
    `UPDATE submissions SET status = ${sqlText(decision.status)}, status_detail = ${nullable(decision.detail)}, ` +
    `resource_id = ${nullable(decision.resourceId)}, autoqa_json = ${sqlText(autoqaJson(decision.record))}, ` +
    `updated_at = ${sqlText(now)} WHERE id = ${sqlText(id)} AND status = 'autoqa' AND autoqa_run_id = ${runIdSql(runId)} ` +
    'RETURNING id, status'
  );
}

// What the deploy's enrichment merges (app/src/lib/submittedListings.ts).
export const LISTED_SQL =
  'SELECT s.id, s.name, s.description, s.subject_url, s.category, s.status, s.resource_id, s.autoqa_json, ' +
  's.submitter_did, ' +
  "COALESCE(NULLIF(a.handle, ''), (SELECT os.handle FROM oauth_sessions os WHERE os.did = s.submitter_did ORDER BY os.updated_at DESC LIMIT 1)) AS submitter_handle, " +
  "json_extract(p.profile_json, '$.displayName') AS submitter_display_name " +
  'FROM submissions s ' +
  'LEFT JOIN accounts a ON a.did = s.submitter_did ' +
  'LEFT JOIN profiles p ON p.author_did = s.submitter_did ' +
  `WHERE s.resource_id IS NOT NULL AND s.status IN (${LISTED_STATUSES_SQL}) ORDER BY s.created_at, s.id`;

/**
 * @param {Record<string, unknown>[]} rows the rows of LISTED_SQL
 * @returns {import('../../app/src/lib/submittedListings.js').ListedSubmission[]}
 */
export function listedSubmissions(rows) {
  return rows.map((row) => {
    const did = typeof row.submitter_did === 'string' && row.submitter_did.trim() ? row.submitter_did.trim() : null;
    const handle = typeof row.submitter_handle === 'string' && row.submitter_handle.trim() ? row.submitter_handle.trim() : null;
    const displayName =
      typeof row.submitter_display_name === 'string' && row.submitter_display_name.trim()
        ? row.submitter_display_name.trim()
        : null;
    return {
      id: String(row.id),
      name: String(row.name),
      description: String(row.description),
      subjectUrl: String(row.subject_url),
      category: String(row.category),
      status: String(row.status),
      resourceId: String(row.resource_id),
      autoqa: typeof row.autoqa_json === 'string' ? JSON.parse(row.autoqa_json) : null,
      ...(did
        ? {
            submittedBy: {
              did,
              ...(handle ? { handle } : {}),
              ...(displayName ? { displayName } : {}),
            },
          }
        : {}),
    };
  });
}

// The blacklist (the author's decision): every submission an editor rejected, its reason,
// and the upstream its own autoQA run recorded, if any. has_repository tells a run that
// recorded no upstream (null) from one that recorded nothing.
export const REJECTIONS_SQL =
  "SELECT id, subject_url, status_detail, autoqa_json ->> '$.outcome.repository.forkParent' AS fork_parent, " +
  "json_type(autoqa_json, '$.outcome.repository') IS NOT NULL AS has_repository " +
  "FROM submissions WHERE status = 'unpublished' ORDER BY created_at, id";

// The catalog's listings, for the fork rules, the category's slug and the duplicate check.
export const LISTINGS_SQL =
  "SELECT id, subject_url, category, category_slug, category_group, category_group_slug, is_fork, is_archived, record_json ->> '$.forkParent' AS fork_parent " +
  "FROM resources WHERE curation_status IS NOT 'rejected' ORDER BY catalog_order";
