import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { siteResources } from '../../app/src/lib/catalog.js';
import { loadCurationData } from '../../app/src/lib/curation.js';
import { READ_STATE_SQL, catalogRecords, loadCatalog, storedRecords } from './catalog-load.mjs';

const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.url);
const wranglerBin = path.join(path.dirname(require.resolve('wrangler/package.json')), 'bin/wrangler.js');
const workerDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.resolve(workerDir, '../app');

const USAGE =
  'Usage: node scripts/load-catalog.mjs (--local [--persist-to <dir>] | --remote) ' +
  '[--env <wrangler environment>] [--database <name-or-binding>] [--catalog <catalog.json>]';

/**
 * @typedef {{
 *   remote: boolean,
 *   persistTo: string | undefined,
 *   env: string | undefined,
 *   database: string,
 *   catalog: string,
 * }} LoadOptions
 */

/**
 * @param {string[]} argv
 * @returns {LoadOptions}
 */
export function parseLoadArgs(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      local: { type: 'boolean', default: false },
      remote: { type: 'boolean', default: false },
      'persist-to': { type: 'string' },
      env: { type: 'string' },
      database: { type: 'string', default: 'DB' },
      catalog: { type: 'string', default: path.resolve(workerDir, '../app/public/catalog.json') },
    },
    strict: true,
  });
  if (values.local === values.remote) throw new Error(`Pass exactly one of --local or --remote.\n${USAGE}`);
  if (values['persist-to'] !== undefined && values.remote) throw new Error(`--persist-to is only for --local.\n${USAGE}`);
  return {
    remote: values.remote,
    persistTo: values['persist-to'],
    env: values.env,
    database: values.database,
    catalog: values.catalog,
  };
}

/**
 * A catalog.json's resources as the site shows them, by the app's own siteResources:
 * curation.json applied, UE versions normalized and saved code reviews overlaid. Rejected
 * resources are kept, with their curation, so a rejection keeps the row and its images;
 * the API hides them.
 * @param {unknown} catalog
 * @param {string} appRoot the app folder holding src/data/curation.json and data/code-reviews
 * @returns {import('./catalog-load.mjs').CatalogRecord[]}
 */
export function siteRecords(catalog, appRoot = appDir) {
  const curationFile = path.join(appRoot, 'src/data/curation.json');
  if (!existsSync(curationFile)) throw new Error(`${curationFile} is missing, so the records can't be curated`);
  const resources = /** @type {import('../../app/src/lib/types.js').CatalogResource[]} */ (
    /** @type {unknown} */ (catalogRecords(catalog))
  );
  const shown = siteResources(resources, {
    curation: loadCurationData(curationFile),
    reviewsDir: path.join(appRoot, 'data/code-reviews'),
    includeRejected: true,
  });
  return /** @type {import('./catalog-load.mjs').CatalogRecord[]} */ (/** @type {unknown} */ (shown));
}

/**
 * The bucket of the Worker's BUCKET binding, so the loader and the Worker can't disagree.
 * @param {{ r2_buckets?: { binding: string, bucket_name?: string }[] }} config
 * @returns {string}
 */
export function bucketName(config) {
  const binding = config.r2_buckets?.find((b) => b.binding === 'BUCKET');
  if (!binding?.bucket_name) throw new Error('The wrangler config has no R2 binding BUCKET with a bucket_name');
  return binding.bucket_name;
}

/**
 * Remote `d1 execute --file` prints D1 import progress on stdout before the JSON, so
 * parse from the first line that opens a JSON array or object.
 * @param {string} out
 * @returns {unknown}
 */
