export type CompatibilityStatus = 'works' | 'needs-patch' | 'broken';

export type UePlatform = 'Win64' | 'Linux' | 'Mac' | 'Android' | 'IOS';

export interface UeCompatibility {
  ueVersion: string;
  status: CompatibilityStatus;
  platform?: UePlatform;
  notes?: string;
}

export interface ReviewRecord {
  $type?: string;
  subjectUrl: string;
  rating?: number;
  title?: string;
  body?: string;
  compatibility?: UeCompatibility;
  createdAt: string;
}

export type CodeReviewVerdict = 'clean' | 'caution' | 'flagged';

export type CodeReviewFlag =
  | 'prebuilt-binaries'
  | 'network-calls'
  | 'file-system-access'
  | 'missing-license'
  | 'editor-only'
  | 'runtime-module';

export interface CodeReviewRecord {
  $type?: string;
  subjectUrl: string;
  commitSha?: string;
  releaseTag?: string;
  verdict: CodeReviewVerdict;
  flags?: CodeReviewFlag[];
  summary: string;
  createdAt: string;
}

export interface StackItem {
  subjectUrl: string;
  note?: string;
}

export interface StackRecord {
  $type?: string;
  name: string;
  description?: string;
  targetUeVersion?: string;
  items: StackItem[];
  createdAt: string;
}

export type ProfileSource = 'custom' | 'bsky' | 'github';

export type ProfileLinkPlatform =
  | 'mobygames'
  | 'imdb'
  | 'igdb'
  | 'artstation'
  | 'epic'
  | 'fab'
  | 'github'
  | 'youtube'
  | 'vimeo'
  | 'bluesky'
  | 'mastodon'
  | 'linkedin'
  | 'x'
  | 'discord'
  | 'itch'
  | 'website'
  | 'other';

export interface ProfileLink {
  platform?: ProfileLinkPlatform;
  label?: string;
  url: string;
}

export interface ProfileRecord {
  $type?: string;
  profileSource?: ProfileSource;
  displayName?: string;
  bio?: string;
  avatarUrl?: string;
  websiteUrl?: string;
  links?: ProfileLink[];
  ueVersion?: string;
  platforms?: UePlatform[];
  allowedLicenses?: string[];
  updatedAt?: string;
}

export interface WatchRecord {
  $type?: string;
  subjectUrl: string;
  createdAt: string;
}

export type FeedModuleType = 'runtime' | 'editor' | 'all';

export interface FeedQuery {
  q?: string;
  categories?: string[];
  ueVersions?: string[];
  licenses?: string[];
  moduleType?: FeedModuleType;
  minRating?: number;
}

export interface FeedRecord {
  $type?: string;
  name: string;
  description?: string;
  query: FeedQuery;
  createdAt: string;
}

export interface MediaItem {
  url: string;
  alt?: string;
}

export interface AuthorMetaRecord {
  $type?: string;
  subjectUrl: string;
  tagline?: string;
  docsUrl?: string;
  ueVersions?: string[];
  media?: MediaItem[];
  updatedAt: string;
}

export interface LexiconRecordMap {
  review: ReviewRecord;
  codeReview: CodeReviewRecord;
  stack: StackRecord;
  profile: ProfileRecord;
  watch: WatchRecord;
  feed: FeedRecord;
  authorMeta: AuthorMetaRecord;
}

export interface LexiconStringDef {
  type: 'string';
  description?: string;
  format?: 'uri' | 'datetime';
  maxLength?: number;
  maxGraphemes?: number;
  enum?: readonly string[];
  knownValues?: readonly string[];
}

export interface LexiconIntegerDef {
  type: 'integer';
  description?: string;
  minimum?: number;
  maximum?: number;
}

export interface LexiconRefDef {
  type: 'ref';
  description?: string;
  ref: string;
}

export interface LexiconArrayDef {
  type: 'array';
  description?: string;
  maxLength?: number;
  items: LexiconPropertyDef;
}

export interface LexiconObjectDef {
  type: 'object';
  description?: string;
  required?: readonly string[];
  properties: Record<string, LexiconPropertyDef>;
}

export type LexiconPropertyDef =
  | LexiconStringDef
  | LexiconIntegerDef
  | LexiconRefDef
  | LexiconArrayDef
  | LexiconObjectDef;

export interface LexiconRecordDef {
  type: 'record';
  description?: string;
  key: 'tid' | 'literal:self';
  record: LexiconObjectDef;
}

export interface LexiconDocument {
  lexicon: 1;
  id: string;
  defs: {
    main: LexiconRecordDef;
    [defName: string]: LexiconRecordDef | LexiconObjectDef;
  };
}
