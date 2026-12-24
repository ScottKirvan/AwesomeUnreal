import type { ParsedEntry } from './types.js';
import { makeResourceId, normalizeSubjectUrl, parseGitHubRepo, slugify } from './url.js';

const SKIP_HEADINGS = new Set([
  'contents',
  'table of contents',
  'contributing',
  'footnotes',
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

  let currentTopLevel = '';
  let currentTopLevelSlug = '';
  let currentCategory = '';
  let currentCategorySlug = '';
  let currentGroup = '';
  let currentGroupSlug = '';

  for (const line of lines) {
    const h2Match = line.match(/^##\s+(.+?)\s*$/);
    if (h2Match) {
      const heading = h2Match[1].trim();
      if (SKIP_HEADINGS.has(heading.toLowerCase())) {
        currentTopLevel = '';
        currentTopLevelSlug = '';
        currentCategory = '';
        currentCategorySlug = '';
      } else {
        currentTopLevel = heading;
        currentTopLevelSlug = slugify(heading);
        currentCategory = heading;
        currentCategorySlug = currentTopLevelSlug;
      }
      currentGroup = '';
      currentGroupSlug = '';
      continue;
    }

    const h3Match = line.match(/^###\s+(.+?)\s*$/);
    if (h3Match) {
      if (currentTopLevel) {
        const subheading = h3Match[1].trim();
        currentCategory = subheading;
        currentCategorySlug = slugify(subheading);
        currentGroup = currentTopLevel;
        currentGroupSlug = currentTopLevelSlug;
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
      ...(currentGroup ? { categoryGroup: currentGroup, categoryGroupSlug: currentGroupSlug } : {}),
      description,
      sourceType: gh ? 'github' : 'external',
      ...(gh ? { githubOwner: gh.owner, githubRepo: gh.repo } : {}),
    });
  }

  return entries;
}
