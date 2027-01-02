import { cpSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const workerDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// The app modules the Worker source imports, kept at the same relative path.
const APP_MODULES = [
  'app/src/lib/sort.ts', 'app/src/lib/catalogSearch.ts', 'app/src/lib/types.ts', 'app/src/lib/generators.ts', 'app/src/lib/subjectUrl.ts', 'app/src/lib/submissionForm.ts',
  'app/src/lib/adminQueue.ts', 'app/src/lib/resourceId.ts', 'app/src/lib/submittedListings.ts', 'app/src/lib/permissionDecisions.ts',
  'site-address.mjs',
];

// A copy of the Worker project, so the harness and wrangler never share local state with
// the working tree or with other test files. Returns the temporary root to delete and the
// Worker folder inside it.
export function copyWorkerProject(prefix: string): { root: string; workerRoot: string } {
  const root = mkdtempSync(path.join(tmpdir(), prefix));
  const workerRoot = path.join(root, 'worker');
  for (const entry of ['wrangler.jsonc', 'src', 'migrations', 'lexicons']) {
    cpSync(path.join(workerDir, entry), path.join(workerRoot, entry), { recursive: true });
  }
  mkdirSync(path.join(workerRoot, '.assets'));
  for (const module of APP_MODULES) {
    cpSync(path.resolve(workerDir, '..', module), path.join(root, module));
  }
  return { root, workerRoot };
}
