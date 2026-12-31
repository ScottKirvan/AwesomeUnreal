// App pages that moved, keyed by their old path under the app base, so bookmarks keep working.
// Each old path is also in wrangler.jsonc's run_worker_first. The Catalog Explorer's address
// is [Proposed — unconfirmed].
const MOVED_PAGES: ReadonlyMap<string, string> = new Map([['preview/home', 'explore/']]);

export function movedPageRedirect(url: URL, appBase: string): Response | null {
  if (!url.pathname.startsWith(appBase)) return null;
  const page = url.pathname.slice(appBase.length).replace(/\/(index\.html)?$/, '');
  const target = MOVED_PAGES.get(page);
  if (target === undefined) return null;
  return new Response(null, { status: 301, headers: { location: `${appBase}${target}${url.search}` } });
}
