import { describe, expect, it } from 'vitest';
import { refuseCrossSiteWrite } from '../src/auth/crossSiteWrites.js';
import type { AuthEnv } from '../src/auth/routes.js';
import { sessionCookieName } from '../src/auth/session.js';
import { handle } from '../src/index.js';

const ORIGIN = 'https://awesomeunreal.scottkirvan.com';
const SIBLING = 'https://staging.awesomeunreal.scottkirvan.com';
const SESSION = `${sessionCookieName(ORIGIN)}=signed-session-token`;

function request(
  method: string,
  options: { origin?: string | null; cookie?: string | null; type?: string; body?: string } = {},
): Request {
  const headers = new Headers();
  const origin = options.origin === undefined ? ORIGIN : options.origin;
  if (origin !== null) headers.set('origin', origin);
  const cookie = options.cookie === undefined ? SESSION : options.cookie;
  if (cookie !== null) headers.set('cookie', cookie);
  if (options.type) headers.set('content-type', options.type);
  return new Request(`${ORIGIN}/api/reviews`, { method, headers, body: options.body });
}

async function refusal(req: Request, options?: { acceptsRawBody?: boolean }) {
  const response = await refuseCrossSiteWrite(req, options);
  return response ? { status: response.status, error: ((await response.json()) as { error: string }).error } : null;
}

describe('refuseCrossSiteWrite', () => {
  describe('given a write that carries the session cookie', () => {
    it('given it comes from the site itself with a JSON body, then it is allowed', async () => {
      expect(await refusal(request('POST', { type: 'application/json', body: '{}' }))).toBeNull();
    });

    it.each([
      ['a sibling subdomain', SIBLING],
      ['another site', 'https://evil.example'],
      ['an opaque origin', 'null'],
      ['no Origin header at all', null],
    ])('given it comes from %s, then it is refused as cross-origin', async (_label, origin) => {
      expect(await refusal(request('POST', { origin, type: 'application/json', body: '{}' }))).toEqual({
        status: 403,
        error: 'cross_origin',
      });
    });

    it.each(['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x'])(
      'given a %s body, then it is refused, since a page on another site can send those without asking first',
      async (type) => {
        expect(await refusal(request('POST', { type, body: 'x' }))).toEqual({ status: 415, error: 'unsupported_media_type' });
      },
    );

    it('given a body with no content type, then it is refused', async () => {
      const req = request('PUT', { body: '{}' });
      req.headers.delete('content-type');
      expect(await refusal(req)).toEqual({ status: 415, error: 'unsupported_media_type' });
    });

    it('given a route that takes a raw upload, then a non-JSON body from the site itself is allowed', async () => {
      expect(await refusal(request('POST', { type: 'image/png', body: 'png' }), { acceptsRawBody: true })).toBeNull();
    });

    it('given a delete with no body from the site itself, then it is allowed', async () => {
      expect(await refusal(request('DELETE'))).toBeNull();
    });

    it.each(['POST', 'DELETE'])(
      'given a %s from the site itself whose body is empty but present, as the Workers runtime delivers a browser write sent without one, then it is allowed',
      async (method) => {
        expect(await refusal(request(method, { body: '' }))).toBeNull();
      },
    );
  });

  it('given a read, then it is allowed from anywhere', async () => {
    expect(await refusal(request('GET', { origin: 'https://evil.example' }))).toBeNull();
  });

  it('given a write without the session cookie, such as an API key client, then it is left to the route', async () => {
    expect(await refusal(request('POST', { origin: null, cookie: null, type: 'application/json', body: '{}' }))).toBeNull();
    expect(await refusal(request('POST', { origin: 'https://evil.example', cookie: 'other=1', type: 'text/plain', body: 'x' }))).toBeNull();
  });
});

describe('every API write route', () => {
  const ctx = { waitUntil: () => {}, passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext;
  const unusedEnv = {} as AuthEnv;

  it.each([
    ['POST', '/api/reviews'],
    ['DELETE', '/api/stacks?atUri=at%3A%2F%2Fx'],
    ['PUT', '/api/profile'],
    ['POST', '/api/keys'],
    ['POST', '/api/webhooks/discord'],
    ['PUT', '/api/author-meta'],
    ['POST', '/oauth/logout'],
  ])('given a %s %s from a sibling subdomain with the session cookie, then it is refused before the route runs', async (method, path) => {
    const req = new Request(`${ORIGIN}${path}`, {
      method,
      headers: { origin: SIBLING, cookie: SESSION, 'content-type': 'application/json' },
      body: method === 'DELETE' ? undefined : '{}',
    });
    const response = await handle(req, unusedEnv, ctx, {} as Cache);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: 'cross_origin' });
  });

  it('given a text/plain POST from the site itself with the session cookie, then it is refused before the route runs', async () => {
    const req = new Request(`${ORIGIN}/api/votes`, {
      method: 'POST',
      headers: { origin: ORIGIN, cookie: SESSION, 'content-type': 'text/plain' },
      body: '{"subjectUrl":"https://github.com/a/b","value":1}',
    });
    const response = await handle(req, unusedEnv, ctx, {} as Cache);
    expect(response.status).toBe(415);
  });

  it('given a signed-in member presses Log out, when the site posts /oauth/logout with no body, then they are signed out', async () => {
    const req = new Request(`${ORIGIN}/oauth/logout`, {
      method: 'POST',
      headers: { origin: ORIGIN, cookie: SESSION },
      body: '',
    });
    const response = await handle(req, unusedEnv, ctx, {} as Cache);
    expect(response.status).toBe(200);
    expect(response.headers.getSetCookie().join('\n')).toMatch(/Max-Age=0/);
  });
});
