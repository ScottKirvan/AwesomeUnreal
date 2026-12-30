import { normalizeBase } from './authLoginUi.js';

export type PetitionType = 'org_claim' | 'replacement_repo' | 'external_claim';
export type PetitionStatus = 'pending' | 'approved' | 'denied';
export type PetitionDecision = 'approved' | 'denied';
export type AdminPetitionStatusFilter = PetitionStatus | 'all';

export interface SupportLinkOverride {
  platform: string;
  url: string;
}

export interface AuthorMetaEntry {
  subjectUrl: string;
  authorDid: string;
  tagline?: string;
  category?: string;
  docsUrl?: string;
  ueVersions?: string[];
  platforms?: string[];
  hideSupportLinks?: boolean;
  supportLinks?: SupportLinkOverride[];
  socialImageUrl?: string;
  socialGraphicColor?: string;
  socialGraphicPattern?: string;
  chipIcon?: string;
  chipColor?: string;
  updatedAt: string;
}

export interface SaveAuthorMetaPayload {
  subjectUrl: string;
  tagline?: string;
  category?: string;
  docsUrl?: string;
  ueVersions?: string[];
  platforms?: string[];
  hideSupportLinks?: boolean;
  supportLinks?: SupportLinkOverride[];
  socialImageUrl?: string;
  socialGraphicColor?: string;
  socialGraphicPattern?: string;
  chipIcon?: string;
  chipColor?: string;
}

export type HelpRequestStatus = 'open' | 'resolved' | 'dismissed';

export interface HelpRequestEntry {
  id: string;
  resourceId: string;
  authorDid: string;
  message: string;
  status: HelpRequestStatus;
  resolution: string | null;
  responderDid: string | null;
  createdAt: string;
  updatedAt: string;
}

export type CodeReviewTriggerKind = 'submit' | 'release' | 'branch' | 'manual';
export type CodeReviewRunStatus = 'queued' | 'running' | 'completed' | 'failed';
export type CodeReviewCheckType = 'safety' | 'quality' | 'style' | 'health';

