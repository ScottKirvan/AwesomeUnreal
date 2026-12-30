export type SourceType = 'github' | 'external';

export type ModuleScope = 'runtime' | 'editor' | 'both' | 'unknown';

export type ReviewSignalCode =
  | 'companion-bridge'
  | 'royalty-eula'
  | 'custom-license'
  | 'external-account'
  | 'third-party-plugin-dep'
  | 'fork-repo';

export interface ReviewSignal {
  code: ReviewSignalCode;
  label: string;
  evidence: string;
}

export type CurationDependencyKind =
  | 'external-service'
  | 'commercial-plugin'
  | 'proprietary-backend'
  | 'royalty-eula'
  | 'standalone';

export type CurationStatus = 'approved' | 'flagged' | 'rejected';

export interface CurationFieldOverrides {
  name?: string;
  description?: string;
  category?: string;
  categorySlug?: string;
  license?: string | null;
  ueVersions?: string[];
  moduleType?: ModuleScope;
  topics?: string[];
  isArchived?: boolean;
}

export interface CurationOverride {
  status?: CurationStatus;
  kind?: CurationDependencyKind;
  flags?: CurationDependencyKind[];
  dependencyName?: string;
  note: string;
  reviewedAt: string;
  popularityMultiplier?: number;
  fields?: CurationFieldOverrides;
}

export interface SubmittedBy {
  did: string;
  handle?: string | null;
  displayName?: string | null;
}

export interface ParsedEntry {
  id: string;
  subjectUrl: string;
  name: string;
  category: string;
  categorySlug: string;
  categoryGroup?: string;
  categoryGroupSlug?: string;
  description: string;
  sourceType: SourceType;
  githubOwner?: string;
  githubRepo?: string;
  isStaging?: boolean;
  submission?: SubmittedListing;
  submittedBy?: SubmittedBy | null;
}

// A listing published by autoQA from a submission (notes/dev/au_vetting.md) and not yet in
// the Data Fork's README. Such listings are also isStaging.
export interface SubmittedListing {
  id: string;
  autoqa: AutoqaOutcome | null;
}

export type AutoqaRuleId =
  | 'enrichment'
  | 'fork-parent-not-listed'
  | 'upstream-of-listed-fork'
  | 'fork-of-archived-listed'
  | 'fork-of-listed'
  | 'questionable-license'
  | 'abandoned'
  | 'not-github'
  | 'already-listed';

export interface AutoqaRuleResult {
  rule: AutoqaRuleId;
  outcome: 'allow' | 'hold';
  detail: string;
  // Who has to act before the rule's outcome is final, when autoQA can't.
  needs?: 'petition' | 'editor';
}

export interface AutoqaSafety {
  verdict: 'safe' | 'unsafe' | 'not_scanned';
  failedChecks: string[];
  overallScore?: number;
  commitSha?: string;
  branch?: string;
}

// How a rejected submission relates to the one being vetted.
export type AutoqaBlacklistRelation = 'same' | 'fork-of-rejected' | 'upstream-of-rejected';

export interface AutoqaBlacklistMatch {
  submissionId: string;
  subjectUrl: string;
  relation: AutoqaBlacklistRelation;
  reason: string | null;
}

// The blacklist is the submissions an editor rejected (status 'unpublished'). It is not
// checked only when pass 1 didn't finish.
export type AutoqaBlacklist =
  | { checked: true; against: string; rejectionsChecked: number; matches: AutoqaBlacklistMatch[] }
  | { checked: false; reason: string };

export interface AutoqaOutcome {
  version: 1;
  runId: number;
  evaluatedAt: string;
  rules: AutoqaRuleResult[];
  safety: AutoqaSafety;
  blacklist: AutoqaBlacklist;
  // The repository pass 1 read, so a later submission of its upstream can be related to it.
  repository?: { forkParent: string | null };
}

export interface UpluginModule {
  name: string;
  type: string;
}

