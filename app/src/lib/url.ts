import { createHash } from 'node:crypto';

export { normalizeSubjectUrl } from './subjectUrl.js';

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
