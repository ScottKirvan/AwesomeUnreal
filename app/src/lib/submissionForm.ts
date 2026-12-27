// The browser side of POST /api/submissions (worker/src/submissions.ts).
export const SUBMISSIONS_ENDPOINT = '/api/submissions';
export const SUBMISSION_CONFIG_ENDPOINT = '/api/submissions/config';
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
    description: fields.description.trim(),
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
