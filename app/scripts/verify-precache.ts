import path from 'node:path';
import { auditBuild } from '../src/lib/precache.js';

const distDir = path.resolve(process.cwd(), process.argv[2] ?? 'dist');
const { problems, entries, bytes } = auditBuild(distDir);

if (problems.length > 0) {
  console.error(`Service worker precache list is broken (${problems.length} problems):`);
  for (const problem of problems) console.error(`  ${problem}`);
  process.exit(1);
}

console.log(`Service worker precache: ${entries} entries, ${bytes} bytes.`);
