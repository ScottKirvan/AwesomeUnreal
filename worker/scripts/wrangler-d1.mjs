import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.url);
const wranglerBin = path.join(path.dirname(require.resolve('wrangler/package.json')), 'bin/wrangler.js');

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
export async function wrangler(args) {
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
 * The flags that pick the database: --local (with --persist-to) or --remote, and --env.
 * @param {{ remote: boolean, persistTo?: string, env?: string }} options
 * @returns {string[]}
 */
export function whereFlags({ remote, persistTo, env }) {
  return [
    ...(remote ? ['--remote'] : ['--local', ...(persistTo ? ['--persist-to', persistTo] : [])]),
    ...(env ? ['--env', env] : []),
  ];
}

/**
 * Runs SQL with `wrangler d1 execute --command` and returns each statement's rows.
 * @param {{ remote: boolean, persistTo?: string, env?: string, database: string }} options
 * @returns {(sql: string) => Promise<Record<string, unknown>[][]>}
 */
export function d1Query(options) {
  const where = whereFlags(options);
  return async (sql) => {
    const out = await wrangler(['d1', 'execute', options.database, ...where, '--json', '--command', sql]);
    return /** @type {{ results: Record<string, unknown>[] }[]} */ (parseWranglerJson(out)).map((r) => r.results);
  };
}
