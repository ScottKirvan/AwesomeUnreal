import { marked } from 'marked';
import sanitizeHtml from 'sanitize-html';

const ALLOWED_TAGS = [
  ...sanitizeHtml.defaults.allowedTags,
  'img',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'details',
  'summary',
  'del',
  'input',
];

function isRelativeUrl(url: string): boolean {
  const trimmed = url.trim();
  return (
    trimmed.length > 0 &&
    !trimmed.startsWith('#') &&
    !/^[a-z][a-z0-9+.-]*:/i.test(trimmed) &&
    !trimmed.startsWith('//')
  );
}

function toRawGitHubUrl(relativePath: string, owner: string, repo: string, branch: string): string {
  const clean = relativePath.replace(/^\.?\//, '');
  return `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${clean}`;
}

function normalizeImageUrl(url: string, owner: string, repo: string, branch: string): string | null {
  if (isRelativeUrl(url)) {
    return toRawGitHubUrl(url, owner, repo, branch);
  }
  const blobMatch = url
    .trim()
    .match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/([^?#]+)(?:\?raw=true)?$/i);
  if (blobMatch) {
    return `https://raw.githubusercontent.com/${blobMatch[1]}/${blobMatch[2]}/${blobMatch[3]}/${blobMatch[4]}`;
  }
  return null;
}

export function rewriteRelativeReadmeUrls(
  markdown: string,
  owner: string,
  repo: string,
  branch: string,
): string {
  // Rewrite Markdown image links: ![alt](relative/path) or GitHub /blob/ URLs
  const withMdImages = markdown.replace(
    /!\[([^\]]*)\]\(([^)\s]+)(\s+"[^"]*")?\)/g,
    (full, alt: string, url: string, title = '') => {
      const next = normalizeImageUrl(url, owner, repo, branch);
      if (!next) return full;
      return `![${alt}](${next}${title})`;
    },
  );

  // Rewrite HTML <img src="relative/path"> or GitHub /blob/ URLs
  return withMdImages.replace(
    /(<img\b[^>]*\bsrc=["'])([^"']+)(["'][^>]*>)/gi,
    (full, prefix: string, url: string, suffix: string) => {
      const next = normalizeImageUrl(url, owner, repo, branch);
      if (!next) return full;
      return `${prefix}${next}${suffix}`;
    },
  );
}

const BADGE_URL_RE =
  /(?:img\.shields\.io|shields\.io|badgen\.net|codecov\.io|travis-ci\.(?:org|com)|komarev\.com\/ghpvc|visitor-badge|starline\.svg|\/badges?\/|badge\.svg(?:\?|$)|actions\/workflows\/.*\/badge\.svg)/i;

export function extractFirstReadmeImage(
  markdown: string,
  owner: string,
  repo: string,
  branch: string,
): string | null {
  const rewritten = rewriteRelativeReadmeUrls(markdown, owner, repo, branch);
  const candidates: Array<{ index: number; url: string }> = [];

  for (const m of rewritten.matchAll(/!\[[^\]]*\]\((https?:\/\/[^)\s]+)(?:\s+"[^"]*")?\)/gi)) {
    candidates.push({ index: m.index ?? 0, url: m[1] });
  }
  for (const m of rewritten.matchAll(/<img\b[^>]*\bsrc=["'](https?:\/\/[^"']+)["'][^>]*>/gi)) {
    candidates.push({ index: m.index ?? 0, url: m[1] });
  }

  candidates.sort((a, b) => a.index - b.index);
  for (const { url } of candidates) {
    if (!BADGE_URL_RE.test(url)) {
      return url;
    }
  }
  return null;
}

export function renderSanitizedReadme(
  markdown: string,
  owner: string,
  repo: string,
  branch: string,
): string {
  const rewritten = rewriteRelativeReadmeUrls(markdown, owner, repo, branch);
  const rawHtml = marked.parse(rewritten, { async: false, gfm: true, breaks: false });

  return sanitizeHtml(rawHtml, {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: {
      ...sanitizeHtml.defaults.allowedAttributes,
      img: ['src', 'alt', 'title', 'width', 'height'],
      a: ['href', 'name', 'target', 'rel'],
      code: ['class'],
      pre: ['class'],
      input: ['type', 'checked', 'disabled'],
    },
    allowedSchemes: ['http', 'https', 'mailto'],
    transformTags: {
      a: sanitizeHtml.simpleTransform('a', { rel: 'noopener noreferrer nofollow' }),
    },
  });
}
