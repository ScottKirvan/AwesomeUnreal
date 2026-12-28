import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  decideAutoqa,
  forkDiverges,
  forkParentOf,
  needsDivergenceCheck,
  pass1Rules,
} from '../../app/src/lib/autoqa.js';
import { enrichEntry } from '../../app/src/lib/githubEnricher.js';
import { subjectKey } from '../../app/src/lib/subjectUrl.js';
import { submittedEntry } from '../../app/src/lib/submittedListings.js';
import { makeResourceId, parseGitHubRepo } from '../../app/src/lib/url.js';
import {
  LISTED_SQL,
  LISTINGS_SQL,
  REJECTIONS_SQL,
  SCHEMA_SQL,
  WAITING_SQL,
  claimSql,
  claimedSubmission,
  finishSql,
  hasAutoqaColumn,
  listedSubmissions,
  statusSql,
  sweepSql,
} from './submission-store.mjs';
import { d1Query } from './wrangler-d1.mjs';

// autoQA's steps (cloudflare.md §3, "autoQA"), run by .github/workflows/autoqa.yml, and the
// deploy's read of the listed submissions. Each step takes a `query` that runs one SQL
// statement and returns each statement's rows, so the tests can run them on a D1 binding.

/** @typedef {(sql: string) => Promise<Record<string, unknown>[][]>} Query */
/** @typedef {import('../../app/src/lib/autoqa.js').ClaimedSubmission} ClaimedSubmission */

export const MIGRATION_PENDING =
  'submissions has no autoqa_json column yet: 0007_submission_autoqa.sql is applied by the next deploy.';

/**
 * Fails stale claims, then claims one submission for this run.
 * @param {{ query: Query, runId: number, now: string, submissionId?: string }} options
 * @returns {Promise<{ submission: ClaimedSubmission | null, waiting: number, swept: string[], notice?: string }>}
 */
export async function claim({ query, runId, now, submissionId }) {
  const [schema] = await query(SCHEMA_SQL);
  if (!hasAutoqaColumn(schema)) return { submission: null, waiting: 0, swept: [], notice: MIGRATION_PENDING };
  const [swept] = await query(sweepSql(now));
  const [claimed] = await query(claimSql({ runId, now, submissionId }));
  if (submissionId && claimed.length === 0) {
    const [rows] = await query(statusSql(submissionId));
    throw new Error(
      rows.length === 0
        ? `There is no submission ${submissionId}.`
        : `Submission ${submissionId} is ${rows[0].status}; only a received or autoqa_failed one can be run.`,
    );
  }
  const [[waiting]] = await query(WAITING_SQL);
  return {
    submission: claimed.length > 0 ? claimedSubmission(claimed[0]) : null,
    waiting: Number(waiting?.waiting ?? 0),
    swept: swept.map((row) => String(row.id)),
  };
}

/**
 * Pass 1: the listing's record from the app's own enricher, and the fork rules.
 * @param {{ query: Query, submission: ClaimedSubmission, now: string, token?: string, fetchFn?: typeof fetch }} options
 * @returns {Promise<import('../../app/src/lib/autoqa.js').Pass1Result>}
 */
export async function pass1({ query, submission, now, token, fetchFn }) {
  const [rows] = await query(LISTINGS_SQL);
  /** @type {import('../../app/src/lib/autoqa.js').ListingSnapshot[]} */
  const listings = rows.map((row) => ({
    id: String(row.id),
    subjectUrl: String(row.subject_url),
    isFork: Boolean(row.is_fork),
    isArchived: Boolean(row.is_archived),
    forkParent: typeof row.fork_parent === 'string' ? row.fork_parent : null,
  }));
  const existing = rows.find((row) => subjectKey(String(row.subject_url)) === subjectKey(submission.subjectUrl));
  const category = rows.find((row) => row.category === submission.category);
  const entry = submittedEntry(
    {
      ...submission,
      resourceId: existing ? String(existing.id) : makeResourceId(submission.subjectUrl, submission.name),
      autoqa: null,
    },
    category
      ? {
          categorySlug: String(category.category_slug),
          ...(typeof category.category_group === 'string'
            ? { categoryGroup: category.category_group, categoryGroupSlug: String(category.category_group_slug) }
            : {}),
        }
      : undefined,
  );
  const { resource, failure } = await enrichEntry(entry, { token, fetchFn, now });
  const github = resource.sourceType === 'github' && resource.githubOwner && resource.githubRepo;
  const parentDiverges =
    !failure && github && needsDivergenceCheck(resource, listings)
      ? await forkDiverges(String(resource.githubOwner), String(resource.githubRepo), { token, fetchFn })
      : null;
  const rules = failure ? [] : pass1Rules(resource, listings, { now: new Date(now), parentDiverges });
  const rejections = await rejectedSubmissions({ query, token, fetchFn });
  if (existing) {
    rules.unshift({
      rule: 'already-listed',
      outcome: 'allow',
      detail: `The catalog already lists it as ${existing.id}, so it publishes under that id.`,
    });
  }
  return {
    record: resource,
    failure,
    rules,
    existingListingId: existing ? String(existing.id) : null,
    scanUrl: !failure && github ? `https://github.com/${resource.githubOwner}/${resource.githubRepo}` : null,
    rejections,
  };
}

