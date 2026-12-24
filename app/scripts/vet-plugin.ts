import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync } from 'node:fs';
import path from 'node:path';
import {
  AI_ATTRIBUTION_RE,
  scorePluginCheckout,
  type CheckoutFile,
  type CheckoutMeta,
  type ExternalToolResults,
  type GitHistoryMetrics,
} from '../src/lib/codeReview.js';

const TEXT_EXT_RE = /\.(?:uplugin|cs|h|hpp|cpp|inl|md|ya?ml|json)$/i;
const SKIP_DIRS = new Set(['.git', 'node_modules', '.astro', 'dist']);

function collectFiles(rootDir: string, currentDir = rootDir, out: CheckoutFile[] = []): CheckoutFile[] {
  for (const entry of readdirSync(currentDir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const fullPath = path.join(currentDir, entry);
    const relPath = path.relative(rootDir, fullPath).replace(/\\/g, '/');
    const st = lstatSync(fullPath);
    if (st.isSymbolicLink()) {
      out.push({ path: relPath, symlinkTarget: readlinkSync(fullPath) });
    } else if (st.isDirectory()) {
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

function collectGitHistory(rootDir: string): GitHistoryMetrics | undefined {
  if (!existsSync(path.join(rootDir, '.git'))) return undefined;
  try {
    const raw = execFileSync(
      'git',
      ['-C', rootDir, 'log', '--numstat', '--format=COMMIT|%ae|%H'],
      { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 },
    );
    const commitCounts = new Map<string, number>();
    const commitLines: number[] = [];
    let currentLines = 0;
    let totalAdded = 0;
    let totalDeleted = 0;
    let totalCommits = 0;

    for (const line of raw.split(/\r?\n/)) {
      if (line.startsWith('COMMIT|')) {
        if (totalCommits > 0) commitLines.push(currentLines);
        totalCommits += 1;
        currentLines = 0;
        const author = line.split('|')[1] || 'unknown';
        commitCounts.set(author, (commitCounts.get(author) ?? 0) + 1);
      } else if (line.trim()) {
        const parts = line.split('\t');
        const added = Number(parts[0]);
        const deleted = Number(parts[1]);
        if (Number.isFinite(added) && Number.isFinite(deleted)) {
          totalAdded += added;
          totalDeleted += deleted;
          currentLines += added + deleted;
        }
      }
    }
    if (totalCommits > 0) commitLines.push(currentLines);
    if (totalCommits === 0) return undefined;

    const totalLocTouched = commitLines.reduce((s, n) => s + n, 0);
    const top3 = [...commitLines].sort((a, b) => b - a).slice(0, 3).reduce((s, n) => s + n, 0);
    const top3CommitShare = totalLocTouched > 0 ? top3 / totalLocTouched : 0;
    const churnRatio = totalAdded > 0 ? totalDeleted / totalAdded : 0;

    const sortedAuthors = [...commitCounts.values()].sort((a, b) => b - a);
    let cum = 0;
    let busFactor = 0;
    for (const c of sortedAuthors) {
      cum += c;
      busFactor += 1;
      if (cum >= totalCommits * 0.5) break;
    }

    let aiAttributionCount = 0;
    let aiAttributionSample: string | undefined;
    try {
      const msgRaw = execFileSync(
        'git',
        ['-C', rootDir, 'log', '-n', '100', '--format=%s%n%b'],
        { encoding: 'utf8', maxBuffer: 5 * 1024 * 1024 },
      );
      for (const line of msgRaw.split(/\r?\n/)) {
        if (AI_ATTRIBUTION_RE.test(line)) {
          aiAttributionCount += 1;
          if (!aiAttributionSample) aiAttributionSample = line.trim().slice(0, 80);
        }
      }
    } catch {
      // ignore commit message scan errors
    }

    return {
      totalCommits,
      top3CommitShare,
      churnRatio,
      busFactor,
      ...(aiAttributionCount > 0 ? { aiAttributionCount, aiAttributionSample } : {}),
    };
  } catch {
    return undefined;
  }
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
  const toolsPath = argValue(args, '--tools');

  let targetArg: string | undefined;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--meta' || args[i] === '--tools') {
      i += 1;
      continue;
    }
    if (!args[i].startsWith('-')) {
      targetArg = args[i];
      break;
    }
  }

  if (!targetArg) {
    console.error(
      'Usage: tsx scripts/vet-plugin.ts <plugin-directory> [--meta <repo-meta.json>] [--tools <tools.json>] [--json]',
    );
    process.exit(1);
  }

  let meta: CheckoutMeta = {};
  if (metaPath) {
    meta = JSON.parse(readFileSync(path.resolve(metaPath), 'utf8')) as CheckoutMeta;
  }
  if (toolsPath) {
    meta.externalTools = JSON.parse(readFileSync(path.resolve(toolsPath), 'utf8')) as ExternalToolResults;
  }

  const targetDir = path.resolve(targetArg);
  if (!meta.gitHistory) {
    meta.gitHistory = collectGitHistory(targetDir);
  }

  const files = collectFiles(targetDir);
  const report = scorePluginCheckout(files, meta);

  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log(`Static Vet Report (${targetDir}) — ${files.length} files scanned (Overall: ${report.overallScore ?? 0}/100)`);
  if (report.slopWarning?.detected) {
    console.log(`\n[WARN] ${report.slopWarning.label}: ${report.slopWarning.summary}`);
  }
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
