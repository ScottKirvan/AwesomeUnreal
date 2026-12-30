import {
  characterCount,
  fallbackPreview,
  githubRepository,
  joinLines,
  type NameSource,
  SUBMISSION_LIMITS,
  type SubmissionPreview,
} from '../../app/src/lib/submissionForm.js';
import { normalizeSubjectUrl } from '../../app/src/lib/subjectUrl.js';
import { siteAddress } from '../../site-address.mjs';
import { configuredApp, type GitHubApp, GITHUB_TIMEOUT_MS, type Outbound, readRepository } from './github.js';
import { apiError, isReadMethod, json, methodNotAllowed, readBody } from './http.js';
import { CODE_REVIEW_WORKFLOW, VALID_REVIEW_CHECKS } from './maintainer/routes.js';
import { startWorkflow, type WorkflowEnv } from './workflows.js';

export type { Outbound } from './github.js';

export const SUBMISSIONS_ROUTE = '/api/submissions';
export const SUBMISSION_CONFIG_ROUTE = '/api/submissions/config';
export const SUBMISSION_PREVIEW_ROUTE = '/api/submissions/preview';
export const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export const LIMITS = { ...SUBMISSION_LIMITS, token: 2048, bodyBytes: 16 * 1024 } as const;
export const MAX_REDIRECTS = 5;
export const REACHABILITY_TIMEOUT_MS = 8000;
export const SITEVERIFY_TIMEOUT_MS = 5000;

export interface SubmissionDeadlines {
  reachabilityMs: number;
  githubMs: number;
}
export const SUBMISSION_DEADLINES: SubmissionDeadlines = { reachabilityMs: REACHABILITY_TIMEOUT_MS, githubMs: GITHUB_TIMEOUT_MS };

export const TURNSTILE_ACTION = 'submit-resource';

// Cloudflare's documented test secrets
// (https://developers.cloudflare.com/turnstile/troubleshooting/testing/). Their tokens are
// served on example.com with no action, so only they skip the hostname and action checks.
export const TURNSTILE_TEST_SECRETS: ReadonlySet<string> = new Set([
  '1x0000000000000000000000000000000AA',
  '2x0000000000000000000000000000000AA',
  '3x0000000000000000000000000000000AA',
]);

// The key duplicates compare, as submissions.subject_key computes it in
// migrations/0003_submission_pipeline.sql: GitHub owner and repo names are
// case-insensitive, so GitHub URLs compare lowercased.
export const subjectKey = (sql: string) => `CASE WHEN ${sql} LIKE 'https://github.com/%' THEN lower(${sql}) ELSE ${sql} END`;

// The secrets are optional so a deploy without them still succeeds. Without the Turnstile
// secret it refuses submissions; without the GitHub App's, it reads GitHub without a token.
export type SubmissionEnv = Env &
  WorkflowEnv & { TURNSTILE_SECRET_KEY?: string; GITHUB_APP_CLIENT_ID?: string; GITHUB_APP_PRIVATE_KEY?: string };

export const AUTOQA_WORKFLOW = 'autoqa.yml';

interface Submission {
  // Null for a GitHub repository, whose name the Worker takes from GitHub.
  name: string | null;
  url: string;
  subjectUrl: string;
  category: string;
  description: string;
  token: string;
}

type Refusal = Response;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const invalidField = (field: string, message: string) => apiError(400, 'invalid_field', { field, message });

function singleLine(value: unknown, field: string, max: number): string | Refusal {
  if (typeof value !== 'string') return invalidField(field, `${field} is required`);
  const text = value.trim();
  if (text.length === 0) return invalidField(field, `${field} is required`);
  if (characterCount(text) > max) return invalidField(field, `${field} must be at most ${max} characters`);
  if (/\p{Cc}/u.test(text)) return invalidField(field, `${field} must be a single line of text`);
  return text;
}

