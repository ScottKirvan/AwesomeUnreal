import { createHash } from 'node:crypto';
import { RESOURCE_ID_HASH_CHARS, resourceIdBase } from './resourceId.js';

export { normalizeSubjectUrl } from './subjectUrl.js';
export { parseGitHubRepo, slugify } from './resourceId.js';

export function makeResourceId(subjectUrl: string, name: string): string {
  const hash = createHash('sha256').update(subjectUrl).digest('hex').slice(0, RESOURCE_ID_HASH_CHARS);
  return `${resourceIdBase(subjectUrl, name)}-${hash}`;
}

export function isYouTubeUrl(url?: string | null): boolean {
  if (!url) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  const host = parsed.hostname.toLowerCase();
  if (host === 'youtu.be') {
    return parsed.pathname.replace(/^\/+|\/+$/g, '').length > 0;
  }
  if (
    host === 'youtube.com' ||
    host === 'www.youtube.com' ||
    host === 'm.youtube.com' ||
    host === 'music.youtube.com' ||
    host === 'youtube-nocookie.com' ||
    host === 'www.youtube-nocookie.com'
  ) {
    const path = parsed.pathname.replace(/\/+$/, '');
    if (path === '/watch') return Boolean(parsed.searchParams.get('v'));
    return /^\/(shorts|live|embed|v)\/[^/]+$/i.test(path);
  }
  return false;
}