/**
 * The blacklist, each rejection with its upstream: as its own autoQA run recorded it, or,
 * for one autoQA never vetted, as GitHub says now.
 * @param {{ query: Query, token?: string, fetchFn?: typeof fetch }} options
 * @returns {Promise<import('../../app/src/lib/autoqa.js').RejectedSubmission[]>}
 */
export async function rejectedSubmissions({ query, token, fetchFn }) {
  const [rows] = await query(REJECTIONS_SQL);
  return Promise.all(
    rows.map(async (row) => {
      const subjectUrl = String(row.subject_url);
      const gh = parseGitHubRepo(subjectUrl);
      const forkParent = !gh
        ? null
        : row.has_repository
          ? (typeof row.fork_parent === 'string' ? row.fork_parent : null)
          : await forkParentOf(gh.owner, gh.repo, { token, fetchFn });
      return {
        id: String(row.id),
        subjectUrl,
        reason: typeof row.status_detail === 'string' ? row.status_detail : null,
        forkParent,
      };
    }),
  );
}

/**
 * Pass 2's verdict, recorded on the submission while this run still holds its claim.
 * @param {{ query: Query } & import('../../app/src/lib/autoqa.js').DecisionInput} options
 */
export async function finish({ query, ...input }) {
  const decision = decideAutoqa(input);
  const [rows] = await query(finishSql({ id: input.claim.id, runId: input.runId, now: input.now, decision }));
  if (rows.length !== 1) {
    throw new Error(`Run ${input.runId} no longer holds submission ${input.claim.id}, so its verdict (${decision.status}) was not recorded.`);
  }
  return decision;
}

/**
 * The submissions the deploy's enrichment lists.
 * @param {{ query: Query }} options
 */
export async function listed({ query }) {
  const [schema] = await query(SCHEMA_SQL);
  if (!hasAutoqaColumn(schema)) return { submissions: [], notice: MIGRATION_PENDING };
  const [rows] = await query(LISTED_SQL);
  return { submissions: listedSubmissions(rows) };
}

const USAGE =
  'Usage: tsx scripts/autoqa.mjs (claim | pass1 | finish | listed) (--local [--persist-to <dir>] | --remote) ' +
  '[--env <wrangler environment>] [--database <name-or-binding>] --out <file> [--github-output <file>] ...';

/** @param {string[]} argv */
export function parseAutoqaArgs(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      local: { type: 'boolean', default: false },
      remote: { type: 'boolean', default: false },
      'persist-to': { type: 'string' },
      env: { type: 'string' },
      database: { type: 'string', default: 'DB' },
      out: { type: 'string' },
      'github-output': { type: 'string' },
      'run-id': { type: 'string' },
      submission: { type: 'string' },
      claim: { type: 'string' },
      pass1: { type: 'string' },
      review: { type: 'string' },
      'scan-result': { type: 'string', default: '' },
      'commit-sha': { type: 'string', default: '' },
      branch: { type: 'string', default: '' },
    },
    strict: true,
  });
  const [command, ...rest] = positionals;
  if (!['claim', 'pass1', 'finish', 'listed'].includes(command ?? '') || rest.length > 0) throw new Error(USAGE);
  if (values.local === values.remote) throw new Error(`Pass exactly one of --local or --remote.\n${USAGE}`);
  if (!values.out) throw new Error(`--out is required.\n${USAGE}`);
  const needsRun = command === 'claim' || command === 'finish';
  const runId = Number(values['run-id']);
  if (needsRun && !(Number.isSafeInteger(runId) && runId > 0)) throw new Error(`--run-id must be the GitHub Actions run id.\n${USAGE}`);
  if ((command === 'pass1' || command === 'finish') && !values.claim) throw new Error(`--claim is required.\n${USAGE}`);
  return { command, values, runId };
}

