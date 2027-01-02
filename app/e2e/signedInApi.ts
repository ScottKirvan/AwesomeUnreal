import { readFileSync } from 'node:fs';
import type { GitHubLinkSummary, MeResponse } from '../src/lib/authLoginUi.js';
import type { PermissionDecisions } from '../src/lib/permissionDecisions.js';
import type { Page, Route } from './pageErrors.js';

/** The body `GET /api/me` answers with (worker/src/auth/routes.ts `handleApiMe`). */
export type MeBody =
  | { authenticated: false; user: null }
  | {
      authenticated: true;
      user: Required<Pick<MeResponse, 'did' | 'handle' | 'pdsUrl' | 'roles'>> &
        Pick<MeResponse, 'displayName' | 'avatarUrl'> & { githubLink: GitHubLinkSummary | null; can: PermissionDecisions };
    };

type SignedInUser = Extract<MeBody, { authenticated: true }>['user'];

// The Worker's real answers, one per kind of account; worker/test/meDecisions.test.ts fails
// when they differ from what the Worker says now.
const ME_RESPONSES = JSON.parse(
  readFileSync(new URL('../../worker/test/fixtures/me-responses.json', import.meta.url), 'utf8'),
) as Record<string, MeBody>;

export type MeAccount =
  | 'member'
  | 'maintainer'
  | 'editor'
  | 'mod'
  | 'ops-petitions'
  | 'ops-backend'
  | 'ops-reports'
  | 'ops-mod'
  | 'ops-edit'
  | 'ops-user_edit'
  | 'ops-data_mgmt'
  | 'admin'
  | 'owner';

export const SIGNED_OUT: MeBody = ME_RESPONSES['signed-out'];

export const MEMBER_DID = 'did:plc:member1';

/**
 * A signed-in answer with the roles and decisions the Worker gives `as` (default: a member).
 * `roles` may be overridden for display; access follows `as` alone.
 */
export function signedInAs({ as = 'member', ...user }: Partial<SignedInUser> & { as?: MeAccount } = {}): MeBody {
  const answer = ME_RESPONSES[as];
  if (!answer?.user) throw new Error(`no signed-in /api/me fixture for ${as}`);
  return {
    authenticated: true,
    user: {
      did: MEMBER_DID,
      handle: 'dev.example.com',
      pdsUrl: 'https://pds.example.com',
      githubLink: null,
      roles: answer.user.roles,
      can: answer.user.can,
      ...user,
    },
  };
}

export interface ApiRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  body: unknown;
}

export interface ApiAnswer {
  status?: number;
  json: unknown;
}

/** Answers keyed by `"METHOD /api/path"`; returning undefined falls through to a 404. */
export type ApiHandlers = Record<string, (request: ApiRequest) => ApiAnswer | undefined>;

export interface StubbedApi {
  /** Every API request the page made, in order. */
  requests: ApiRequest[];
  /** Requests no handler answered (each got the Worker's 404 `not_found`). */
  unanswered: ApiRequest[];
}

function readBody(postData: string | null): unknown {
  if (!postData) return null;
  try {
    return JSON.parse(postData);
  } catch {
    return postData;
  }
}

/** Sets the `au_signed_in=1` hint cookie the Worker sets beside the session cookie. */
export async function setSignedInHint(page: Page, origin: string): Promise<void> {
  await page.context().addCookies([{ name: 'au_signed_in', value: '1', url: origin }]);
}

export async function stubApi(page: Page, origin: string, handlers: ApiHandlers): Promise<StubbedApi> {
  const stubbed: StubbedApi = { requests: [], unanswered: [] };
  await page.route(
    (url) => url.origin === origin && url.pathname.startsWith('/api/'),
    async (route: Route) => {
      const request = route.request();
      const url = new URL(request.url());
      const entry: ApiRequest = {
        method: request.method(),
        path: url.pathname,
        query: url.searchParams,
        body: request.method() === 'POST' && url.pathname === '/api/profile/media' ? null : readBody(request.postData()),
      };
      stubbed.requests.push(entry);
      const answer = handlers[`${entry.method} ${entry.path}`]?.(entry);
      if (!answer) {
        stubbed.unanswered.push(entry);
        await route.fulfill({ status: 404, json: { error: 'not_found' } });
        return;
      }
      await route.fulfill({ status: answer.status ?? 200, json: answer.json });
    },
  );
  return stubbed;
}

export const sentTo = (stubbed: StubbedApi, method: string, path: string): ApiRequest[] =>
  stubbed.requests.filter((r) => r.method === method && r.path === path);
