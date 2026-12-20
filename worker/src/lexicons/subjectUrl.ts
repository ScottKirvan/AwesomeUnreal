export interface NormalizeSubjectUrlOptions {
  /**
   * Preserve query parameters for non-GitHub tool URLs that require them.
   * Ignored for GitHub URLs, where query and hash fragments are always stripped.
   */
  preserveQuery?: boolean;
}

function stripTrailingSlashes(pathname: string): string {
  return pathname.replace(/\/+$/, '');
}

/**
 * Normalizes a listing's `subjectUrl` to a canonical URI (`notes/dev/atproto.md` §3):
 * - Lowercases scheme and host
 * - Upgrades `http://github.com` / `www.github.com` to `https://github.com` and lowercases path
 * - Strips trailing slashes and `.git` suffixes
 * - Strips hash fragments and (unless `preserveQuery: true` on a non-GitHub URL) query strings
 */
export function normalizeSubjectUrl(
  rawUrl: string,
  options: NormalizeSubjectUrlOptions = {},
): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error('subjectUrl must be a non-empty URL');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid subjectUrl: "${rawUrl}"`);
  }

  const protocol = parsed.protocol.toLowerCase();
  if (protocol !== 'http:' && protocol !== 'https:') {
    throw new Error(`Unsupported subjectUrl scheme "${parsed.protocol}"; expected http or https`);
  }

  if (parsed.username || parsed.password) {
    throw new Error('subjectUrl must not contain userinfo credentials');
  }

  const host = parsed.hostname.toLowerCase();
  const isGitHub = host === 'github.com' || host === 'www.github.com';

  parsed.protocol = isGitHub ? 'https:' : protocol;
  parsed.hostname = isGitHub ? 'github.com' : host;
  parsed.hash = '';

  if (isGitHub || !options.preserveQuery) {
    parsed.search = '';
  }

  let pathname = stripTrailingSlashes(parsed.pathname);
  if (pathname.toLowerCase().endsWith('.git')) {
    pathname = stripTrailingSlashes(pathname.slice(0, -4));
  }
  if (isGitHub) {
    pathname = pathname.toLowerCase();
  }

  const port = parsed.port ? `:${parsed.port}` : '';
  const search = parsed.search;
  return `${parsed.protocol}//${parsed.hostname}${port}${pathname}${search}`;
}
