// The stored copy's lifetime only bounds how long an entry can outlive a missed
// generation bump; a bump already moves every request to a new key.
export const EDGE_CACHE_CONTROL = 'public, max-age=3600';
// Browsers revalidate every time, so a new generation reaches them at once.
export const CLIENT_CACHE_CONTROL = 'no-cache';

export async function cacheGeneration(db: D1Database): Promise<number> {
  return (await db.prepare('SELECT generation FROM cache_generation WHERE id = 1').first<number>('generation')) ?? 0;
}

export function cacheKey(requestUrl: URL, search: string, generation: number): Request {
  const url = new URL(requestUrl.pathname, requestUrl.origin);
  const params = new URLSearchParams(search);
  params.set('generation', String(generation));
  url.search = params.toString();
  return new Request(url, { method: 'GET' });
}

function withCacheControl(response: Response, value: string): Response {
  const copy = new Response(response.body, response);
  copy.headers.set('cache-control', value);
  return copy;
}

export async function cached(
  cache: Cache,
  ctx: ExecutionContext,
  key: Request,
  produce: () => Promise<Response>,
): Promise<Response> {
  const hit = await cache.match(key);
  if (hit) return withCacheControl(hit, CLIENT_CACHE_CONTROL);

  const response = await produce();
  if (response.status !== 200) return response;
  ctx.waitUntil(cache.put(key, withCacheControl(response.clone(), EDGE_CACHE_CONTROL)));
  return withCacheControl(response, CLIENT_CACHE_CONTROL);
}

// A response cached under the path, the canonical query and the catalog's generation.
export async function cachedForGeneration(
  db: D1Database,
  ctx: ExecutionContext,
  cache: Cache,
  url: URL,
  search: string,
  produce: () => Promise<Response>,
): Promise<Response> {
  return cached(cache, ctx, cacheKey(url, search, await cacheGeneration(db)), produce);
}
