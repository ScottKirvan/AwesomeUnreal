import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import worker from '../src/index.js';

function envWithAssets(response = new Response('from assets', { status: 200 })) {
  const fetch = vi.fn(async (_request: Request) => response.clone());
  // Only fetch is used; a Fetcher's other members (connect) are not, and no route uses DB or BUCKET yet.
  const env = { ASSETS: { fetch } as unknown as Fetcher, DB: {} as D1Database, BUCKET: {} as R2Bucket } satisfies Env;
  return { env, fetch };
}

describe('Worker Env', () => {
  it('then DB is typed as the D1 binding', () => {
    expectTypeOf<Env['DB']>().toEqualTypeOf<D1Database>();
  });

  it('then BUCKET is typed as the R2 binding', () => {
    expectTypeOf<Env['BUCKET']>().toEqualTypeOf<R2Bucket>();
  });
});

describe('Worker fetch handler', () => {
  it('given GET /api/health, then the Worker answers it without touching static assets', async () => {
    const { env, fetch } = envWithAssets();

    const response = await worker.fetch(new Request('http://localhost/api/health'), env);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toMatch(/^application\/json/);
    expect(await response.json()).toEqual({ status: 'ok' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('given HEAD /api/health, then the Worker answers 200', async () => {
    const { env, fetch } = envWithAssets();

    const response = await worker.fetch(
      new Request('http://localhost/api/health', { method: 'HEAD' }),
      env,
    );

    expect(response.status).toBe(200);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('given a non-GET request to /api/health, then it is rejected with 405 and an Allow header', async () => {
    const { env } = envWithAssets();

    const response = await worker.fetch(
      new Request('http://localhost/api/health', { method: 'POST' }),
      env,
    );

    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('GET, HEAD');
  });

  it('given an unknown /api/ path, then the Worker answers a JSON 404 instead of an asset', async () => {
    const { env, fetch } = envWithAssets();

    const response = await worker.fetch(new Request('http://localhost/api/nope'), env);

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'not_found' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('given a URL ending in .html, then assets are asked for the same file by its clean URL, keeping the query', async () => {
    const { env, fetch } = envWithAssets();

    const response = await worker.fetch(
      new Request('http://localhost/AwesomeUnreal/app/readmes/some-id.html?x=1'),
      env,
    );

    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch.mock.calls[0][0].url).toBe('http://localhost/AwesomeUnreal/app/readmes/some-id?x=1');
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('from assets');
  });

  it('given a URL ending in index.html, then assets are asked for its folder', async () => {
    const { env, fetch } = envWithAssets();

    await worker.fetch(new Request('http://localhost/AwesomeUnreal/app/index.html'), env);

    expect(fetch.mock.calls[0][0].url).toBe('http://localhost/AwesomeUnreal/app/');
  });

  it('given a .html request, then its method and headers are kept', async () => {
    const { env, fetch } = envWithAssets();

    await worker.fetch(
      new Request('http://localhost/a/b.html', { method: 'HEAD', headers: { 'if-none-match': '"x"' } }),
      env,
    );

    const forwarded = fetch.mock.calls[0][0];
    expect(forwarded.method).toBe('HEAD');
    expect(forwarded.headers.get('if-none-match')).toBe('"x"');
  });

  it('given any other path, then the request is handed to static assets unchanged', async () => {
    const notFound = new Response('404 page', { status: 404 });
    const { env, fetch } = envWithAssets(notFound);
    const request: Request<unknown, IncomingRequestCfProperties> = new Request(
      'http://localhost/AwesomeUnreal/app/missing',
    );

    const response = await worker.fetch(request, env);

    expect(fetch).toHaveBeenCalledWith(request);
    expect(response.status).toBe(404);
    expect(await response.text()).toBe('404 page');
  });
});
