import type { EnrichFailure, FetchLike } from './githubEnricher.js';
import type { AutoqaRecord } from './submittedListings.js';
import { subjectKey } from './subjectUrl.js';
import type {
  AutoqaBlacklist,
  AutoqaBlacklistMatch,
  AutoqaBlacklistRelation,
  AutoqaOutcome,
  AutoqaRuleResult,
  AutoqaSafety,
  CatalogResource,
  CodeReviewReport,
} from './types.js';
import { makeResourceId, parseGitHubRepo } from './url.js';

// autoQA, as notes/dev/au_vetting.md steps 2 and 4 describe it. The thresholds and how
// each rule's outcome is decided are `[Proposed — unconfirmed]`.

// A repository with no push for this long counts as abandoned (au_vetting.md rule 4).
export const ABANDONED_AFTER_YEARS = 3;

// The blacklist is the submissions table: an editor's rejection is a submission with status
// 'unpublished' and the reason in status_detail (the author's decision; au_vetting.md step 6).
export const BLACKLIST_SOURCE = "submissions with status 'unpublished' (an editor's rejection, its reason in status_detail)";

export const BLACKLIST_NOT_CHECKED = 'Pass 1 did not finish, so the blacklist was not checked.';

/** A submission an editor rejected, with what pass 1 knows of its repository. */
export interface RejectedSubmission {
  id: string;
  subjectUrl: string;
  reason: string | null;
  // Its upstream as "owner/repo", null when it isn't a fork (or isn't on GitHub), and
  // undefined when that couldn't be read.
  forkParent: string | null | undefined;
}

/** A submission as the claim returns it. */
export interface ClaimedSubmission {
  id: string;
  name: string;
  nameSource: string;
  description: string;
  subjectUrl: string;
  category: string;
}

/** A catalog listing, as much of it as the fork rules read. */
export interface ListingSnapshot {
  id: string;
  subjectUrl: string;
  isFork: boolean;
  isArchived: boolean;
  forkParent: string | null;
}

export interface Pass1Result {
  record: CatalogResource;
  failure: EnrichFailure | null;
  rules: AutoqaRuleResult[];
  // A listing that already has the submission's subject URL (the README gained it since
  // intake); the submission publishes under its id, so nothing moves.
  existingListingId: string | null;
  // The repository the code review scans, or null when there is nothing to scan.
  scanUrl: string | null;
  // Every rejected submission, for pass 2's blacklist check.
  rejections: RejectedSubmission[];
}

function repoKeyOf(subjectUrl: string): string | null {
  const gh = parseGitHubRepo(subjectUrl);
  return gh ? repoKey(gh.owner, gh.repo) : null;
}

/**
 * The rejections that bar this submission (au_vetting.md step 4): one for the same
 * repository, compared by subject key as duplicates are, one for the repository it forks,
 * and one for a fork of it.
 */
export function blacklistMatches(
  subjectUrl: string,
  record: Pick<CatalogResource, 'isFork' | 'forkParent'> | null,
  rejections: RejectedSubmission[],
): AutoqaBlacklistMatch[] {
  const own = subjectKey(subjectUrl);
  const ownRepo = repoKeyOf(subjectUrl);
  const parent = record?.isFork && record.forkParent ? record.forkParent.toLowerCase() : null;
  return rejections.flatMap((rejection): AutoqaBlacklistMatch[] => {
    const match = (relation: AutoqaBlacklistRelation) => [
      { submissionId: rejection.id, subjectUrl: rejection.subjectUrl, relation, reason: rejection.reason },
    ];
    if (subjectKey(rejection.subjectUrl) === own) return match('same');
    if (parent && repoKeyOf(rejection.subjectUrl) === parent) return match('fork-of-rejected');
    if (ownRepo && rejection.forkParent?.toLowerCase() === ownRepo) return match('upstream-of-rejected');
    return [];
  });
}

const RELATION_TEXT: Record<AutoqaBlacklistRelation, string> = {
  same: 'this resource',
  'fork-of-rejected': 'the repository this forks',
  'upstream-of-rejected': 'a fork of this repository',
};

