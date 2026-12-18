import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { buildCatalogOutput, generateCategoryRss, generateLlmsTxt } from '../src/lib/generators.js';
import { enrichEntry } from '../src/lib/githubEnricher.js';
import { parseAwesomeReadme } from '../src/lib/readmeParser.js';
import type { CatalogResource, ParsedEntry } from '../src/lib/types.js';

interface CliArgs {
  source: string;
  branch: string;
  outDir: string;
  baseUrl: string;
  limit: number | null;
  concurrency: number;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    source: 'ScottKirvan/awesome-unreal',
    branch: 'main',
    outDir: path.resolve(process.cwd(), 'public'),
    baseUrl: 'https://scottkirvan.github.io/AwesomeUnreal/app',
    limit: null,
    concurrency: 6,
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
    } else if (flag === '--base-url' && next) {
      args.baseUrl = next;
      i += 1;
    } else if (flag === '--limit' && next) {
      const parsed = Number.parseInt(next, 10);
      if (!Number.isNaN(parsed) && parsed > 0) args.limit = parsed;
      i += 1;
    } else if (flag === '--concurrency' && next) {
      const parsed = Number.parseInt(next, 10);
      if (!Number.isNaN(parsed) && parsed > 0) args.concurrency = parsed;
      i += 1;
    }
  }

  return args;
}

async function runPool<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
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

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const token = process.env.GITHUB_TOKEN || undefined;
  const readmeUrl = `https://raw.githubusercontent.com/${args.source}/${args.branch}/README.md`;

  console.log(`Fetching ${readmeUrl}...`);
  const res = await fetch(readmeUrl, {
    headers: { 'User-Agent': 'AwesomeUnreal-Enricher/0.1' },
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch ${readmeUrl}: ${res.status} ${res.statusText}`);
  }

  const markdown = await res.text();
  let entries: ParsedEntry[] = parseAwesomeReadme(markdown);
  if (args.limit !== null) {
    entries = entries.slice(0, args.limit);
  }
  console.log(`Parsed ${entries.length} entries. Enriching with concurrency=${args.concurrency}...`);

  const readmesDir = path.join(args.outDir, 'readmes');
  const feedsDir = path.join(args.outDir, 'feeds');
  await mkdir(readmesDir, { recursive: true });
  await mkdir(feedsDir, { recursive: true });

  const enriched = await runPool(entries, args.concurrency, async (entry, idx) => {
    const result = await enrichEntry(entry, { token });
    if (result.readmeHtml) {
      await writeFile(path.join(readmesDir, `${entry.id}.html`), result.readmeHtml, 'utf8');
    }
    if ((idx + 1) % 25 === 0 || idx + 1 === entries.length) {
      console.log(`  Processed ${idx + 1}/${entries.length}`);
    }
    return result.resource;
  });

  const catalog = buildCatalogOutput(enriched, args.source);
  await writeFile(path.join(args.outDir, 'catalog.json'), JSON.stringify(catalog, null, 2), 'utf8');
  await writeFile(path.join(args.outDir, 'llms.txt'), generateLlmsTxt(catalog, args.baseUrl), 'utf8');

  const byCategory = new Map<string, { name: string; items: CatalogResource[] }>();
  for (const r of enriched) {
    const bucket = byCategory.get(r.categorySlug);
    if (bucket) {
      bucket.items.push(r);
    } else {
      byCategory.set(r.categorySlug, { name: r.category, items: [r] });
    }
  }

  for (const [slug, { name, items }] of byCategory.entries()) {
    const rss = generateCategoryRss(name, slug, items, args.baseUrl);
    await writeFile(path.join(feedsDir, `${slug}.xml`), rss, 'utf8');
  }

  console.log(
    `Done! Wrote catalog.json (${catalog.totalCount} items), llms.txt, and ${byCategory.size} RSS feeds to ${args.outDir}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
