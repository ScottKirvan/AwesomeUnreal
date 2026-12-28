import type { EnrichFailure, FetchLike } from './githubEnricher.js';
import type { AutoqaRecord } from './submittedListings.js';
import type {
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

export const BLACKLIST_NOT_CHECKED =
  'No blacklist store exists yet (au_vetting.md step 6 names one; nothing records it), so nothing was checked.';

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
        record.license === null
          ? 'GitHub reports no open-source license.'
          : `Its terms look custom: ${licenseSignals.map((s) => s.label).join(', ')}.`,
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
 * an editor. `[Proposed — unconfirmed]`
 */
export function decideAutoqa(input: DecisionInput): AutoqaDecision {
  const { claim, pass1 } = input;
  const rules = [...(pass1?.rules ?? [])];
  let safety: AutoqaSafety = { verdict: 'not_scanned', failedChecks: [] };
  let codeReview: CodeReviewReport | null = null;
  const outcome = (): AutoqaOutcome => ({
    version: 1,
    runId: input.runId,
    evaluatedAt: input.now,
    rules,
    safety,
    blacklist: { checked: false, reason: BLACKLIST_NOT_CHECKED },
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
