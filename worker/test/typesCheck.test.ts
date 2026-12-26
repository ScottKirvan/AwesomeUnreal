import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const workerDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wranglerBin = path.join(workerDir, 'node_modules/wrangler/bin/wrangler.js');
const scripts = (JSON.parse(readFileSync(path.join(workerDir, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts;

// The wrangler command a script runs, as arguments, e.g. "wrangler types --check" from typecheck.
function wranglerArgs(script: string, subcommand: string): string[] {
  const command = script.split('&&').map((part) => part.trim()).find((part) => part.startsWith(`wrangler ${subcommand}`));
  if (!command) throw new Error(`no "wrangler ${subcommand}" in: ${script}`);
  return command.split(/\s+/).slice(1);
}

describe('given a .dev.vars holding the Turnstile secret, as local development has', () => {
  let root: string;
  const committedTypes = readFileSync(path.join(workerDir, 'worker-configuration.d.ts'), 'utf8');

  const run = (args: string[]) =>
    spawnSync(process.execPath, [wranglerBin, ...args], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' },
    });

  beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), 'worker-types-'));
    for (const entry of ['wrangler.jsonc', 'worker-configuration.d.ts', 'types.env', 'src']) {
      cpSync(path.join(workerDir, entry), path.join(root, entry), { recursive: true });
    }
    writeFileSync(path.join(root, '.dev.vars'), 'TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA\n');
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('when wrangler types runs without the env file, then it types the secret from .dev.vars, which the env file prevents', () => {
    expect(run(['types', 'without-env-file.d.ts']).status).toBe(0);

    expect(readFileSync(path.join(root, 'without-env-file.d.ts'), 'utf8')).toContain('TURNSTILE_SECRET_KEY');
    expect(committedTypes).not.toContain('TURNSTILE_SECRET_KEY');
  });

  it("when typecheck's stale-types check runs, then the committed types are still up to date", () => {
    const result = run(wranglerArgs(scripts.typecheck, 'types'));

    expect(result.status, result.stdout + result.stderr).toBe(0);
  });

  it('when `npm run types` regenerates them, then they are byte for byte the committed types', () => {
    const result = run(wranglerArgs(scripts.types, 'types'));

    expect(result.status, result.stdout + result.stderr).toBe(0);
    // Git stores LF; a core.autocrlf checkout gives CRLF, which commits back as the same bytes.
    const lf = (text: string) => text.replace(/\r\n/g, '\n');
    expect(lf(readFileSync(path.join(root, 'worker-configuration.d.ts'), 'utf8'))).toBe(lf(committedTypes));
  });
});
