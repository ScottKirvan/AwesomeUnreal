import { characterCount, joinLines, SUBMISSION_LIMITS } from '../../app/src/lib/submissionForm.js';

export const GITHUB_API = 'https://api.github.com';
// The submission GitHub App is installed only on the Data Fork (cloudflare.md §5).
export const APP_INSTALLATION_REPO = 'ScottKirvan/awesome-unreal';
export const GITHUB_TIMEOUT_MS = 5000;
// An installation token lasts an hour; one this close to expiring is replaced.
export const TOKEN_REFRESH_MARGIN_MS = 5 * 60 * 1000;

export type Outbound = (url: string, init: RequestInit) => Promise<Response>;

export interface GitHubApp {
  clientId: string;
  privateKey: string;
}

export interface Repository {
  name: string;
  description: string;
}

// Where an App is installed and the least its installation token needs there. A token is
// narrowed to that one repository and those permissions.
export interface InstallationScope {
  repository: string;
  permissions: Record<string, 'read' | 'write'>;
}

// Public repositories need no permission; the token is narrowed to the least it can hold.
export const SUBMISSION_SCOPE: InstallationScope = { repository: APP_INSTALLATION_REPO, permissions: { metadata: 'read' } };

export class GitHubError extends Error {
  constructor(readonly step: 'installation' | 'token' | 'repository' | 'dispatch', readonly status: number) {
    super(`GitHub ${step} request failed with status ${status}`);
  }
}

// Per App and repository, so two Apps never share a token.
const cachedTokens = new Map<string, { token: string; refreshAt: number }>();

export function forgetInstallationToken(): void {
  cachedTokens.clear();
}

function headers(bearer: string | null): Record<string, string> {
  return {
    accept: 'application/vnd.github+json',
    'user-agent': 'AwesomeUnreal-submission',
    'x-github-api-version': '2022-11-28',
    ...(bearer !== null && { authorization: `Bearer ${bearer}` }),
  };
}

export async function call(
  outbound: Outbound,
  step: GitHubError['step'],
  path: string,
  bearer: string | null,
  signal: AbortSignal,
  body?: unknown,
): Promise<Record<string, unknown>> {
  const response = await outbound(`${GITHUB_API}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...headers(bearer), ...(body !== undefined && { 'content-type': 'application/json' }) },
    signal,
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new GitHubError(step, response.status);
  }
  if (response.status === 204) return {};
  const json: unknown = await response.json().catch(() => undefined);
  if (typeof json !== 'object' || json === null) throw new GitHubError(step, response.status);
  return json as Record<string, unknown>;
}

// The installation token, exchanged as report-relay's fileIssue does, then kept for its
// lifetime (cloudflare.md §7).
export async function installationToken(
  app: GitHubApp,
  outbound: Outbound,
  signal: AbortSignal,
  now: number,
  scope: InstallationScope = SUBMISSION_SCOPE,
): Promise<string> {
  const cacheKey = `${app.clientId} ${scope.repository}`;
  const cached = cachedTokens.get(cacheKey);
  if (cached && now < cached.refreshAt) return cached.token;
  const jwt = await createAppJwt(app.clientId, app.privateKey, now);
  const installation = await call(outbound, 'installation', `/repos/${scope.repository}/installation`, jwt, signal);
  if (typeof installation.id !== 'number') throw new GitHubError('installation', 200);
  const access = await call(outbound, 'token', `/app/installations/${installation.id}/access_tokens`, jwt, signal, {
    repositories: [scope.repository.split('/')[1]],
    permissions: scope.permissions,
  });
  if (typeof access.token !== 'string') throw new GitHubError('token', 201);
  const expiresAt = typeof access.expires_at === 'string' ? Date.parse(access.expires_at) : NaN;
  if (Number.isFinite(expiresAt)) cachedTokens.set(cacheKey, { token: access.token, refreshAt: expiresAt - TOKEN_REFRESH_MARGIN_MS });
  return access.token;
}

const acceptableName = (name: unknown): name is string =>
  typeof name === 'string' && name.trim() !== '' && characterCount(name) <= SUBMISSION_LIMITS.name && !/\p{Cc}/u.test(name);

// GET /repos/{owner}/{repo} with the App's installation token. Any failure is null, so the
// caller can fall back: GitHub being unavailable never blocks a submission.
export async function readRepository(
  owner: string,
  repo: string,
  app: GitHubApp,
  outbound: Outbound,
  now: number = Date.now(),
  timeoutMs: number = GITHUB_TIMEOUT_MS,
): Promise<Repository | null> {
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const token = await installationToken(app, outbound, signal, now);
    const found = await call(outbound, 'repository', `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, token, signal);
    if (!acceptableName(found.name)) return null;
    const description = typeof found.description === 'string' ? joinLines(found.description).trim() : '';
    return { name: found.name, description };
  } catch {
    return null;
  }
}

export function configuredApp(env: { GITHUB_APP_CLIENT_ID?: string; GITHUB_APP_PRIVATE_KEY?: string }): GitHubApp | null {
  const clientId = env.GITHUB_APP_CLIENT_ID?.trim();
  const privateKey = env.GITHUB_APP_PRIVATE_KEY;
  return clientId && privateKey ? { clientId, privateKey } : null;
}

// From here to the end of the file: report-relay's GitHub App auth
// (ScottKirvan/report-relay, src/github.ts at 18c0eb3a3379af2270a640a8cb69ced08e80f9f1), unchanged.
export async function createAppJwt(clientId: string, privateKeyPem: string, now: number): Promise<string> {
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToPkcs8(privateKeyPem),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  // GitHub allows at most 10 minutes and advises backdating iat for clock drift.
  const seconds = Math.floor(now / 1000);
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64url(JSON.stringify({ iat: seconds - 60, exp: seconds + 540, iss: clientId }));
  const signingInput = `${header}.${payload}`;
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(signingInput));
  return `${signingInput}.${base64url(new Uint8Array(signature))}`;
}

// GitHub downloads App keys as PKCS#1 ("BEGIN RSA PRIVATE KEY"); Web Crypto only imports PKCS#8.
export function pemToPkcs8(pem: string): Uint8Array<ArrayBuffer> {
  const normalized = pem.replace(/\\n/g, '\n').trim();
  const match = /^-----BEGIN (RSA )?PRIVATE KEY-----([\s\S]+?)-----END (RSA )?PRIVATE KEY-----$/.exec(normalized);
  if (!match || match[1] !== match[3]) throw new Error('GITHUB_APP_PRIVATE_KEY is not a PEM private key');
  const der = Uint8Array.from(atob(match[2]!.replace(/\s+/g, '')), (c) => c.charCodeAt(0));
  return match[1] ? wrapPkcs1(der) : der;
}

const RSA_ALGORITHM_IDENTIFIER = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00];

function wrapPkcs1(pkcs1: Uint8Array): Uint8Array<ArrayBuffer> {
  const version = [0x02, 0x01, 0x00];
  const octetString = [0x04, ...derLength(pkcs1.length), ...pkcs1];
  const content = [...version, ...RSA_ALGORITHM_IDENTIFIER, ...octetString];
  return Uint8Array.from([0x30, ...derLength(content.length), ...content]);
}

function derLength(length: number): number[] {
  if (length < 0x80) return [length];
  const bytes: number[] = [];
  for (let n = length; n > 0; n >>= 8) bytes.unshift(n & 0xff);
  return [0x80 | bytes.length, ...bytes];
}

function base64url(input: string | Uint8Array): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
