import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { cached, CLIENT_CACHE_CONTROL, cacheKey, EDGE_CACHE_CONTROL } from '../src/cache.js';
import { sortItems } from '../../app/src/lib/sort.js';
import { catalogFilters, sortableItem, sortByPopularity, whereClause } from '../src/catalog.js';
import { parseCatalogQuery } from '../src/catalogQuery.js';
import { feedChannel } from '../src/feed.js';
import { conditional, ifNoneMatchHits, strongEtag } from '../src/http.js';
import worker, { handle } from '../src/index.js';
import { catalogRecords } from './catalogRecords.js';

// A Cache API stand-in keyed by URL, as caches.default keys GET requests.
class MemoryCache {
  readonly entries = new Map<string, Response>();
  match = vi.fn(async (key: Request) => this.entries.get(key.url)?.clone());
  put = vi.fn(async (key: Request, response: Response) => {
    if (key.method !== 'GET') throw new TypeError('Cache.put only accepts GET requests');
    this.entries.set(key.url, response.clone());
  });
}

function context() {
  const pending: Promise<unknown>[] = [];
  const ctx = {
    waitUntil: (promise: Promise<unknown>) => pending.push(promise),
    passThroughOnException: () => {},
    props: {},
  } as unknown as ExecutionContext;
  return { ctx, settled: () => Promise.all(pending) };
}

// A D1 stand-in that fails the test if any route touches it.
const untouchedDb = new Proxy({}, {
  get: () => {
    throw new Error('the database was used');
  },
}) as D1Database;

function envWithAssets(response = new Response('from assets', { status: 200 })) {
  const fetch = vi.fn(async (_request: Request) => response.clone());
  // Only fetch is used; a Fetcher's other members (connect) are not.
  const env = {
    ASSETS: { fetch } as unknown as Fetcher,
    DB: untouchedDb,
    BUCKET: {} as R2Bucket,
    MCP_RATE_LIMITER: {} as RateLimit,
    SUBMISSION_RATE_LIMITER: {} as RateLimit,
    OAUTH_RATE_LIMITER: {} as RateLimit,
    PREVIEW_RATE_LIMITER: {} as RateLimit,
    TURNSTILE_SITE_KEY: '1x00000000000000000000AA' as Env['TURNSTILE_SITE_KEY'],
    ACCESS_TEAM_DOMAIN: '' as Env['ACCESS_TEAM_DOMAIN'],
    ACCESS_AUD: '' as Env['ACCESS_AUD'],
    SITE_ENV: 'production',
  } satisfies Env;
  return { env, fetch };
}

function call(request: Request, env: Env, cache = new MemoryCache()): Promise<Response> {
  return handle(request, env, context().ctx, cache as unknown as Cache);
}

describe('Worker Env', () => {
  it('then DB is typed as the D1 binding', () => {
    expectTypeOf<Env['DB']>().toEqualTypeOf<D1Database>();
  });

  it('then BUCKET is typed as the R2 binding', () => {
    expectTypeOf<Env['BUCKET']>().toEqualTypeOf<R2Bucket>();
  });
});

describe('Worker default export', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('given a request, then it is handled with caches.default as the cache', async () => {
    const cache = new MemoryCache();
    vi.stubGlobal('caches', { default: cache });
    const { env } = envWithAssets();

    const response = await worker.fetch(new Request('http://localhost/api/health'), env, context().ctx);

    expect(await response.json()).toEqual({ status: 'ok' });
  });
});