export function parseWranglerJson(out) {
  const start = out.search(/^[[{]/m);
  if (start < 0) throw new Error(`wrangler printed no JSON:\n${out}`);
  return JSON.parse(out.slice(start));
}

/**
 * @param {string[]} args
 * @returns {Promise<string>}
 */
async function wrangler(args) {
  try {
    const { stdout } = await execFileAsync(process.execPath, [wranglerBin, ...args], {
      encoding: 'utf8',
      maxBuffer: 512 * 1024 * 1024,
    });
    return stdout;
  } catch (error) {
    const { stdout = '', stderr = '' } = /** @type {{ stdout?: string, stderr?: string }} */ (error);
    throw new Error(`wrangler ${args.slice(0, 3).join(' ')} failed:\n${stderr}${stdout}`, { cause: error });
  }
}

/**
 * The same commands for both targets; only the --local/--remote flag differs. --env
 * picks the wrangler environment whose DB and BUCKET bindings every command uses.
 * @param {LoadOptions & { bucket: string }} options
 * @returns {import('./catalog-load.mjs').CatalogTarget}
 */
export function wranglerTarget({ remote, persistTo, env, database, bucket }) {
  const where = [
    ...(remote ? ['--remote'] : ['--local', ...(persistTo ? ['--persist-to', persistTo] : [])]),
    ...(env ? ['--env', env] : []),
  ];

  /**
   * @param {string} sql
   * @returns {Promise<Record<string, unknown>[][]>} each statement's rows
   */
  async function query(sql) {
    const out = await wrangler(['d1', 'execute', database, ...where, '--json', '--command', sql]);
    return /** @type {{ results: Record<string, unknown>[] }[]} */ (parseWranglerJson(out)).map((r) => r.results);
  }

  /** @param {Record<string, unknown>[]} rows */
  const keysOf = (rows) => rows.map((r) => String(r.r2_key));

  return {
    async readState() {
      const [records, pending] = await query(
        `${READ_STATE_SQL}; SELECT r2_key FROM r2_pending_deletes`,
      );
      return {
        records: storedRecords(records),
        pendingKeys: keysOf(pending),
      };
    },

    async readPendingKeys() {
      const [pending] = await query('SELECT r2_key FROM r2_pending_deletes');
      return keysOf(pending);
    },

    // wrangler (4.176.0) treats a 404 from R2's delete as done, so a key that's already
    // gone succeeds remotely; locally, R2's delete() of a missing key resolves.
    async deleteObjects(keys) {
      for (const key of keys) {
        await wrangler(['r2', 'object', 'delete', `${bucket}/${key}`, ...where]);
      }
    },

    // `d1 execute --file` runs the whole file as one transaction: locally as one D1
    // batch, remotely through D1's import, which returns the database to its original
    // state if the execution fails.
    async execute(statements) {
      const dir = mkdtempSync(path.join(tmpdir(), 'load-catalog-'));
      try {
        const file = path.join(dir, 'load.sql');
        writeFileSync(file, statements.map((s) => `${s};\n`).join(''));
        const out = await wrangler(['d1', 'execute', database, ...where, '--file', file, '--yes', '--json']);
        const rowsWritten = /** @type {{ meta?: { rows_written?: unknown } }[]} */ (parseWranglerJson(out))[0]?.meta
          ?.rows_written;
        return { rowsWritten: typeof rowsWritten === 'number' ? rowsWritten : null };
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = parseLoadArgs(process.argv.slice(2));
    // The same wrangler config, found from the working directory, that the wrangler commands use.
    const { unstable_readConfig } = await import('wrangler');
    const bucket = bucketName(unstable_readConfig({ env: options.env }));
    const records = siteRecords(JSON.parse(readFileSync(options.catalog, 'utf8')));
    const result = await loadCatalog({ records, target: wranglerTarget({ ...options, bucket }) });
    const rowsWritten = result.rowsWritten ?? 'not reported by wrangler for a local database';
    console.log(
      `Loaded ${records.length} resources from ${options.catalog} into D1 ${options.database} ` +
        `(${options.remote ? 'remote' : 'local'}, ${options.env ? `--env ${options.env}` : 'top-level config'}): ${result.inserted} inserted, ${result.updated} updated, ${result.reordered} reordered, ` +
        `${result.deleted} deleted, ${result.objectsDeleted} R2 objects deleted, rows written: ${rowsWritten}`,
    );
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
