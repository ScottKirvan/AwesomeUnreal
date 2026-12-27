// The browser side of POST /api/submissions and GET /api/submissions/preview
// (worker/src/submissions.ts). The Worker imports this module, so both share one contract.
import { normalizeSubjectUrl } from './subjectUrl.js';

export const SUBMISSIONS_ENDPOINT = '/api/submissions';
export const SUBMISSION_CONFIG_ENDPOINT = '/api/submissions/config';
export const SUBMISSION_PREVIEW_ENDPOINT = '/api/submissions/preview';
export const TURNSTILE_SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
export const TURNSTILE_ACTION = 'submit-resource';

// The form and the Worker both enforce these; the Data Fork's lint uses the same
// description limit (cloudflare.md §3).
export const SUBMISSION_LIMITS = { name: 100, description: 300, url: 2048 } as const;

const FIELD_LABELS = { name: 'Name', description: 'Description' } as const;

// Characters are Unicode code points of the trimmed text, so an emoji counts once.
// HTML maxlength counts UTF-16 code units instead, which is why the form doesn't use it.
export function characterCount(text: string): number {
  return [...text.trim()].length;
}

export function lengthProblem(field: keyof typeof FIELD_LABELS, text: string): string {
  const count = characterCount(text);
  const max = SUBMISSION_LIMITS[field];
  return count > max ? `${FIELD_LABELS[field]} must be at most ${max} characters (now ${count}).` : '';
}

// A README entry is one line, so a run of whitespace holding a line break is one space.
export function joinLines(text: string): string {
  return text.replace(/\s*[\n\r\v\f\u0085\p{Zl}\p{Zp}]\s*/gu, ' ');
}

const GITHUB_OWNER = /^[A-Za-z0-9-]{1,39}$/;
const GITHUB_REPO = /^[A-Za-z0-9._-]{1,100}$/;

// Only a repository's own address counts; a path inside one (/tree/…) is another resource.
export function githubRepository(url: string): { owner: string; repo: string } | null {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  const subject = new URL(normalizeSubjectUrl(url));
  if (subject.hostname !== 'github.com') return null;
  const segments = subject.pathname.split('/').slice(1);
  if (segments.length !== 2) return null;
  const [owner, repo] = segments;
  return GITHUB_OWNER.test(owner) && GITHUB_REPO.test(repo) ? { owner, repo } : null;
}

// github: the repository's name as GitHub spells it. url_path: a GitHub repository whose
// lookup failed, named from its URL as typed. submitter: typed by the submitter, which the
// editor queue flags.
export type NameSource = 'github' | 'url_path' | 'submitter';

export interface SubmissionPreview {
  nameSource: NameSource;
  name: string | null;
  description: string;
}

export function fallbackPreview(url: string): SubmissionPreview {
  const repository = githubRepository(url);
  return repository
    ? { nameSource: 'url_path', name: repository.repo, description: '' }
    : { nameSource: 'submitter', name: null, description: '' };
}

export function previewRequestUrl(url: string): string {
  return `${SUBMISSION_PREVIEW_ENDPOINT}?${new URLSearchParams({ url })}`;
}

export function isSubmissionPreview(value: unknown): value is SubmissionPreview {
  const record = value as Record<string, unknown> | null;
  if (typeof record?.description !== 'string') return false;
  if (record.nameSource === 'submitter') return record.name === null;
  const fromRepository = record.nameSource === 'github' || record.nameSource === 'url_path';
  return fromRepository && typeof record.name === 'string' && record.name !== '';
}

export interface SubmissionFields {
  name: string;
  url: string;
  category: string;
  description: string;
}

export interface SubmissionConfig {
  turnstileSiteKey: string;
  accepting: boolean;
}

export type SubmissionOutcome =
  | { ok: true; id: string; status: string }
  | { ok: false; message: string; field?: string };

export function submissionPayload(fields: SubmissionFields, turnstileToken: string) {
  return {
    name: fields.name.trim(),
    url: fields.url.trim(),
    category: fields.category,
    description: joinLines(fields.description).trim(),
    turnstileToken,
  };
}

export function submissionOutcome(status: number, body: unknown): SubmissionOutcome {
  const record = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  if (status === 201 && typeof record.id === 'string' && typeof record.status === 'string') {
    return { ok: true, id: record.id, status: record.status };
  }
  const message = typeof record.message === 'string' ? record.message : `The submission failed (HTTP ${status}). Try again later.`;
  return typeof record.field === 'string' ? { ok: false, message, field: record.field } : { ok: false, message };
}

export function isSubmissionConfig(value: unknown): value is SubmissionConfig {
  const record = value as Record<string, unknown> | null;
  return typeof record?.turnstileSiteKey === 'string' && typeof record.accepting === 'boolean';
}
