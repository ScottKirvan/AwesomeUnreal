import { existsSync } from 'node:fs';
import { appendFile, mkdir, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  applyCurationOverrides,
  buildStagingParsedEntries,
  loadCurationData,
} from '../src/lib/curation.js';
import {
  formatEnrichFailureLog,
  formatEnrichStepSummary,
  type EnrichFailureRecord,
} from '../src/lib/enrichReport.js';
import { buildCatalogOutput } from '../src/lib/generators.js';
import { enrichEntry } from '../src/lib/githubEnricher.js';
import {
  findNewPluginsForCodeReview,
  mergeEnrichedResources,
  planEnrich,
  preserveLastGoodData,
  unreferencedReadmeFiles,
  type EnrichMode,
} from '../src/lib/incremental.js';
import { resolveSlices } from '../src/lib/slice.js';
import { cronFromWorkflow } from '../src/lib/workflowSchedule.js';
import { parseAwesomeReadme } from '../src/lib/readmeParser.js';
import {
  applySubmittedListings,
  mergeSubmittedEntries,
  parseListedSubmissions,
} from '../src/lib/submittedListings.js';
import type { CatalogOutput, ParsedEntry } from '../src/lib/types.js';

interface CliArgs {
  source: string;
  branch: string;
  outDir: string;
  limit: number | null;
  concurrency: number;
  mode: EnrichMode;
  target?: string;
  slices?: string;
  schedule?: string;
  scheduleFile?: string;
  submissions?: string;
  // The Data Fork README read from a file instead of GitHub, so a run can work offline.
  readmeFile?: string;
  checkArgs: boolean;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    source: 'ScottKirvan/awesome-unreal',
    branch: 'main',
    outDir: path.resolve(process.cwd(), 'public'),
    limit: null,
    concurrency: 6,
    mode: 'full',
    checkArgs: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const next = argv[i + 1];
    if (flag === '--source' && next) {
      args.source = next;
      i += 1;
    } else if (flag === '--branch' && next) {
      args.branch = next;
      i += 1;
    } else if (flag === '--out' && next) {
      args.outDir = path.resolve(process.cwd(), next);
      i += 1;
    } else if (flag === '--limit' && next) {
      const parsed = Number.parseInt(next, 10);
      if (!Number.isNaN(parsed) && parsed > 0) args.limit = parsed;
      i += 1;
    } else if (flag === '--concurrency' && next) {
      const parsed = Number.parseInt(next, 10);
      if (!Number.isNaN(parsed) && parsed > 0) args.concurrency = parsed;
      i += 1;
    } else if (
      flag === '--mode' &&
      (next === 'incremental' || next === 'full' || next === 'single' || next === 'slice')
    ) {
      args.mode = next;
      i += 1;
    } else if (flag === '--target' && next) {
      args.target = next;
      i += 1;
    } else if (flag === '--slices' && next !== undefined) {
      args.slices = next;
      i += 1;
    } else if (flag === '--schedule' && next) {
      args.schedule = next;
      i += 1;
    } else if (flag === '--schedule-file' && next) {
      args.scheduleFile = path.resolve(process.cwd(), next);
      i += 1;
    } else if (flag === '--readme-file' && next) {
      args.readmeFile = path.resolve(process.cwd(), next);
      i += 1;
    } else if (flag === '--submissions' && next) {
      args.submissions = path.resolve(process.cwd(), next);
      i += 1;
    } else if (flag === '--check-args') {
      args.checkArgs = true;
    }
  }

  return args;
}

async function runPool<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let cursor = 0;

  async function next(): Promise<void> {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => next());
  await Promise.all(workers);
  return results;
}

async function loadExistingCatalog(catalogPath: string): Promise<CatalogOutput | null> {
  if (!existsSync(catalogPath)) return null;
  try {
    const raw = await readFile(catalogPath, 'utf8');
    return JSON.parse(raw) as CatalogOutput;
  } catch {
    return null;
  }
}