function urlProblem(value: unknown): string | null {
  if (typeof value !== 'string' || value.trim() === '') return 'url is required';
  const text = value.trim();
  if (text.length > LIMITS.url) return `url must be at most ${LIMITS.url} characters`;
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    return 'url must be a full http(s) URL';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return 'url must be an http or https URL';
  if (parsed.username || parsed.password) return 'url must not contain a user name or password';
  if (!parsed.hostname.includes('.')) return 'url must name a public host';
  return null;
}

function parseSubmission(body: Record<string, unknown>): Submission | Refusal {
  const problem = urlProblem(body.url);
  if (problem !== null) return invalidField('url', problem);
  const url = (body.url as string).trim();
  let name: string | null = null;
  if (!githubRepository(url)) {
    const typed = singleLine(body.name, 'name', LIMITS.name);
    if (typeof typed !== 'string') return typed;
    name = typed;
  }
  if (typeof body.category !== 'string' || body.category.trim() === '') return invalidField('category', 'category is required');
  const text = typeof body.description === 'string' ? joinLines(body.description) : body.description;
  const description = singleLine(text, 'description', LIMITS.description);
  if (typeof description !== 'string') return description;
  const token = body.turnstileToken;
  if (typeof token !== 'string' || token === '') {
    return apiError(400, 'turnstile_required', { message: 'Complete the anti-spam check before submitting.' });
  }
  if (token.length > LIMITS.token) return apiError(403, 'turnstile_failed', { message: 'The anti-spam check is not valid. Complete it again.' });
  return { name, url, subjectUrl: normalizeSubjectUrl(url), category: body.category.trim(), description, token };
}

// https://developers.cloudflare.com/turnstile/get-started/server-side-validation/ (including
// its advice to validate the hostname and action).
async function verifyTurnstile(
  secret: string,
  token: string,
  ip: string | null,
  hostname: string,
  outbound: Outbound,
): Promise<Refusal | null> {
  const form = new URLSearchParams({ secret, response: token, idempotency_key: crypto.randomUUID() });
  if (ip) form.set('remoteip', ip);
  const unavailable = apiError(503, 'turnstile_unavailable', { message: 'The anti-spam check could not be verified. Try again shortly.' });
  for (let attempt = 0; attempt < 2; attempt++) {
    let outcome: { success?: unknown; 'error-codes'?: unknown; hostname?: unknown; action?: unknown };
    try {
      const response = await outbound(SITEVERIFY_URL, { method: 'POST', body: form, signal: AbortSignal.timeout(SITEVERIFY_TIMEOUT_MS) });
      if (!response.ok) continue;
      outcome = await response.json();
    } catch {
      continue;
    }
    if (outcome.success === true) {
      const issuedHere = outcome.hostname === hostname && outcome.action === TURNSTILE_ACTION;
      if (issuedHere || TURNSTILE_TEST_SECRETS.has(secret)) return null;
      return apiError(403, 'turnstile_failed', { message: 'The anti-spam check was not completed on this site. Complete it again.' });
    }
    const codes = Array.isArray(outcome['error-codes']) ? outcome['error-codes'] : [];
    if (codes.includes('internal-error')) continue;
    if (codes.includes('missing-input-secret') || codes.includes('invalid-input-secret')) {
      return apiError(503, 'not_configured', { message: 'Submissions are not configured on this site: its anti-spam secret is not valid.' });
    }
    if (codes.includes('timeout-or-duplicate')) {
      return apiError(403, 'turnstile_failed', { message: 'The anti-spam check expired or was already used. Complete it again.' });
    }
    return apiError(403, 'turnstile_failed', { message: 'The anti-spam check is not valid. Complete it again.' });
  }
  return unavailable;
}