describe('read API requests rejected before any lookup', () => {
  const routes = ['/api/catalog', '/api/resources/res-1', '/api/resources/res-1/images', '/api/images/img-1', '/feeds/rss.xml'];

  it.each(['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])('given %s to a read route, then 405 with Allow: GET, HEAD and a JSON error', async (method) => {
    const { env } = envWithAssets();
    for (const route of routes) {
      const response = await call(new Request(`http://localhost${route}`, { method }), env);
      expect(response.status, route).toBe(405);
      expect(response.headers.get('allow')).toBe('GET, HEAD');
      expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.json()).toEqual({ error: 'method_not_allowed' });
    }
  });

  it('given an invalid catalog parameter, then 400 names it in a JSON error', async () => {
    const { env } = envWithAssets();

    const response = await call(new Request('http://localhost/api/catalog?limit=100000'), env);

    expect(response.status).toBe(400);
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({
      error: 'invalid_parameter',
      parameter: 'limit',
      message: 'limit must be a whole number from 1 to 100',
    });
  });

  it('given an invalid parameter on the RSS feed, then the same 400 JSON error as the catalog, without the database or assets', async () => {
    const { env, fetch } = envWithAssets();

    const feed = await call(new Request('http://localhost/feeds/rss.xml?limit=100000'), env);
    const catalog = await call(new Request('http://localhost/api/catalog?limit=100000'), env);

    expect(feed.status).toBe(400);
    expect(feed.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(feed.headers.get('cache-control')).toBe('no-store');
    expect(await feed.json()).toEqual(await catalog.json());
    expect(fetch).not.toHaveBeenCalled();
  });

  it('given a HEAD request with an invalid parameter, then 400 with no body', async () => {
    const { env } = envWithAssets();

    const response = await call(new Request('http://localhost/api/catalog?sort=x', { method: 'HEAD' }), env);

    expect(response.status).toBe(400);
    expect(await response.text()).toBe('');
  });

  it('given a resource id that is not valid percent-encoding, then 400', async () => {
    const { env } = envWithAssets();

    const response = await call(new Request('http://localhost/api/resources/%E0%A4%A'), env);

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: 'invalid_parameter', parameter: 'id' });
  });

  it('given a path under a read route that is not a route, then a JSON 404', async () => {
    const { env } = envWithAssets();
    for (const route of ['/api/resources', '/api/resources/', '/api/resources/a/b', '/api/resources/a/images/x', '/api/catalog/x']) {
      const response = await call(new Request(`http://localhost${route}`), env);
      expect(response.status, route).toBe(404);
      expect(await response.json()).toEqual({ error: 'not_found' });
    }
  });
});

describe('cacheKey', () => {
  it('given a request URL, then the key is a GET for its path with the canonical search and the generation, on the same origin', () => {
    const key = cacheKey(new URL('https://example.test/api/catalog?sort=name&junk=1'), 'q=a&sort=name', 7);

    expect(key.method).toBe('GET');
    expect(key.url).toBe('https://example.test/api/catalog?q=a&sort=name&generation=7');
  });

  it('given a new generation, then the key changes', () => {
    const url = new URL('https://example.test/api/resources/x');
    expect(cacheKey(url, '', 1).url).not.toBe(cacheKey(url, '', 2).url);
  });
});

describe('cached', () => {
  const key = new Request('https://example.test/api/catalog?generation=1');

  it('given a miss, then the response is produced, stored for the edge lifetime, and sent with no-cache', async () => {
    const cache = new MemoryCache();
    const { ctx, settled } = context();
    const produce = vi.fn(async () => new Response('{"a":1}', { headers: { 'content-type': 'application/json' } }));

    const response = await cached(cache as unknown as Cache, ctx, key, produce);
    await settled();

    expect(produce).toHaveBeenCalledOnce();
    expect(await response.text()).toBe('{"a":1}');
    expect(response.headers.get('cache-control')).toBe(CLIENT_CACHE_CONTROL);
    const stored = cache.entries.get(key.url);
    expect(stored?.headers.get('cache-control')).toBe(EDGE_CACHE_CONTROL);
    expect(await stored?.text()).toBe('{"a":1}');
  });

  it('given a hit, then the stored body is sent with no-cache and nothing is produced', async () => {
    const cache = new MemoryCache();
    cache.entries.set(key.url, new Response('{"cached":true}', { headers: { 'cache-control': EDGE_CACHE_CONTROL } }));
    const produce = vi.fn(async () => new Response('fresh'));

    const response = await cached(cache as unknown as Cache, context().ctx, key, produce);

    expect(produce).not.toHaveBeenCalled();
    expect(await response.text()).toBe('{"cached":true}');
    expect(response.headers.get('cache-control')).toBe(CLIENT_CACHE_CONTROL);
  });

  it('given a response that is not 200, then it is not stored', async () => {
    const cache = new MemoryCache();
    const { ctx, settled } = context();

    const response = await cached(cache as unknown as Cache, ctx, key, async () => new Response('{}', { status: 404 }));
    await settled();

    expect(response.status).toBe(404);
    expect(cache.put).not.toHaveBeenCalled();
  });

  it('the edge lifetime is bounded, so an entry can never be served indefinitely', () => {
    expect(EDGE_CACHE_CONTROL).toMatch(/^public, max-age=\d+$/);
    expect(Number(/max-age=(\d+)/.exec(EDGE_CACHE_CONTROL)?.[1])).toBeLessThanOrEqual(3600);
  });
});

