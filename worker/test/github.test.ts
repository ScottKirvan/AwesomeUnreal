import { createPrivateKey } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  APP_INSTALLATION_REPO,
  configuredApp,
  forgetInstallationToken,
  GITHUB_TIMEOUT_MS,
  type Outbound,
  pemToPkcs8,
  readRepository,
} from '../src/github.js';
import { appKey, CLIENT_ID, githubStub, INSTALLATION_ID, INSTALLATION_TOKEN } from './githubStub.js';

const key = appKey();
const app = { clientId: CLIENT_ID, privateKey: key.privateKey };
const ROPE = { 'someone/rope-physics': { name: 'Rope-Physics', description: 'Verlet rope\nsimulation for UE5.' } };

beforeEach(() => forgetInstallationToken());

describe('given no GitHub App configured', () => {
  it('when a repository is read, then GitHub is asked once without a token, and its name and description come back', async () => {
    const github = githubStub({ repositories: ROPE });

    expect(await readRepository('someone', 'rope-physics', null, github.outbound)).toEqual({
      name: 'Rope-Physics',
      description: 'Verlet rope simulation for UE5.',
    });
    expect(github.requests).toEqual([{ method: 'GET', path: '/repos/someone/rope-physics', authorization: null, body: undefined }]);
  });

  it.each([
    ['a rate limit', { status: 403 }],
    ['a secondary rate limit', { status: 429 }],
    ['a server error', { status: 502 }],
    ['a missing repository', { status: 404 }],
    ['an answer without a name', { description: 'x' }],
    ['a name over 100 characters', { name: 'n'.repeat(101) }],
  ])('when GitHub answers with %s, then the read is null, not an error', async (_label, answer) => {
    const github = githubStub({ repositories: { 'someone/rope-physics': answer } });

    expect(await readRepository('someone', 'rope-physics', null, github.outbound)).toBeNull();
  });

  it('when the request fails, then the read is null', async () => {
    const failing: Outbound = () => Promise.reject(new TypeError('fetch failed'));

    expect(await readRepository('someone', 'rope-physics', null, failing)).toBeNull();
  });

  it('when GitHub never answers, then the read is null once the deadline passes', async () => {
    const hanging: Outbound = (_url, init) =>
      new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(init.signal?.reason)));

    const started = Date.now();
    expect(await readRepository('someone', 'rope-physics', null, hanging)).toBeNull();
    expect(Date.now() - started).toBeLessThan(GITHUB_TIMEOUT_MS + 2000);
  });

  it('when the repository has no description, then the description is empty', async () => {
    const github = githubStub({ repositories: { 'someone/rope-physics': { name: 'Rope-Physics', description: null } } });

    expect(await readRepository('someone', 'rope-physics', null, github.outbound)).toEqual({ name: 'Rope-Physics', description: '' });
  });
});