async function fetchReadme(args: CliArgs): Promise<string> {
  const readmeUrl = `https://raw.githubusercontent.com/${args.source}/${args.branch}/README.md`;
  console.log(`Fetching ${readmeUrl}...`);
  const res = await fetch(readmeUrl, {
    headers: { 'User-Agent': 'AwesomeUnreal-Enricher/0.1' },
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch ${readmeUrl}: ${res.status} ${res.statusText}`);
  }
  return res.text();
}

async function resolveSliceCount(args: CliArgs): Promise<number> {
  const schedule =
    args.schedule ??
    (args.scheduleFile ? cronFromWorkflow(await readFile(args.scheduleFile, 'utf8')) : undefined);
  return resolveSlices({ slices: args.slices, schedule });
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const slices = args.mode === 'slice' ? await resolveSliceCount(args) : undefined;
  const listed = args.submissions
    ? parseListedSubmissions(JSON.parse(await readFile(args.submissions, 'utf8')))
    : [];
  if (args.checkArgs) {
    console.log(
      `Enrichment arguments OK: mode=${args.mode}${slices === undefined ? '' : `, slices=${slices}`}` +
        (args.submissions ? `, listed submissions=${listed.length}` : ''),
    );
    return;
  }
  const token = process.env.GITHUB_TOKEN || undefined;
  const markdown = args.readmeFile ? await readFile(args.readmeFile, 'utf8') : await fetchReadme(args);
  let entries: ParsedEntry[] = parseAwesomeReadme(markdown);
  const curation = loadCurationData();
  const seenIds = new Set(entries.map((e) => e.id));
  for (const staging of buildStagingParsedEntries(curation)) {
    if (!seenIds.has(staging.id)) {
      seenIds.add(staging.id);
      entries.push(staging);
    }
  }
  entries = mergeSubmittedEntries(entries, listed);
  if (args.limit !== null) {
    entries = entries.slice(0, args.limit);
  }

  const catalogPath = path.join(args.outDir, 'catalog.json');
  const existingCatalog = await loadExistingCatalog(catalogPath);
  const sliceOptions = slices === undefined ? undefined : { slices, now: new Date() };
  const { toEnrich, cachedToKeep } = planEnrich(
    entries,
    existingCatalog,
    args.mode,
    args.target,
    sliceOptions,
  );

  const sliceNote = sliceOptions ? ` (1/${sliceOptions.slices} slice)` : '';
  console.log(
    `Mode=${args.mode}${sliceNote}: ${toEnrich.length} to enrich, ${cachedToKeep.length} cached (total README=${entries.length}).`,
  );

  const readmesDir = path.join(args.outDir, 'readmes');
  await mkdir(readmesDir, { recursive: true });

  const orgFundingCache = new Map<string, Awaited<ReturnType<typeof enrichEntry>>['resource']['fundingLinks']>();
  const results = await runPool(toEnrich, args.concurrency, async (entry, idx) => {
    const result = await enrichEntry(entry, { token, orgFundingCache });
    if (result.readmeHtml) {
      await writeFile(path.join(readmesDir, `${entry.id}.html`), result.readmeHtml, 'utf8');
    }
    if ((idx + 1) % 25 === 0 || idx + 1 === toEnrich.length) {
      console.log(`  Processed ${idx + 1}/${toEnrich.length}`);
    }
    return result;
  });

  const fresh = results.map((r) => r.resource);
  const newlyEnriched = preserveLastGoodData(results, existingCatalog);
  const failures: EnrichFailureRecord[] = [];
  results.forEach((r, i) => {
    if (r.failure) {
      failures.push({
        id: r.resource.id,
        subjectUrl: r.resource.subjectUrl,
        failure: r.failure,
        keptLastGoodData: newlyEnriched[i] !== fresh[i],
      });
    }
  });
  for (const line of formatEnrichFailureLog(failures)) {
    console.log(line);
  }
  const stepSummaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (stepSummaryPath && failures.length > 0) {
    await appendFile(stepSummaryPath, formatEnrichStepSummary(failures), 'utf8');
  }

  const merged = applySubmittedListings(
    mergeEnrichedResources(entries, cachedToKeep, newlyEnriched),
    entries,
    listed,
  );
  const catalog = buildCatalogOutput(merged, args.source);
  await writeFile(catalogPath, JSON.stringify(catalog, null, 2), 'utf8');
  const unreferenced = unreferencedReadmeFiles(await readdir(readmesDir), catalog.resources);
  await Promise.all(unreferenced.map((name) => unlink(path.join(readmesDir, name))));
  if (unreferenced.length > 0) console.log(`Removed ${unreferenced.length} README file(s) no catalog record uses.`);

  const newPluginsOut = process.env.NEW_PLUGINS_OUT?.trim();
  if (newPluginsOut) {
    const reviewsDir = path.resolve(args.outDir, '..', 'data', 'code-reviews');
    const existingReviewIds = new Set<string>();
    if (existsSync(reviewsDir)) {
      for (const file of await readdir(reviewsDir)) {
        if (file.endsWith('.json')) existingReviewIds.add(file.slice(0, -5));
      }
    }
    // A submitted listing carries autoQA's review, so it isn't reviewed again.
    const newPlugins = findNewPluginsForCodeReview(
      applySubmittedListings(newlyEnriched, entries, listed),
      existingCatalog,
      existingReviewIds,
    ).slice(0, 5);
    await writeFile(newPluginsOut, JSON.stringify(newPlugins.map((r) => r.id)), 'utf8');
    if (newPlugins.length > 0) {
      console.log(`Queued ${newPlugins.length} new plugin(s) for automatic code review: ${newPlugins.map((r) => r.id).join(', ')}`);
    }
  }

  console.log(
    `Done! Wrote catalog.json (${catalog.totalCount} items) to ${args.outDir}; "npm run build" renders llms.txt and the feeds from it.`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
