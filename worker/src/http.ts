export const JSON_CONTENT_TYPE = 'application/json; charset=utf-8';
export const READ_METHODS = 'GET, HEAD';

export function json(body: unknown, init: ResponseInit = {}): Response {
  return jsonText(JSON.stringify(body), init);
}

export function jsonText(text: string, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set('content-type', JSON_CONTENT_TYPE);
  return new Response(text, { ...init, headers });
}

export function apiError(status: number, error: string, details: Record<string, string> = {}): Response {
  return json({ error, ...details }, { status, headers: { 'cache-control': 'no-store' } });
}

export function isReadMethod(request: Request): boolean {
  return request.method === 'GET' || request.method === 'HEAD';
}

export function methodNotAllowed(): Response {
  const response = apiError(405, 'method_not_allowed');
  response.headers.set('allow', READ_METHODS);
  return response;
}

// A strong validator for one body: the same bytes always get the same tag.
export async function strongEtag(body: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body)));
  return `"${[...digest.slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('')}"`;
}

// RFC 9110 §13.1.2: If-None-Match uses the weak comparison, so W/ is ignored on either
// side (Cloudflare weakens a strong ETag when it compresses a response).
export function ifNoneMatchHits(header: string | null, etag: string): boolean {
  if (header === null) return false;
  if (header.trim() === '*') return true;
  const opaque = (tag: string) => tag.replace(/^W\//, '');
  return (header.match(/(?:W\/)?"[^"]*"/g) ?? []).some((tag) => opaque(tag) === opaque(etag));
}

// RFC 9110 §15.4.5: a 304 carries the validator and caching fields a 200 would have.
export function conditional(request: Request, response: Response): Response {
  const etag = response.headers.get('etag');
  if (response.status !== 200 || etag === null || !ifNoneMatchHits(request.headers.get('if-none-match'), etag)) {
    return response;
  }
  const headers = new Headers({ etag });
  const cacheControl = response.headers.get('cache-control');
  if (cacheControl !== null) headers.set('cache-control', cacheControl);
  return new Response(null, { status: 304, headers });
}

export function forMethod(request: Request, response: Response): Response {
  if (request.method !== 'HEAD') return response;
  return new Response(null, { status: response.status, statusText: response.statusText, headers: response.headers });
}

// The body as text, or null when it is over maxBytes (read no further than that).
export async function readBody(request: Request, maxBytes: number): Promise<string | null> {
  if (Number(request.headers.get('content-length') ?? 0) > maxBytes) return null;
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}
