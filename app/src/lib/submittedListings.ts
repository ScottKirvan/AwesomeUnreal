import { subjectKey } from './subjectUrl.js';
import type { AutoqaOutcome, CatalogResource, CodeReviewReport, ParsedEntry, SubmittedBy } from './types.js';
import { parseGitHubRepo, slugify } from './resourceId.js';

// The submission statuses whose listing is shown: published by autoQA, and every later
// step of the Data Fork handoff (cloudflare.md §3). `[Proposed — unconfirmed]`
export const LISTED_STATUSES = ['published', 'handed_off', 'pr_opened', 'merged', 'pr_rejected', 'upstream_pr'] as const;

// What autoQA stores in submissions.autoqa_json.
export interface AutoqaRecord {
  outcome: AutoqaOutcome;
  codeReview: CodeReviewReport | null;
}

// A listed submission as the deploy reads it from D1 (worker/scripts/autoqa.mjs listed).
export interface ListedSubmission {
  id: string;
  name: string;
  description: string;
  subjectUrl: string;
  category: string;
  status: string;
  resourceId: string;
  autoqa: AutoqaRecord | null;
  submittedBy?: SubmittedBy | null;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The submissions of a listed-submissions file, checked for what the merge relies on. */
export function parseListedSubmissions(file: unknown): ListedSubmission[] {
  if (!isObject(file) || !Array.isArray(file.submissions)) {
    throw new Error('The listed submissions file has no "submissions" array');
  }
  return file.submissions.map((item, i) => {
    if (!isObject(item)) throw new Error(`submissions[${i}] is not an object`);
    for (const field of ['id', 'name', 'description', 'subjectUrl', 'category', 'status', 'resourceId'] as const) {
      if (typeof item[field] !== 'string' || item[field] === '') {
        throw new Error(`submissions[${i}] has no string ${field}`);
      }
    }
    if (item.autoqa !== null && !isObject(item.autoqa)) throw new Error(`submissions[${i}].autoqa is not an object or null`);
    if (item.submittedBy !== undefined && item.submittedBy !== null) {
      if (!isObject(item.submittedBy) || typeof item.submittedBy.did !== 'string' || item.submittedBy.did === '') {
        throw new Error(`submissions[${i}].submittedBy must have a non-empty string did`);
      }
    }
    return item as unknown as ListedSubmission;
  });
}

export type CategoryFields = Pick<ParsedEntry, 'categorySlug' | 'categoryGroup' | 'categoryGroupSlug'>;

/** A submission's catalog entry: what the enricher turns into its listing's record. */
export function submittedEntry(
  submission: Pick<
    ListedSubmission,
    'id' | 'name' | 'description' | 'subjectUrl' | 'category' | 'resourceId' | 'autoqa' | 'submittedBy'
  >,
  category: CategoryFields | undefined,
): ParsedEntry {
  const gh = parseGitHubRepo(submission.subjectUrl);
  return {
    id: submission.resourceId,
    subjectUrl: submission.subjectUrl,
    name: submission.name,
    category: submission.category,
    categorySlug: category?.categorySlug ?? slugify(submission.category),
    ...(category?.categoryGroup
      ? { categoryGroup: category.categoryGroup, categoryGroupSlug: category.categoryGroupSlug }
      : {}),
    description: submission.description,
    sourceType: gh ? 'github' : 'external',
    ...(gh ? { githubOwner: gh.owner, githubRepo: gh.repo } : {}),
    isStaging: true,
    submission: { id: submission.id, autoqa: submission.autoqa?.outcome ?? null },
    ...(submission.submittedBy ? { submittedBy: submission.submittedBy } : {}),
  };
}

/**
 * The catalog's entries with the listed submissions merged in. An entry the README (or
 * curation.json) already has, compared by subject key, replaces the submitted listing
 * and takes its id, so the page, its images and its D1 row stay put even when the README
 * names it differently or spells a GitHub URL in another case. The rest are appended as
 * staging entries, in the category the README gives their category name.
 */
export function mergeSubmittedEntries(entries: ParsedEntry[], listed: ListedSubmission[]): ParsedEntry[] {
  const byKey = new Map<string, ListedSubmission>();
  for (const submission of listed) {
    const key = subjectKey(submission.subjectUrl);
    if (!byKey.has(key)) byKey.set(key, submission);
  }
  const replaced = new Set<string>();
  const pinned = entries.map((entry) => {
    const submission = byKey.get(subjectKey(entry.subjectUrl));
    if (!submission) return entry;
    replaced.add(submission.id);
    return {
      ...entry,
      id: submission.resourceId,
      ...(submission.submittedBy ? { submittedBy: submission.submittedBy } : {}),
    };
  });
  const categories = new Map<string, CategoryFields>();
  for (const entry of entries) {
    if (!categories.has(entry.category)) {
      categories.set(entry.category, {
        categorySlug: entry.categorySlug,
        categoryGroup: entry.categoryGroup,
        categoryGroupSlug: entry.categoryGroupSlug,
      });
    }
  }
  const added = [...byKey.values()]
    .filter((submission) => !replaced.has(submission.id))
    .map((submission) => submittedEntry(submission, categories.get(submission.category)));
  return [...pinned, ...added];
}

/**
 * Puts each submitted listing's marks on its record (isStaging, submission and autoQA's
 * code review) and takes them off a record whose entry is no longer a submission, such
 * as one the README now lists. Cached records carry whatever the last run gave them, so
 * every record is set from this run's entries.
 */
export function applySubmittedListings(
  resources: CatalogResource[],
  entries: ParsedEntry[],
  listed: ListedSubmission[],
): CatalogResource[] {
  const entryByUrl = new Map(entries.map((entry) => [entry.subjectUrl, entry]));
  const reviewById = new Map(listed.map((submission) => [submission.id, submission.autoqa?.codeReview ?? null]));
  return resources.map((resource) => {
    const entry = entryByUrl.get(resource.subjectUrl);
    const submittedBy = entry?.submittedBy ?? null;
    if (entry?.submission) {
      const { codeReview: _previous, submittedBy: _prevSub, ...rest } = resource;
      const review = reviewById.get(entry.submission.id) ?? null;
      return {
        ...rest,
        isStaging: true,
        submission: entry.submission,
        ...(review ? { codeReview: review } : {}),
        ...(submittedBy ? { submittedBy } : {}),
      };
    }
    if (!resource.submission) {
      if (submittedBy) return { ...resource, submittedBy };
      if (!resource.submittedBy) return resource;
      const { submittedBy: _prevSub, ...rest } = resource;
      return rest;
    }
    const { submission: _submission, codeReview: _review, isStaging: _staging, submittedBy: _prevSub, ...rest } = resource;
    return {
      ...rest,
      ...(entry?.isStaging ? { isStaging: true } : {}),
      ...(submittedBy ? { submittedBy } : {}),
    };
  });
}
