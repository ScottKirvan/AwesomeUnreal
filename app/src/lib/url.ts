import { createHash } from 'node:crypto';
import { RESOURCE_ID_HASH_CHARS, resourceIdBase } from './resourceId.js';

export { normalizeSubjectUrl } from './subjectUrl.js';
export { parseGitHubRepo, slugify } from './resourceId.js';

export function makeResourceId(subjectUrl: string, name: string): string {
  const hash = createHash('sha256').update(subjectUrl).digest('hex').slice(0, RESOURCE_ID_HASH_CHARS);
  return `${resourceIdBase(subjectUrl, name)}-${hash}`;
}