describe('given the GitHub App configured with its client ID and private key', () => {
  it('when a repository is read, then an App JWT finds the installation, is exchanged for an installation token, and the token reads the repository', async () => {
    const github = githubStub({ publicKey: key.publicKey, repositories: ROPE });

    expect(await readRepository('someone', 'rope-physics', app, github.outbound)).toEqual({
      name: 'Rope-Physics',
      description: 'Verlet rope simulation for UE5.',
    });
    expect(github.requests.map((r) => `${r.method} ${r.path}`)).toEqual([
      `GET /repos/${APP_INSTALLATION_REPO}/installation`,
      `POST /app/installations/${INSTALLATION_ID}/access_tokens`,
      'GET /repos/someone/rope-physics',
    ]);
    expect(github.requests[1].body).toEqual({ repositories: ['awesome-unreal'], permissions: { metadata: 'read' } });
    expect(github.requests[2].authorization).toBe(`Bearer ${INSTALLATION_TOKEN}`);
  });

  it('when a second repository is read within the hour, then the installation token is reused', async () => {
    const github = githubStub({ publicKey: key.publicKey, repositories: { ...ROPE, 'other/tool': { name: 'Tool', description: '' } } });

    await readRepository('someone', 'rope-physics', app, github.outbound);
    await readRepository('other', 'tool', app, github.outbound);

    expect(github.requests.map((r) => r.path)).toEqual([
      `/repos/${APP_INSTALLATION_REPO}/installation`,
      `/app/installations/${INSTALLATION_ID}/access_tokens`,
      '/repos/someone/rope-physics',
      '/repos/other/tool',
    ]);
  });

  it('when the installation token is within five minutes of expiring, then a new one is exchanged', async () => {
    let now = Date.parse('2026-12-26T12:00:00Z');
    const github = githubStub({ publicKey: key.publicKey, repositories: ROPE, now: () => now });

    await readRepository('someone', 'rope-physics', app, github.outbound, now);
    now += 56 * 60 * 1000;
    await readRepository('someone', 'rope-physics', app, github.outbound, now);

    expect(github.requests.filter((r) => r.path.endsWith('/access_tokens'))).toHaveLength(2);
  });

  it('when the key is not the App\'s, then GitHub refuses the JWT and the read is null', async () => {
    const github = githubStub({ publicKey: appKey().publicKey, repositories: ROPE });

    expect(await readRepository('someone', 'rope-physics', app, github.outbound)).toBeNull();
    expect(github.requests.map((r) => r.path)).toEqual([`/repos/${APP_INSTALLATION_REPO}/installation`]);
  });

  it('when the private key is not a PEM key, then the read is null and nothing is sent', async () => {
    const github = githubStub({ publicKey: key.publicKey, repositories: ROPE });

    expect(await readRepository('someone', 'rope-physics', { clientId: CLIENT_ID, privateKey: 'not a key' }, github.outbound)).toBeNull();
    expect(github.requests).toEqual([]);
  });

  it('when the App is not installed, then the read is null', async () => {
    const github = githubStub({ publicKey: key.publicKey, repositories: ROPE, installation: () => Response.json({ message: 'Not Found' }, { status: 404 }) });

    expect(await readRepository('someone', 'rope-physics', app, github.outbound)).toBeNull();
  });
});

describe('configuredApp', () => {
  it('given both secrets, then it is the App', () => {
    expect(configuredApp({ GITHUB_APP_CLIENT_ID: CLIENT_ID, GITHUB_APP_PRIVATE_KEY: 'pem' })).toEqual({ clientId: CLIENT_ID, privateKey: 'pem' });
  });

  it.each([
    [{}],
    [{ GITHUB_APP_CLIENT_ID: CLIENT_ID }],
    [{ GITHUB_APP_PRIVATE_KEY: 'pem' }],
    [{ GITHUB_APP_CLIENT_ID: ' ', GITHUB_APP_PRIVATE_KEY: 'pem' }],
  ])('given %j, then no App is configured', (env) => {
    expect(configuredApp(env)).toBeNull();
  });
});

describe('pemToPkcs8', () => {
  it('given the PKCS#1 key GitHub hands out, with its line breaks escaped as a secret often stores them, then it is the same key as PKCS#8', () => {
    const escaped = key.privateKey.trim().replace(/\n/g, '\\n');
    const pkcs8 = createPrivateKey(key.privateKey).export({ type: 'pkcs8', format: 'der' });

    expect(Buffer.from(pemToPkcs8(escaped))).toEqual(pkcs8);
  });

  it('given a PKCS#8 key, then it is unchanged', () => {
    const pkcs8Pem = createPrivateKey(key.privateKey).export({ type: 'pkcs8', format: 'pem' }).toString();

    expect(Buffer.from(pemToPkcs8(pkcs8Pem))).toEqual(createPrivateKey(key.privateKey).export({ type: 'pkcs8', format: 'der' }));
  });
});
