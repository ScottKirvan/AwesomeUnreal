import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

export function parsePrecacheUrls(swSource: string): string[] {
  return [...swSource.matchAll(/\burl:\s*(["'`])(.*?)\1/g)].map((match) => match[2]);
}

export interface PrecacheHost {
  scope: string;
  files: ReadonlySet<string>;
  /** Scope-relative path prefixes that must never be precached. */
  excludedPrefixes?: readonly string[];
  /** When set, the only HTML files that may be precached. */
  allowedPages?: readonly string[];
}

// Detail pages and README previews are cached at runtime when opened, never precached.
export const APP_SHELL_EXCLUDED_PREFIXES = ['resources/', 'readmes/'] as const;

// A precached page is served before the network, so a deploy would show the old page until the
// new service worker installs. Pages are network-first; only the offline 404 page is precached.
export const PRECACHED_PAGES = ['404.html'] as const;

// Static hosts (GitHub Pages, Workers Static Assets) answer 200 only for a file's own
// path or for a directory path ending in "/" with an index.html. Anything else is a
// redirect or a 404, which fails the service worker install.
export function precacheFilePath(url: string, scope: string): string | null {
  const origin = 'https://host.invalid';
  const { pathname } = new URL(url, new URL(scope, origin));
  if (!pathname.startsWith(scope)) return null;
  const relative = decodeURIComponent(pathname.slice(scope.length));
  return relative === '' || relative.endsWith('/') ? `${relative}index.html` : relative;
}

export function findPrecacheProblems(urls: readonly string[], host: PrecacheHost): string[] {
  if (urls.length === 0) return ['precache list is empty'];

  const problems: string[] = [];
  const spellingsByPath = new Map<string, string[]>();
  for (const url of urls) {
    const filePath = precacheFilePath(url, host.scope);
    if (filePath === null) {
      problems.push(`outside scope: ${url}`);
      continue;
    }
    if (!host.files.has(filePath)) problems.push(`not a file: ${url}`);
    if (host.excludedPrefixes?.some((prefix) => filePath.startsWith(prefix))) {
      problems.push(`not app shell: ${url}`);
    } else if (host.allowedPages && filePath.endsWith('.html') && !host.allowedPages.includes(filePath)) {
      problems.push(`page precached: ${url}`);
    }
    spellingsByPath.set(filePath, [...(spellingsByPath.get(filePath) ?? []), url]);
  }

  for (const spellings of spellingsByPath.values()) {
    if (spellings.length > 1) {
      const distinct = [...new Set(spellings)].join(', ');
      problems.push(`duplicate: ${distinct} (${spellings.length} entries)`);
    }
  }
  return problems;
}

export interface BuildAudit {
  problems: string[];
  entries: number;
  bytes: number;
}

export function auditBuild(distDir: string): BuildAudit {
  const urls = parsePrecacheUrls(readFileSync(path.join(distDir, 'sw.js'), 'utf8'));
  const manifestPath = path.join(distDir, 'manifest.webmanifest');
  const { scope } = JSON.parse(readFileSync(manifestPath, 'utf8')) as { scope: string };
  const files = new Set(
    readdirSync(distDir, { recursive: true, encoding: 'utf8' })
      .map((file) => file.split(path.sep).join('/'))
      .filter((file) => statSync(path.join(distDir, file)).isFile()),
  );

  const precachedFiles = new Set(
    urls
      .map((url) => precacheFilePath(url, scope))
      .filter((file): file is string => file !== null && files.has(file)),
  );
  let bytes = 0;
  for (const file of precachedFiles) bytes += statSync(path.join(distDir, file)).size;

  const problems = findPrecacheProblems(urls, {
    scope,
    files,
    excludedPrefixes: APP_SHELL_EXCLUDED_PREFIXES,
    allowedPages: PRECACHED_PAGES,
  });
  return { problems, entries: urls.length, bytes };
}