function rejectionHold(match: AutoqaBlacklistMatch): string {
  const reason = (match.reason?.trim() || 'no reason was recorded').replace(/\.?$/, '.');
  return `An editor rejected ${RELATION_TEXT[match.relation]} (submission ${match.submissionId}, ${match.subjectUrl}): ${reason}`;
}

/** A repository's upstream, from GitHub: null when it isn't a fork, undefined when unknown. */
export async function forkParentOf(
  owner: string,
  repo: string,
  options: { token?: string; fetchFn?: FetchLike } = {},
): Promise<string | null | undefined> {
  const fetchFn = options.fetchFn ?? fetch;
  try {
    const res = await fetchFn(`https://api.github.com/repos/${owner}/${repo}`, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'AwesomeUnreal-autoQA',
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      },
    });
    if (!res.ok) return undefined;
    const data = (await res.json()) as { fork?: boolean; parent?: { full_name?: string } };
    if (!data.fork) return null;
    return data.parent?.full_name ?? undefined;
  } catch {
    return undefined;
  }
}

const repoKey = (owner: string, repo: string) => `${owner}/${repo}`.toLowerCase();

function listingRepoKey(listing: ListingSnapshot): string | null {
  const gh = parseGitHubRepo(listing.subjectUrl);
  return gh ? repoKey(gh.owner, gh.repo) : null;
}

/** The fork's listed parent, when it is a fork of a catalog listing. */
export function listedParent(record: CatalogResource, listings: ListingSnapshot[]): ListingSnapshot | null {
  if (!record.isFork || !record.forkParent) return null;
  const parent = record.forkParent.toLowerCase();
  return listings.find((l) => listingRepoKey(l) === parent) ?? null;
}

/** Whether the divergence check (GitHub's compare API) is needed: a fork of an archived listing. */
export function needsDivergenceCheck(record: CatalogResource, listings: ListingSnapshot[]): boolean {
  return listedParent(record, listings)?.isArchived === true;
}

/**
 * Pass 1's rules that need no human (au_vetting.md step 2). A hold names who must act:
 * an editor, or a petition. `parentDiverges` is whether the fork has commits its archived
 * listed parent lacks, or null when unknown.
 */
export function pass1Rules(
  record: CatalogResource,
  listings: ListingSnapshot[],
  context: { now: Date; parentDiverges: boolean | null },
): AutoqaRuleResult[] {
  if (record.sourceType !== 'github' || !record.githubOwner || !record.githubRepo) return [];
  const rules: AutoqaRuleResult[] = [];
  const own = repoKey(record.githubOwner, record.githubRepo);

  if (record.isFork) {
    const parent = listedParent(record, listings);
    if (!parent) {
      rules.push({
        rule: 'fork-parent-not-listed',
        outcome: 'allow',
        detail: `A fork of ${record.forkParent ?? 'an unknown repository'}, which the catalog doesn't list.`,
      });
    } else if (parent.isArchived && context.parentDiverges === true) {
      rules.push({
        rule: 'fork-of-archived-listed',
        outcome: 'allow',
        needs: 'editor',
        detail: `A fork that diverges from ${parent.id}, an archived listing it may replace; replacing that listing needs an editor.`,
      });
    } else {
      const why = !parent.isArchived
        ? 'which is not archived'
        : context.parentDiverges === false
          ? 'which is archived, but the fork has no commits of its own'
          : 'which is archived, but whether the fork diverges could not be read';
      rules.push({
        rule: 'fork-of-listed',
        outcome: 'hold',
        needs: 'editor',
        detail: `A fork of ${parent.id}, ${why}.`,
      });
    }
  }

  const downstream = listings.filter((l) => l.isFork && l.forkParent?.toLowerCase() === own).map((l) => l.id);
  if (downstream.length > 0) {
    rules.push({
      rule: 'upstream-of-listed-fork',
      outcome: 'allow',
      needs: 'editor',
      detail: `The upstream of the listed fork ${downstream.join(', ')}, which it replaces; removing the fork's listing needs an editor and the Data Fork.`,
    });
  }

  const licenseSignals = (record.reviewSignals ?? []).filter((s) => s.code === 'royalty-eula' || s.code === 'custom-license');
  if (record.license === null || licenseSignals.length > 0) {
    rules.push({
      rule: 'questionable-license',
      outcome: 'hold',
      needs: 'petition',
      detail:
        licenseSignals.length > 0
          ? `Its terms look custom: ${licenseSignals.map((s) => s.label).join(', ')}. An editor should check its license file.`
          : 'GitHub reports no open-source license.',
    });
  }

  const pushed = record.lastPushedAt ? Date.parse(record.lastPushedAt) : Number.NaN;
  const cutoff = new Date(context.now);
  cutoff.setUTCFullYear(cutoff.getUTCFullYear() - ABANDONED_AFTER_YEARS);
  if (record.isArchived || (Number.isFinite(pushed) && pushed < cutoff.getTime())) {
    rules.push({
      rule: 'abandoned',
      outcome: 'hold',
      needs: 'petition',
      detail: record.isArchived
        ? 'The repository is archived.'
        : `No push since ${record.lastPushedAt?.slice(0, 10)}, over ${ABANDONED_AFTER_YEARS} years ago.`,
    });
  }
  return rules;
}