// Follows redirects by hand so each hop can be checked and counted against the Worker's
// subrequest limit; one deadline covers the whole chain.
async function checkReachable(url: string, outbound: Outbound, timeoutMs: number): Promise<Refusal | null> {
  const signal = AbortSignal.timeout(timeoutMs);
  const unreachable = (why: string) => invalidField('url', `url could not be reached: ${why}`);
  let current = new URL(url);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let response: Response;
    try {
      response = await outbound(current.href, {
        method: 'GET',
        redirect: 'manual',
        signal,
        headers: { 'user-agent': 'AwesomeUnreal-submission-check', accept: 'text/html,*/*' },
      });
    } catch {
      return unreachable(signal.aborted ? `no answer within ${timeoutMs / 1000} seconds` : 'the request failed');
    }
    await response.body?.cancel();
    const location = response.headers.get('location');
    if (response.status >= 300 && response.status < 400 && location !== null) {
      try {
        current = new URL(location, current);
      } catch {
        return unreachable('it redirects to an invalid address');
      }
      if (current.protocol !== 'http:' && current.protocol !== 'https:') return unreachable('it redirects away from http(s)');
      continue;
    }
    return response.status < 400 ? null : unreachable(`it answered HTTP ${response.status}`);
  }
  return unreachable(`more than ${MAX_REDIRECTS} redirects`);
}

const UNIQUE_PENDING = /UNIQUE constraint failed: submissions\.subject_key/;

// A GitHub repository is named as GitHub spells it, or from its URL when GitHub can't be
// read; any other resource is named by its submitter.
async function previewFor(url: string, app: GitHubApp, outbound: Outbound, githubMs: number): Promise<SubmissionPreview> {
  const repository = githubRepository(url);
  if (!repository) return fallbackPreview(url);
  const found = await readRepository(repository.owner, repository.repo, app, outbound, Date.now(), githubMs);
  return found ? { nameSource: 'github', name: found.name, description: found.description } : fallbackPreview(url);
}

// GET /api/submissions/preview?url=. Stores nothing; the IP address is the rate limit key only.
const notConfigured = () => apiError(503, 'not_configured', { message: 'Submissions are not configured on this site yet.' });

export async function preview(
  request: Request,
  env: SubmissionEnv,
  outbound: Outbound,
  deadlines: SubmissionDeadlines = SUBMISSION_DEADLINES,
): Promise<Response> {
  if (!isReadMethod(request)) return methodNotAllowed();
  const app = configuredApp(env);
  if (!app) return notConfigured();
  const ip = request.headers.get('cf-connecting-ip');
  if (!(await env.PREVIEW_RATE_LIMITER.limit({ key: `preview:${ip ?? 'unknown'}` })).success) {
    const response = apiError(429, 'rate_limited', { message: 'Too many lookups from this address. Try again in a minute.' });
    response.headers.set('retry-after', '60');
    return response;
  }
  const values = new URL(request.url).searchParams.getAll('url');
  const problem = values.length > 1 ? 'url must be given once' : urlProblem(values[0]);
  if (problem !== null) return apiError(400, 'invalid_parameter', { parameter: 'url', message: problem });
  return json(await previewFor(values[0].trim(), app, outbound, deadlines.githubMs), { headers: { 'cache-control': 'no-store' } });
}

export function submissionConfig(env: SubmissionEnv): Response {
  return json(
    { turnstileSiteKey: env.TURNSTILE_SITE_KEY, accepting: Boolean(env.TURNSTILE_SECRET_KEY) && configuredApp(env) !== null },
    { headers: { 'cache-control': 'no-store' } },
  );
}