/** @param {string} file */
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
/** @param {string | undefined} file */
const readJsonIfPresent = (file) => (file && existsSync(file) ? readJson(file) : null);

/**
 * Appends step outputs to $GITHUB_OUTPUT, one key=value line each. Every key and value is
 * checked before anything is written, so a line break can't add outputs of its own and a
 * refused call leaves the file as it was.
 * @param {string | undefined} file
 * @param {Record<string, string>} outputs
 */
export function writeOutputs(file, outputs) {
  if (!file) return;
  const entries = Object.entries(outputs);
  for (const [key, value] of entries) {
    if (!/^[A-Za-z_][A-Za-z0-9_-]*$/.test(key)) throw new Error(`${JSON.stringify(key)} is not a valid output name`);
    if (/[\r\n]/.test(value)) {
      throw new Error(`The ${key} output must be one line: it holds a line break, which would add outputs of its own`);
    }
  }
  appendFileSync(file, entries.map(([key, value]) => `${key}=${value}\n`).join(''));
}

/** @param {string[]} argv */
export async function main(argv, { now = new Date().toISOString(), token = process.env.GITHUB_TOKEN || undefined } = {}) {
  const { command, values, runId } = parseAutoqaArgs(argv);
  const query = d1Query({ remote: values.remote, persistTo: values['persist-to'], env: values.env, database: values.database });
  const out = /** @type {string} */ (values.out);
  mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  const githubOutput = values['github-output'];

  if (command === 'claim') {
    const result = await claim({ query, runId, now, submissionId: values.submission || undefined });
    writeFileSync(out, JSON.stringify(result, null, 2));
    if (result.notice) console.log(`::notice title=autoQA::${result.notice}`);
    for (const id of result.swept) console.log(`::warning title=autoQA::Submission ${id} was left by a stopped run and is now autoqa_failed.`);
    console.log(result.submission ? `Claimed submission ${result.submission.id} (${result.submission.subjectUrl}); ${result.waiting} more waiting.` : 'No submission is waiting.');
    writeOutputs(githubOutput, { submission_id: result.submission?.id ?? '', waiting: String(result.waiting) });
    return;
  }
  if (command === 'listed') {
    const result = await listed({ query });
    writeFileSync(out, JSON.stringify(result, null, 2));
    if (result.notice) console.log(`::notice title=Listed submissions::${result.notice}`);
    console.log(`${result.submissions.length} listed submission(s).`);
    return;
  }
  const submission = /** @type {ClaimedSubmission} */ (readJson(/** @type {string} */ (values.claim)).submission);
  if (!submission) throw new Error('The claim holds no submission');
  if (command === 'pass1') {
    const result = await pass1({ query, submission, now, token });
    writeFileSync(out, JSON.stringify(result, null, 2));
    console.log(`Pass 1 for ${submission.id}: ${result.failure ? `enrichment ${result.failure.reason}` : `${result.rules.length} rule(s) applied`}.`);
    writeOutputs(githubOutput, { scan_url: result.scanUrl ?? '' });
    return;
  }
  const decision = await finish({
    query,
    runId,
    now,
    claim: submission,
    pass1: readJsonIfPresent(values.pass1),
    scanResult: values['scan-result'] ?? '',
    review: readJsonIfPresent(values.review),
    commitSha: values['commit-sha'] || undefined,
    branch: values.branch || undefined,
  });
  writeFileSync(out, JSON.stringify(decision, null, 2));
  console.log(`Submission ${submission.id} is ${decision.status}${decision.detail ? `: ${decision.detail}` : '.'}`);
  writeOutputs(githubOutput, { status: decision.status, resource_id: decision.resourceId ?? '' });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
