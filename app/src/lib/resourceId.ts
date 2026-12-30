// The catalog's id rule, kept free of Node built-ins so the Worker can import it too.
// makeResourceId (url.ts) hashes with node:crypto; resourceIdFor with Web Crypto.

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

export const RESOURCE_ID_HASH_CHARS = 6;

export function resourceIdBase(subjectUrl: string, name: string): string {
  const gh = parseGitHubRepo(subjectUrl);
  return gh ? slugify(`${gh.owner}-${gh.repo}`) : slugify(name) || 'resource';
}

export async function resourceIdFor(subjectUrl: string, name: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(subjectUrl)));
  const hex = [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${resourceIdBase(subjectUrl, name)}-${hex.slice(0, RESOURCE_ID_HASH_CHARS)}`;
}
