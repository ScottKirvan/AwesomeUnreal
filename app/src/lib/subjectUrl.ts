// Kept free of Node built-ins so the Worker can import it too.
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

// What duplicates compare, as submissions.subject_key computes it (worker/migrations):
// GitHub owner and repo names are case-insensitive, so GitHub URLs compare lowercased.
export function subjectKey(subjectUrl: string): string {
  return subjectUrl.startsWith('https://github.com/') ? subjectUrl.toLowerCase() : subjectUrl;
}