/**
 * Whether a fork has commits its parent's default branch lacks, from GitHub's compare API
 * (https://docs.github.com/en/rest/commits/commits#compare-two-commits, basehead
 * USERNAME:BASE...USERNAME:HEAD). Null when GitHub can't say.
 */
export async function forkDiverges(
  owner: string,
  repo: string,
  options: { token?: string; fetchFn?: FetchLike } = {},
): Promise<boolean | null> {
  const fetchFn = options.fetchFn ?? fetch;
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'AwesomeUnreal-autoQA',
    ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
  };
  try {
    const repoRes = await fetchFn(`https://api.github.com/repos/${owner}/${repo}`, { headers });
    if (!repoRes.ok) return null;
    const data = (await repoRes.json()) as {
      default_branch?: string;
      parent?: { full_name?: string; default_branch?: string; owner?: { login?: string } };
    };
    const parentName = data.parent?.full_name;
    const parentOwner = data.parent?.owner?.login;
    if (!data.default_branch || !parentName || !parentOwner || !data.parent?.default_branch) return null;
    const basehead = `${parentOwner}:${data.parent.default_branch}...${owner}:${data.default_branch}`;
    const compareRes = await fetchFn(
      `https://api.github.com/repos/${parentName}/compare/${encodeURIComponent(basehead)}`,
      { headers },
    );
    if (!compareRes.ok) return null;
    const compare = (await compareRes.json()) as { ahead_by?: unknown };
    return typeof compare.ahead_by === 'number' ? compare.ahead_by > 0 : null;
  } catch {
    return null;
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The scanner's report, if it is a full report with a Safety bucket. */
export function validCodeReview(report: unknown): CodeReviewReport | null {
  if (!isObject(report) || report.scope !== 'full' || !Array.isArray(report.buckets)) return null;
  const safety = report.buckets.find((b) => isObject(b) && b.id === 'safety');
  if (!isObject(safety) || !Array.isArray(safety.findings)) return null;
  return report as unknown as CodeReviewReport;
}

/**
 * The report as it may be shown publicly: a secret's location is restricted, as
 * code-review.yml does before it saves a review.
 */
export function redactCodeReview(report: CodeReviewReport): CodeReviewReport {
  const copy = structuredClone(report);
  for (const bucket of copy.buckets) {
    for (const finding of bucket.findings) {
      if (finding.rule === 'gitleaks-secrets' && finding.severity === 'fail') {
        delete finding.evidence;
        finding.message =
          'Potential secret or webhook detected (details restricted to admins, editors, and repo owner).';
      }
    }
  }
  return copy;
}

/** Unsafe when any Safety check fails outright. `[Proposed — unconfirmed]` */
export function safetyOf(report: CodeReviewReport, scan: { commitSha?: string; branch?: string }): AutoqaSafety {
  const safety = report.buckets.find((b) => b.id === 'safety');
  const failedChecks = (safety?.findings ?? []).filter((f) => f.severity === 'fail').map((f) => f.rule);
  return {
    verdict: failedChecks.length > 0 ? 'unsafe' : 'safe',
    failedChecks,
    ...(typeof report.overallScore === 'number' ? { overallScore: report.overallScore } : {}),
    ...(scan.commitSha ? { commitSha: scan.commitSha } : {}),
    ...(scan.branch && scan.branch !== 'HEAD' ? { branch: scan.branch } : {}),
  };
}

export type AutoqaStatus = 'published' | 'held' | 'autoqa_failed';

export interface AutoqaDecision {
  status: AutoqaStatus;
  detail: string | null;
  resourceId: string | null;
  record: AutoqaRecord;
}

export interface DecisionInput {
  runId: number;
  now: string;
  claim: ClaimedSubmission;
  pass1: Pass1Result | null;
  // The scan job's result (needs.scan.result) and what it produced.
  scanResult: string;
  review: unknown;
  commitSha?: string;
  branch?: string;
}

/**
 * Pass 2's verdict over pass 1's findings (au_vetting.md step 4): published when safe and
 * nothing holds it, held with the reasons otherwise, and autoqa_failed when a pass could
 * not finish. A URL that isn't a GitHub repository has no code to scan, so it is held for
 * an editor (the author's decision). A match in the blacklist holds it too, naming the
 * rejection and its reason (the author's decision on where the blacklist is).
 * `[Proposed — unconfirmed]` for the rest: the order of the reasons, and what is recorded.
 */
export function decideAutoqa(input: DecisionInput): AutoqaDecision {
  const { claim, pass1 } = input;
  const rules = [...(pass1?.rules ?? [])];
  let safety: AutoqaSafety = { verdict: 'not_scanned', failedChecks: [] };
  let codeReview: CodeReviewReport | null = null;
  const enriched = pass1 && !pass1.failure ? pass1.record : null;
  const matches = pass1 ? blacklistMatches(claim.subjectUrl, enriched, pass1.rejections ?? []) : [];
  const blacklist: AutoqaBlacklist = pass1
    ? { checked: true, against: BLACKLIST_SOURCE, rejectionsChecked: (pass1.rejections ?? []).length, matches }
    : { checked: false, reason: BLACKLIST_NOT_CHECKED };
  const outcome = (): AutoqaOutcome => ({
    version: 1,
    runId: input.runId,
    evaluatedAt: input.now,
    rules,
    safety,
    blacklist,
    ...(enriched?.sourceType === 'github' ? { repository: { forkParent: enriched.isFork ? (enriched.forkParent ?? null) : null } } : {}),
  });
  const failed = (detail: string): AutoqaDecision => ({
    status: 'autoqa_failed',
    detail,
    resourceId: null,
    record: { outcome: outcome(), codeReview },
  });

  if (!pass1) return failed('Pass 1 (enrichment and fork rules) did not finish.');
  if (pass1.failure) {
    return failed(`Pass 1 could not enrich it: ${pass1.failure.reason} at ${pass1.failure.url} (${pass1.failure.detail}).`);
  }

  if (pass1.scanUrl) {
    const report = input.scanResult === 'success' ? validCodeReview(input.review) : null;
    if (!report) {
      return failed(
        input.scanResult === 'success'
          ? 'Pass 2: the code review produced no full report with a Safety bucket.'
          : `Pass 2: the code review did not finish (scan job ${input.scanResult || 'not run'}).`,
      );
    }
    codeReview = redactCodeReview(report);
    if (input.branch && input.branch !== 'HEAD') codeReview.branch = input.branch;
    safety = safetyOf(report, input);
  } else {
    rules.push({
      rule: 'not-github',
      outcome: 'hold',
      needs: 'editor',
      detail: 'Not a GitHub repository, so there is no code for the review to scan; an editor vets it.',
    });
  }

  const holds = rules.filter((r) => r.outcome === 'hold').map((r) => r.detail);
  if (safety.verdict === 'unsafe') holds.unshift(`The code review's Safety checks failed: ${safety.failedChecks.join(', ')}.`);
  holds.unshift(...matches.map(rejectionHold));
  if (holds.length > 0) {
    return { status: 'held', detail: holds.join(' '), resourceId: null, record: { outcome: outcome(), codeReview } };
  }
  return {
    status: 'published',
    detail: null,
    resourceId: pass1.existingListingId ?? makeResourceId(claim.subjectUrl, claim.name),
    record: { outcome: outcome(), codeReview },
  };
}
