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

export function forMethod(request: Request, response: Response): Response {
  if (request.method !== 'HEAD') return response;
  return new Response(null, { status: response.status, statusText: response.statusText, headers: response.headers });
}
