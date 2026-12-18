import { createHash } from 'node:crypto';

export function normalizeSubjectUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return trimmed;
  }

  parsed.protocol = parsed.protocol.toLowerCase();
  parsed.hostname = parsed.hostname.toLowerCase();

  const isGitHub = parsed.hostname === 'github.com' || parsed.hostname === 'www.github.com';
  if (isGitHub) {
    parsed.hostname = 'github.com';
    parsed.protocol = 'https:';
    parsed.search = '';
    parsed.hash = '';
  }

  let pathname = parsed.pathname.replace(/\/+$/, '');
  if (isGitHub) {
    pathname = pathname.replace(/\.git$/i, '');
  }
  parsed.pathname = pathname || '';

  return parsed.toString();
}

export function parseGitHubRepo(subjectUrl: string): { owner: string; repo: string } | null {
  try {
    const parsed = new URL(subjectUrl);
    if (parsed.hostname !== 'github.com') return null;
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length < 2) return null;
    const [owner, repo] = parts;
    if (!owner || !repo) return null;
    return { owner, repo };
  } catch {
    return null;
  }
}

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function makeResourceId(subjectUrl: string, name: string): string {
  const gh = parseGitHubRepo(subjectUrl);
  const hash = createHash('sha256').update(subjectUrl).digest('hex').slice(0, 6);
  const base = gh ? slugify(`${gh.owner}-${gh.repo}`) : slugify(name) || 'resource';
  return `${base}-${hash}`;
}
