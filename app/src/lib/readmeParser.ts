import type { ParsedEntry } from './types.js';
import { makeResourceId, normalizeSubjectUrl, parseGitHubRepo, slugify } from './url.js';

const SKIP_HEADINGS = new Set([
  'contents',
  'table of contents',
  'contributing',
  'license',
  'other awesome lists',
]);

// Matches list items like:
// - [Name](https://...) - Description
// * [Name](https://...) -- Description
// - [Name](https://...)
const LIST_ITEM_RE = /^\s*[-*]\s+\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)\s*(?:[-–—]+\s*(.+))?$/;

export function parseAwesomeReadme(markdown: string): ParsedEntry[] {
  const lines = markdown.split(/\r?\n/);
  const entries: ParsedEntry[] = [];
  const seenUrls = new Set<string>();

  let currentCategory = '';
  let currentCategorySlug = '';

  for (const line of lines) {
    const headingMatch = line.match(/^##\s+(.+?)\s*$/);
    if (headingMatch) {
      const heading = headingMatch[1].trim();
      if (SKIP_HEADINGS.has(heading.toLowerCase())) {
        currentCategory = '';
        currentCategorySlug = '';
      } else {
        currentCategory = heading;
        currentCategorySlug = slugify(heading);
      }
      continue;
    }

    if (!currentCategory) continue;

    const itemMatch = line.match(LIST_ITEM_RE);
    if (!itemMatch) continue;

    const [, rawName, rawUrl, rawDesc] = itemMatch;
    const subjectUrl = normalizeSubjectUrl(rawUrl);
    if (seenUrls.has(subjectUrl)) continue;
    seenUrls.add(subjectUrl);

    const name = rawName.trim();
    const description = (rawDesc ?? '').trim();
    const gh = parseGitHubRepo(subjectUrl);

    entries.push({
      id: makeResourceId(subjectUrl, name),
      subjectUrl,
      name,
      category: currentCategory,
      categorySlug: currentCategorySlug,
      description,
      sourceType: gh ? 'github' : 'external',
      ...(gh ? { githubOwner: gh.owner, githubRepo: gh.repo } : {}),
    });
  }

  return entries;
}
