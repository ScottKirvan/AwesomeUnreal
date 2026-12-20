export interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

function json(body: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set('content-type', 'application/json; charset=utf-8');
  return new Response(JSON.stringify(body), { ...init, headers });
}

function health(request: Request): Response {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return json({ error: 'method_not_allowed' }, { status: 405, headers: { allow: 'GET, HEAD' } });
  }
  return json({ status: 'ok' });
}

// GitHub Pages serves /x.html and /dir/index.html with 200, but Static Assets'
// html_handling redirects both to their clean URLs. Asking assets for the clean URL
// instead returns the same file with 200, so links to .html files keep working.
function cleanHtmlUrl(request: Request): Request {
  const url = new URL(request.url);
  url.pathname = url.pathname.replace(/(^|\/)index\.html$/, '$1').replace(/\.html$/, '');
  return new Request(url, request);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/health') return health(request);
    if (pathname.startsWith('/api/')) return json({ error: 'not_found' }, { status: 404 });
    if (pathname.endsWith('.html')) return env.ASSETS.fetch(cleanHtmlUrl(request));
    return env.ASSETS.fetch(request);
  },
};