// POST /api/submissions. IP addresses are used for the rate limit and siteverify only:
// never stored, logged or echoed.
export async function submit(
  request: Request,
  env: SubmissionEnv,
  outbound: Outbound,
  ctx?: ExecutionContext,
  deadlines: SubmissionDeadlines = SUBMISSION_DEADLINES,
): Promise<Response> {
  if (request.method !== 'POST') {
    const response = apiError(405, 'method_not_allowed');
    response.headers.set('allow', 'POST');
    return response;
  }
  const secret = env.TURNSTILE_SECRET_KEY;
  const app = configuredApp(env);
  if (!secret || !app) return notConfigured();
  const ip = request.headers.get('cf-connecting-ip');
  if (!(await env.SUBMISSION_RATE_LIMITER.limit({ key: `submit:${ip ?? 'unknown'}` })).success) {
    const response = apiError(429, 'rate_limited', { message: 'Too many submissions from this address. Try again in a minute.' });
    response.headers.set('retry-after', '60');
    return response;
  }
  const mediaType = (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (mediaType !== 'application/json') {
    return apiError(415, 'unsupported_media_type', { message: 'Send the submission as application/json.' });
  }
  const text = await readBody(request, LIMITS.bodyBytes);
  if (text === null) return apiError(413, 'too_large', { message: `The submission is over ${LIMITS.bodyBytes} bytes.` });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return apiError(400, 'invalid_json', { message: 'The submission is not valid JSON.' });
  }
  if (!isObject(body)) return apiError(400, 'invalid_json', { message: 'The submission must be a JSON object.' });

  const submission = parseSubmission(body);
  if (submission instanceof Response) return submission;

  const known = await env.DB.prepare(
    `SELECT EXISTS (SELECT 1 FROM resources WHERE category = ?1) AS category,
            EXISTS (SELECT 1 FROM resources WHERE ${subjectKey('subject_url')} = ${subjectKey('?2')}) AS listed`,
  )
    .bind(submission.category, submission.subjectUrl)
    .first<{ category: number; listed: number }>();
  if (!known?.category) return invalidField('category', 'category must be one of the catalog categories');
  if (known.listed) return apiError(409, 'duplicate', { field: 'url', message: 'This resource is already in the catalog.' });

  const host = new URL(siteAddress(env.SITE_ENV).origin).hostname;
  const turnstile = await verifyTurnstile(secret, submission.token, ip, host, outbound);
  if (turnstile) return turnstile;
  const reachability = await checkReachable(submission.url, outbound, deadlines.reachabilityMs);
  if (reachability) return reachability;
  const named: { nameSource: NameSource; name: string | null } =
    submission.name !== null ? { nameSource: 'submitter', name: submission.name } : await previewFor(submission.url, app, outbound, deadlines.githubMs);

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  try {
    await env.DB.prepare(
      `INSERT INTO submissions (id, name, name_source, description, submitted_url, subject_url, category, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'received', ?, ?)`,
    )
      .bind(id, named.name, named.nameSource, submission.description, submission.url, submission.subjectUrl, submission.category, now, now)
      .run();
  } catch (error) {
    if (error instanceof Error && UNIQUE_PENDING.test(error.message)) {
      return apiError(409, 'duplicate', { field: 'url', message: 'A submission for this resource is already being processed.' });
    }
    throw error;
  }
  // autoQA vets the oldest waiting submission, so it isn't told which one. Its hourly
  // schedule picks this one up if the dispatch can't be sent.
  const reviewRunId = crypto.randomUUID();
  ctx?.waitUntil(
    env.DB.prepare(
      `INSERT INTO code_review_runs (
         id, resource_id, trigger_kind, ref, commit_sha, checks_json, status, progress_text,
         overall_score, summary_json, requested_by_did, created_at, updated_at
       )
       VALUES (?, ?, 'submit', 'main', NULL, ?, 'queued', 'Queued on submission', NULL, NULL, NULL, ?, ?)`,
    )
      .bind(reviewRunId, id, JSON.stringify(VALID_REVIEW_CHECKS), now, now)
      .run()
      .catch(() => undefined),
  );
  ctx?.waitUntil(startWorkflow(env, outbound, AUTOQA_WORKFLOW, { deploy_target: env.SITE_ENV }));
  ctx?.waitUntil(
    startWorkflow(env, outbound, CODE_REVIEW_WORKFLOW, {
      target: submission.subjectUrl,
      ref: 'main',
      checks: VALID_REVIEW_CHECKS.join(','),
      deploy_target: env.SITE_ENV,
    }),
  );
  return json({ id, status: 'received' }, { status: 201, headers: { 'cache-control': 'no-store' } });
}
