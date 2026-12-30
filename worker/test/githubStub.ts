import { generateKeyPairSync, verify } from 'node:crypto';
import { APP_INSTALLATION_REPO, GITHUB_API, type Outbound } from '../src/github.js';

export const CLIENT_ID = 'Iv23liSubmissionAppTest';
export const INSTALLATION_ID = 4242;
export const INSTALLATION_TOKEN = 'ghs_installationTokenForTests';

// A fresh App key, in the PKCS#1 PEM GitHub hands out.
export function appKey(): { privateKey: string; publicKey: string } {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  return { privateKey, publicKey };
}

export interface GitHubRequest {
  method: string;
  path: string;
  authorization: string | null;
  body: unknown;
}

export interface RepositoryAnswer {
  status?: number;
  name?: unknown;
  description?: unknown;
}

// Stands in for api.github.com as its docs describe it: the App JWT (RS256, signed by the
// App's key, iss = client ID) finds the installation and exchanges it for an installation
// token; a repository answers with or without a token. Anything else is a 404.
export function githubStub(options: {
  publicKey?: string;
  repositories?: Record<string, RepositoryAnswer | (() => Promise<Response>)>;
  installation?: () => Response;
  // The repository the App is installed on and its client ID: the submission App's by default.
  installationRepo?: string;
  clientId?: string;
  // Answers POST /repos/{installationRepo}/actions/workflows/{id}/dispatches (204 by default).
  dispatch?: () => Response;
  tokenExpiresAt?: () => string;
  now?: () => number;
}) {
  const requests: GitHubRequest[] = [];
  const validJwt = (authorization: string | null): boolean => {
    if (!options.publicKey || !authorization?.startsWith('Bearer ')) return false;
    const [header, payload, signature] = authorization.slice('Bearer '.length).split('.');
    if (!header || !payload || !signature) return false;
    const decode = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString()) as Record<string, unknown>;
    const signed = verify('RSA-SHA256', Buffer.from(`${header}.${payload}`), options.publicKey, Buffer.from(signature, 'base64url'));
    const { alg } = decode(header);
    const { iss, iat, exp } = decode(payload) as { iss?: string; iat: number; exp: number };
    const seconds = Math.floor((options.now?.() ?? Date.now()) / 1000);
    return signed && alg === 'RS256' && iss === (options.clientId ?? CLIENT_ID) && iat <= seconds && exp > seconds && exp - iat <= 600;
  };

  const outbound: Outbound = async (url, init) => {
    if (!url.startsWith(`${GITHUB_API}/`)) throw new Error(`unexpected request to ${url}`);
    const path = url.slice(GITHUB_API.length);
    const headers = new Headers(init.headers);
    const authorization = headers.get('authorization');
    requests.push({ method: init.method ?? 'GET', path, authorization, body: init.body ? JSON.parse(String(init.body)) : undefined });
    if (init.signal?.aborted) throw init.signal.reason;
    const installedOn = options.installationRepo ?? APP_INSTALLATION_REPO;
    if (new RegExp(`^/repos/${installedOn}/actions/workflows/[^/]+\\.yml/dispatches$`).test(path) && init.method === 'POST') {
      if (authorization !== `Bearer ${INSTALLATION_TOKEN}`) return Response.json({ message: 'Bad credentials' }, { status: 401 });
      return options.dispatch?.() ?? new Response(null, { status: 204 });
    }
    if (path === `/repos/${installedOn}/installation`) {
      if (!validJwt(authorization)) return Response.json({ message: 'A JSON web token could not be decoded' }, { status: 401 });
      return options.installation?.() ?? Response.json({ id: INSTALLATION_ID });
    }
    if (path === `/app/installations/${INSTALLATION_ID}/access_tokens` && init.method === 'POST') {
      if (!validJwt(authorization)) return Response.json({ message: 'A JSON web token could not be decoded' }, { status: 401 });
      const expiresAt = options.tokenExpiresAt?.() ?? new Date((options.now?.() ?? Date.now()) + 3600_000).toISOString();
      return Response.json({ token: INSTALLATION_TOKEN, expires_at: expiresAt }, { status: 201 });
    }
    const repository = /^\/repos\/([^/]+)\/([^/]+)$/.exec(path);
    if (repository) {
      if (authorization !== null && authorization !== `Bearer ${INSTALLATION_TOKEN}`) {
        return Response.json({ message: 'Bad credentials' }, { status: 401 });
      }
      // GitHub's owner and repo parameters are not case-sensitive.
      const asked = `${repository[1]}/${repository[2]}`.toLowerCase();
      const answer = Object.entries(options.repositories ?? {}).find(([fullName]) => fullName.toLowerCase() === asked)?.[1];
      if (typeof answer === 'function') return answer();
      if (!answer || answer.status === 404) return Response.json({ message: 'Not Found' }, { status: 404 });
      if (answer.status) return Response.json({ message: 'error' }, { status: answer.status });
      return Response.json({ id: 1, name: answer.name, full_name: `${repository[1]}/${answer.name}`, description: answer.description, private: false });
    }
    return Response.json({ message: 'Not Found' }, { status: 404 });
  };
  return { outbound, requests };
}