export interface CodeReviewRunEntry {
  id: string;
  resourceId: string;
  triggerKind: CodeReviewTriggerKind;
  ref: string;
  commitSha: string | null;
  checks: string[];
  status: CodeReviewRunStatus;
  progressText: string | null;
  overallScore: number | null;
  summary: unknown;
  requestedByDid: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PetitionEntry {
  id: string;
  itemId: string;
  type: PetitionType;
  githubOrgId: string | null;
  replacementRepoUrl: string | null;
  requesterDid: string;
  status: PetitionStatus;
  resolvedByDid: string | null;
}

export interface AdminPetitionEntry extends PetitionEntry {
  requesterHandle: string | null;
  requesterDisplayName: string | null;
  requesterGitHubLogin: string | null;
}

export interface SubmitPetitionPayload {
  itemId: string;
  type: PetitionType;
  githubOrgId?: string;
  replacementRepoUrl?: string;
}

export interface MaintainerApiError {
  ok: false;
  status: number;
  error: string;
  message: string;
}

export type FetchAuthorMetaResult =
  | { ok: true; authorMeta: AuthorMetaEntry | null }
  | MaintainerApiError;

export type SaveAuthorMetaResult =
  | { ok: true; atUri: string; authorMeta: AuthorMetaEntry }
  | MaintainerApiError;

export type SubmitPetitionResult =
  | { ok: true; petition: PetitionEntry }
  | MaintainerApiError;

export type FetchAdminPetitionsResult =
  | { ok: true; petitions: AdminPetitionEntry[] }
  | MaintainerApiError;

export type ResolveAdminPetitionResult =
  | { ok: true; id: string; status: PetitionStatus }
  | MaintainerApiError;

async function readJsonSafe(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

function formatError(status: number, body: unknown, fallback: string): MaintainerApiError {
  const rec = body && typeof body === 'object' ? (body as Record<string, unknown>) : null;
  const error =
    typeof rec?.error === 'string'
      ? rec.error
      : status === 0
        ? 'network_error'
        : `http_${status}`;

  let message = typeof rec?.message === 'string' && rec.message.trim() ? rec.message : '';
  if (!message && Array.isArray(rec?.issues) && rec.issues.length > 0) {
    const first = rec.issues[0] as { message?: unknown } | null;
    if (first && typeof first.message === 'string' && first.message.trim()) {
      message = first.message;
    }
  }
  if (!message) {
    message =
      status === 0
        ? 'Network error while contacting API.'
        : status === 401
          ? 'Sign in required.'
          : status === 403
            ? 'You do not have permission to perform this action.'
            : fallback;
  }
  return { ok: false, status, error, message };
}

async function apiRequest<T>(
  url: string,
  init: RequestInit,
  fallbackMessage: string,
  fetchFn: typeof fetch = fetch,
): Promise<{ ok: true; data: T } | MaintainerApiError> {
  try {
    const res = await fetchFn(url, {
      ...init,
      credentials: 'same-origin',
      headers: {
        accept: 'application/json',
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...(init.headers ?? {}),
      },
    });
    const body = await readJsonSafe(res);
    if (!res.ok) {
      return formatError(res.status, body, fallbackMessage);
    }
    return { ok: true, data: (body ?? {}) as T };
  } catch {
    return formatError(0, null, fallbackMessage);
  }
}

/** Fetch public maintainer metadata overrides for a listing via `GET /api/author-meta`. */
export async function fetchAuthorMeta(
  base: string,
  subjectUrl: string,
  fetchFn: typeof fetch = fetch,
): Promise<FetchAuthorMetaResult> {
  const prefix = normalizeBase(base);
  const url = `${prefix}/api/author-meta?subjectUrl=${encodeURIComponent(subjectUrl)}`;
  const res = await apiRequest<{ authorMeta?: AuthorMetaEntry | null }>(
    url,
    { method: 'GET' },
    'Failed to load maintainer metadata.',
    fetchFn,
  );
  if (!res.ok) return res;
  return { ok: true, authorMeta: res.data.authorMeta ?? null };
}

/** Save maintainer metadata overrides via `PUT /api/author-meta`. */
export async function saveAuthorMeta(
  base: string,
  payload: SaveAuthorMetaPayload,
  fetchFn: typeof fetch = fetch,
): Promise<SaveAuthorMetaResult> {
  const prefix = normalizeBase(base);
  const res = await apiRequest<{ atUri?: string; authorMeta: AuthorMetaEntry }>(
    `${prefix}/api/author-meta`,
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    },
    'Failed to save maintainer metadata.',
    fetchFn,
  );
  if (!res.ok) return res;
  return {
    ok: true,
    atUri: res.data.atUri ?? '',
    authorMeta: res.data.authorMeta,
  };
}

/** Submit a listing ownership or replacement petition via `POST /api/petitions`. */
export async function submitPetition(
  base: string,
  payload: SubmitPetitionPayload,
  fetchFn: typeof fetch = fetch,
): Promise<SubmitPetitionResult> {
  const prefix = normalizeBase(base);
  const res = await apiRequest<{ petition: PetitionEntry }>(
    `${prefix}/api/petitions`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    'Failed to submit petition.',
    fetchFn,
  );
  if (!res.ok) return res;
  return { ok: true, petition: res.data.petition };
}

/** Fetch petitions for the admin/ops queue via `GET /api/admin/petitions`. */
export async function fetchAdminPetitions(
  base: string,
  status: AdminPetitionStatusFilter = 'pending',
  fetchFn: typeof fetch = fetch,
): Promise<FetchAdminPetitionsResult> {
  const prefix = normalizeBase(base);
  const url = `${prefix}/api/admin/petitions?status=${encodeURIComponent(status)}`;
  const res = await apiRequest<{ petitions?: AdminPetitionEntry[] }>(
    url,
    { method: 'GET' },
    'Failed to load petitions.',
    fetchFn,
  );
  if (!res.ok) return res;
  return { ok: true, petitions: res.data.petitions ?? [] };
}

/** Approve or deny a pending petition via `POST /api/admin/petitions/:id/resolve`. */
export async function resolveAdminPetition(
  base: string,
  id: string,
  decision: PetitionDecision,
  fetchFn: typeof fetch = fetch,
): Promise<ResolveAdminPetitionResult> {
  const prefix = normalizeBase(base);
  const url = `${prefix}/api/admin/petitions/${encodeURIComponent(id)}/resolve`;
  const res = await apiRequest<{ id?: string; status?: PetitionStatus }>(
    url,
    {
      method: 'POST',
      body: JSON.stringify({ decision }),
    },
    'Failed to resolve petition.',
    fetchFn,
  );
  if (!res.ok) return res;
  return {
    ok: true,
    id: res.data.id ?? id,
    status: res.data.status ?? decision,
  };
}

/** Fetch private help requests for a resource via `GET /api/help-requests`. */
export async function fetchHelpRequests(
  base: string,
  resourceId: string,
  fetchFn: typeof fetch = fetch,
): Promise<{ ok: true; helpRequests: HelpRequestEntry[] } | MaintainerApiError> {
  const prefix = normalizeBase(base);
  const res = await apiRequest<{ helpRequests?: HelpRequestEntry[] }>(
    `${prefix}/api/help-requests?resourceId=${encodeURIComponent(resourceId)}`,
    { method: 'GET' },
    'Failed to load help requests.',
    fetchFn,
  );
  if (!res.ok) return res;
  return { ok: true, helpRequests: res.data.helpRequests ?? [] };
}

/** Submit a private help request for a resource via `POST /api/help-requests`. */
export async function createHelpRequest(
  base: string,
  payload: { resourceId: string; message: string },
  fetchFn: typeof fetch = fetch,
): Promise<{ ok: true; helpRequest: HelpRequestEntry } | MaintainerApiError> {
  const prefix = normalizeBase(base);
  const res = await apiRequest<{ helpRequest: HelpRequestEntry }>(
    `${prefix}/api/help-requests`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    'Failed to submit help request.',
    fetchFn,
  );
  if (!res.ok) return res;
  return { ok: true, helpRequest: res.data.helpRequest };
}

/** Fetch code review runs for a resource via `GET /api/code-review/runs`. */
export async function fetchCodeReviewRuns(
  base: string,
  resourceId: string,
  fetchFn: typeof fetch = fetch,
): Promise<{ ok: true; runs: CodeReviewRunEntry[] } | MaintainerApiError> {
  const prefix = normalizeBase(base);
  const res = await apiRequest<{ runs?: CodeReviewRunEntry[] }>(
    `${prefix}/api/code-review/runs?resourceId=${encodeURIComponent(resourceId)}`,
    { method: 'GET' },
    'Failed to load code review runs.',
    fetchFn,
  );
  if (!res.ok) return res;
  return { ok: true, runs: res.data.runs ?? [] };
}

/** Queue a branch, release, or manual code review run via `POST /api/code-review/runs`. */
export async function queueCodeReviewRun(
  base: string,
  payload: {
    resourceId: string;
    triggerKind: 'branch' | 'release' | 'manual';
    ref?: string;
    checks?: CodeReviewCheckType[];
  },
  fetchFn: typeof fetch = fetch,
): Promise<{ ok: true; run: CodeReviewRunEntry } | MaintainerApiError> {
  const prefix = normalizeBase(base);
  const res = await apiRequest<{ run: CodeReviewRunEntry }>(
    `${prefix}/api/code-review/runs`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    'Failed to queue code review run.',
    fetchFn,
  );
  if (!res.ok) return res;
  return { ok: true, run: res.data.run };
}
