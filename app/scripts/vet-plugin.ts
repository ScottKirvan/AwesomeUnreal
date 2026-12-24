import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { scorePluginCheckout, type CheckoutFile, type CheckoutMeta } from '../src/lib/codeReview.js';

const TEXT_EXT_RE = /\.(?:uplugin|cs|h|hpp|cpp|inl|md|ya?ml|json)$/i;
const SKIP_DIRS = new Set(['.git', 'node_modules', '.astro', 'dist']);

function collectFiles(rootDir: string, currentDir = rootDir, out: CheckoutFile[] = []): CheckoutFile[] {
  for (const entry of readdirSync(currentDir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const fullPath = path.join(currentDir, entry);
    const relPath = path.relative(rootDir, fullPath).replace(/\\/g, '/');
    const st = statSync(fullPath);
    if (st.isDirectory()) {
      collectFiles(rootDir, fullPath, out);
    } else if (st.isFile()) {
      const content =
        TEXT_EXT_RE.test(entry) && st.size <= 512 * 1024
          ? readFileSync(fullPath, 'utf8')
          : undefined;
      out.push({ path: relPath, content });
    }
  }
  return out;
}

function argValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx !== -1 && idx + 1 < args.length) return args[idx + 1];
  const prefix = `${flag}=`;
  const eq = args.find((a) => a.startsWith(prefix));
  return eq ? eq.slice(prefix.length) : undefined;
}

function main() {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const metaPath = argValue(args, '--meta');

  let targetArg: string | undefined;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--meta') {
      i += 1;
      continue;
    }
    if (!args[i].startsWith('-')) {
      targetArg = args[i];
      break;
    }
  }

  if (!targetArg) {
    console.error('Usage: tsx scripts/vet-plugin.ts <plugin-directory> [--meta <repo-meta.json>] [--json]');
    process.exit(1);
  }

  let meta: CheckoutMeta = {};
  if (metaPath) {
    meta = JSON.parse(readFileSync(path.resolve(metaPath), 'utf8')) as CheckoutMeta;
  }

  const targetDir = path.resolve(targetArg);
  const files = collectFiles(targetDir);
  const report = scorePluginCheckout(files, meta);

  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log(`Static Vet Report (${targetDir}) — ${files.length} files scanned`);
  for (const bucket of report.buckets) {
    console.log(`\n[${bucket.label}] ${bucket.score}/100`);
    for (const f of bucket.findings) {
      const tag = f.severity.toUpperCase();
      const ev = f.evidence ? ` (${f.evidence})` : '';
      console.log(`  - ${tag}: ${f.message}${ev}`);
    }
  }
}

main();