describe('catalog SQL', () => {
  function query(search: string) {
    const parsed = parseCatalogQuery(new URLSearchParams(search));
    if (!parsed.ok) throw new Error(parsed.message);
    return parsed.query;
  }

  it('given several filters, then each filter parameter number is shifted past the ones before it', () => {
    const where = whereClause([
      { sql: 'a IN (?1)', params: ['x'] },
      { sql: 'b = ?1 OR c = ?2 OR d = ?1', params: ['y', 'z'] },
    ]);
    expect(where).toEqual({ sql: 'a IN (?1) AND b = ?2 OR c = ?3 OR d = ?2', params: ['x', 'y', 'z'] });
  });

  it('given no parameters, then rejected and archived resources are filtered out, and nothing else', () => {
    expect(catalogFilters(query('')).map((f) => f.sql)).toEqual(["r.curation_status IS NOT 'rejected'", 'r.is_archived = 0']);
  });

  it('given showArchived=1, then only rejected resources are filtered out', () => {
    expect(catalogFilters(query('showArchived=1')).map((f) => f.sql)).toEqual(["r.curation_status IS NOT 'rejected'"]);
  });

  it('given a q of three or more characters, then it is one quoted FTS5 phrase, so FTS syntax in it is literal', () => {
    const [search] = catalogFilters(query('q=a"b OR c*')).slice(-1);
    expect(search.sql).toContain('resources_fts MATCH ?1');
    expect(search.params).toEqual(['"a""b or c*"']);
  });

  it('given a q shorter than three characters, then it is a GLOB pattern with its wildcards made literal', () => {
    const [search] = catalogFilters(query('q=*?')).slice(-1);
    expect(search.sql).toContain('search_name GLOB ?1');
    expect(search.params).toEqual(['*[*][?]*']);
    expect(catalogFilters(query('q=[%')).at(-1)?.params).toEqual(['*[[]%*']);
  });
});

describe('sortByPopularity', () => {
  it.each(['asc', 'desc'] as const)('given the 240-record catalog, then the %s order is the one the app sortItems gives', (dir) => {
    const items = catalogRecords(240).map((r, i) => sortableItem([
      r.id, r.githubStars, r.starsLastYear ?? null, r.githubForks, r.defaultBranchCommittedAt ?? null,
      r.lastPushedAt, r.repoCreatedAt, JSON.stringify(r.ueVersions), r.name,
      r.upluginMeta?.createdBy || r.githubOwner || null, r.fundingLinks.length > 0 ? 1 : 0, r.isArchived ? 1 : 0,
    ], i));
    const tied = [{ ...items[0], id: 'tie-a', order: 900 }, { ...items[0], id: 'tie-b', order: 901 }];
    const all = [...items, ...tied];

    expect(sortByPopularity(all, dir).map((i) => i.id)).toEqual(sortItems(all, 'popular', dir).map((i) => i.id));
  });
});

describe('sortableItem', () => {
  it('given a row, then it carries the fields the app puts on its catalog cards', () => {
    expect(sortableItem([
      'res-1', 120, 35, 7, '2026-10-30T09:00:00Z', '2026-11-01T10:00:00Z', '2019-04-02T08:00:00Z',
      '["UE5","5.7"]', 'Mixed Case', 'Maker', 1, 1,
    ], 4)).toEqual({
      id: 'res-1',
      order: 4,
      stars: 120,
      starsLastYear: 35,
      forks: 7,
      pushedAt: Date.parse('2026-10-30T09:00:00Z'),
      createdAt: Date.parse('2019-04-02T08:00:00Z'),
      ueScore: 507.5,
      name: 'mixed case',
      author: 'maker',
      sponsorable: 1,
      isArchived: true,
    });
  });

  it('given missing optional values, then they read as the app reads them', () => {
    expect(sortableItem(['r', 0, null, 0, null, '2020-01-01T00:00:00Z', null, '[]', 'n', null, 0, 0], 1)).toMatchObject({
      starsLastYear: undefined,
      pushedAt: Date.parse('2020-01-01T00:00:00Z'),
      createdAt: 0,
      ueScore: -1,
      author: '',
      isArchived: false,
    });
  });
});