export interface UpluginMeta {
  friendlyName?: string;
  versionName?: string;
  description?: string;
  category?: string;
  createdBy?: string;
  createdByUrl?: string;
  docsUrl?: string;
  supportUrl?: string;
  fabUrl?: string;
  canContainContent?: boolean;
  isBetaVersion?: boolean;
  isExperimentalVersion?: boolean;
  engineVersion?: string;
  modules: UpluginModule[];
  plugins: string[];
  supportedTargetPlatforms: string[];
  hasPrebuiltBinaries: boolean;
  upluginPath: string;
}

export interface FundingLink {
  platform: string;
  url: string;
}

export interface AiReviewStub {
  status: 'stub';
  commitSha?: string;
  summary: string | null;
}

export type CodeReviewBucketId = 'safety' | 'style' | 'quality' | 'health';

export type CodeReviewSeverity = 'pass' | 'info' | 'warn' | 'fail';

export interface CodeReviewFinding {
  bucket: CodeReviewBucketId;
  severity: CodeReviewSeverity;
  rule: string;
  message: string;
  evidence?: string;
  penalty: number;
  earnedPoints?: number;
  maxPoints?: number;
}

export interface CodeReviewScoreBucket {
  id: CodeReviewBucketId;
  label: string;
  score: number;
  findings: CodeReviewFinding[];
}

export interface CodeReviewSlopWarning {
  detected: boolean;
  label: string;
  summary: string;
  triggers: string[];
}

export interface CodeReviewReport {
  scope: 'tree' | 'full';
  evaluatedAt: string;
  branch?: string;
  overallScore?: number;
  slopWarning?: CodeReviewSlopWarning;
  buckets: CodeReviewScoreBucket[];
}

export type EnrichmentFailureReason = 'rate_limited' | 'not_found' | 'error';

export type EnrichmentStatus = 'ok' | EnrichmentFailureReason;

export interface ReleaseInfo {
  tagName: string;
  name: string | null;
  publishedAt: string | null;
  url: string;
  /** The release's notes as markdown, cut to RELEASE_NOTES_MAX_CHARS. */
  notes?: string | null;
}

export interface RecentCommit {
  sha: string;
  headline: string;
  committedAt: string;
  url: string;
}

export interface AuthorSocialAccount {
  provider: string;
  displayName: string;
  url: string;
}

export interface RepoContributor {
  login: string;
  avatarUrl?: string | null;
  contributions: number;
  isBot?: boolean;
}

export interface MemberProfile {
  login: string;
  name: string | null;
  bio: string | null;
  company: string | null;
  location: string | null;
  websiteUrl: string | null;
  avatarUrl: string | null;
  socialAccounts: AuthorSocialAccount[];
  hasSponsorsListing: boolean;
}

export interface CatalogResource extends ParsedEntry {
  githubStars: number;
  starsLastYear?: number;
  githubForks: number;
  lastPushedAt: string | null;
  defaultBranchCommittedAt?: string | null;
  repoCreatedAt: string | null;
  isArchived: boolean;
  license: string | null;
  headSha: string | null;
  topics: string[];
  fundingLinks: FundingLink[];
  latestRelease?: ReleaseInfo | null;
  /** Latest non-merge commits on the default branch, newest first. */
  recentCommits?: RecentCommit[];
  memberProfile?: MemberProfile | null;
  contributors?: RepoContributor[];
  ueVersions: string[];
  upluginMeta: UpluginMeta | null;
  moduleType: ModuleScope;
  hasBuildCs: boolean;
  aiReviewSummary: AiReviewStub;
  readmeHtmlPath: string | null;
  imageUrl?: string | null;
  updatedAt: string;
  // Optional so catalogs written before this field existed still load; absent means "assume ok".
  enrichmentStatus?: EnrichmentStatus;
  isFork?: boolean;
  forkParent?: string;
  reviewSignals?: ReviewSignal[];
  codeReview?: CodeReviewReport | null;
  curation?: CurationOverride | null;
}

export interface CatalogOutput {
  generatedAt: string;
  sourceRepo: string;
  totalCount: number;
  categories: Array<{
    name: string;
    slug: string;
    count: number;
    group?: string;
    groupSlug?: string;
  }>;
  resources: CatalogResource[];
}