describe('Worker fetch handler', () => {
  it('given GET /api/health, then the Worker answers it without touching static assets', async () => {
    const { env, fetch } = envWithAssets();

    const response = await call(new Request('http://localhost/api/health'), env);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toMatch(/^application\/json/);
    expect(await response.json()).toEqual({ status: 'ok' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('given HEAD /api/health, then the Worker answers 200', async () => {
    const { env, fetch } = envWithAssets();

    const response = await call(
      new Request('http://localhost/api/health', { method: 'HEAD' }),
      env,
    );

    expect(response.status).toBe(200);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('given a non-GET request to /api/health, then it is rejected with 405 and an Allow header', async () => {
    const { env } = envWithAssets();

    const response = await call(
      new Request('http://localhost/api/health', { method: 'POST' }),
      env,
    );

    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('GET, HEAD');
  });

  it('given an unknown /api/ path, then the Worker answers a JSON 404 instead of an asset', async () => {
    const { env, fetch } = envWithAssets();

    const response = await call(new Request('http://localhost/api/nope'), env);

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'not_found' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('given a URL ending in .html, then assets are asked for the same file by its clean URL, keeping the query', async () => {
    const { env, fetch } = envWithAssets();

    const response = await call(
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

    await call(new Request('http://localhost/AwesomeUnreal/app/index.html'), env);

    expect(fetch.mock.calls[0][0].url).toBe('http://localhost/AwesomeUnreal/app/');
  });

  it('given a .html request, then its method and headers are kept', async () => {
    const { env, fetch } = envWithAssets();

    await call(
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

    const response = await call(request, env);

    expect(fetch).toHaveBeenCalledWith(request);
    expect(response.status).toBe(404);
    expect(await response.text()).toBe('404 page');
  });
});

describe('ifNoneMatchHits', () => {
  const etag = '"abc"';

  it.each([
    ['the same tag', '"abc"'],
    ['the tag weakened by a proxy', 'W/"abc"'],
    ['a list holding the tag', '"x", W/"abc" ,"y"'],
    ['*', ' * '],
  ])('given %s, then it matches', (_label, header) => {
    expect(ifNoneMatchHits(header, etag)).toBe(true);
    expect(ifNoneMatchHits(header, `W/${etag}`)).toBe(true);
  });

  it.each([
    ['no header', null],
    ['another tag', '"abcd"'],
    ['an unquoted tag', 'abc'],
    ['an empty header', ''],
  ])('given %s, then it does not match', (_label, header) => {
    expect(ifNoneMatchHits(header, etag)).toBe(false);
  });
});

describe('conditional', () => {
  const ok = () => new Response('body', { headers: { etag: '"abc"', 'cache-control': 'no-cache', 'content-type': 'text/plain' } });
  const asking = (ifNoneMatch: string) => new Request('http://localhost/x', { headers: { 'if-none-match': ifNoneMatch } });

  it('given a matching If-None-Match, then 304 with no body, the ETag and Cache-Control', async () => {
    const response = conditional(asking('"abc"'), ok());

    expect(response.status).toBe(304);
    expect(response.headers.get('etag')).toBe('"abc"');
    expect(response.headers.get('cache-control')).toBe('no-cache');
    expect(await response.text()).toBe('');
  });

  it('given a tag that does not match, or a response that is not 200, then the response is unchanged', () => {
    const response = ok();
    expect(conditional(asking('"other"'), response)).toBe(response);
    const error = new Response('x', { status: 500, headers: { etag: '"abc"' } });
    expect(conditional(asking('"abc"'), error)).toBe(error);
  });
});

describe('strongEtag', () => {
  it('given the same body, then the same quoted tag; given another body, then another', async () => {
    const tag = await strongEtag('<rss/>');
    expect(tag).toMatch(/^"[0-9a-f]{32}"$/);
    expect(await strongEtag('<rss/>')).toBe(tag);
    expect(await strongEtag('<rss />')).not.toBe(tag);
  });
});

describe('feedChannel', () => {
  it('given equivalent queries spelled differently, then the same channel text', () => {
    const parse = (search: string) => {
      const parsed = parseCatalogQuery(new URLSearchParams(search));
      if (!parsed.ok) throw new Error(parsed.message);
      return feedChannel(parsed.query, 'https://example.test/feeds/rss.xml');
    };

    expect(parse('category=b,a&license=MIT')).toEqual(parse('license=MIT&category=a&category=b&category=a'));
    expect(parse('category=b,a&license=MIT').title).toBe('Awesome Unreal — category a, b; license MIT');
  });
});
