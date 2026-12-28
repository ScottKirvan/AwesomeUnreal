import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const workerDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wranglerBin = path.join(workerDir, 'node_modules/wrangler/bin/wrangler.js');
const autoqaScript = path.join(workerDir, 'scripts/autoqa.mjs');
// npm run autoqa runs the script with tsx, since it imports the app's TypeScript.
const tsxCli = path.join(workerDir, 'node_modules/tsx/dist/cli.mjs');
const NOW = '2026-12-27T12:00:00.000Z';
const env = { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false', GITHUB_TOKEN: '' };

// The workflow's commands, run as it runs them, on a local database: wrangler d1 execute
// --command must return the rows of each guarded UPDATE ... RETURNING.
describe('given the autoqa script and a migrated local D1 database holding a received submission', () => {
  let root: string;
  let state: string;

  function query(sql: string): Record<string, unknown>[] {
    const out = execFileSync(process.execPath, [wranglerBin, 'd1', 'execute', 'DB', '--local', '--persist-to', state, '--json', '--command', sql], {
      cwd: root, encoding: 'utf8', env,
    });
    return JSON.parse(out)[0].results;
  }

  function autoqa(args: string[]) {
    return spawnSync(process.execPath, [tsxCli, autoqaScript, ...args, '--local', '--persist-to', state], { cwd: root, encoding: 'utf8', env });
  }

  const file = (name: string) => path.join(root, 'out', name);
  const json = (name: string) => JSON.parse(readFileSync(file(name), 'utf8'));
  const outputs = (name: string) =>
    Object.fromEntries(readFileSync(file(name), 'utf8').split('\n').filter(Boolean).map((l) => l.split(/=(.*)/s).slice(0, 2)));

  beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), 'worker-autoqa-cli-'));
    for (const entry of ['wrangler.jsonc', 'src', 'migrations']) cpSync(path.join(workerDir, entry), path.join(root, entry), { recursive: true });
    mkdirSync(path.join(root, '.assets'));
    mkdirSync(path.join(root, 'out'));
    state = path.join(root, 'state');
    execFileSync(process.execPath, [wranglerBin, 'd1', 'migrations', 'apply', 'DB', '--local', '--persist-to', state], { cwd: root, encoding: 'utf8', env });
    query(
      `INSERT INTO submissions (id, name, name_source, description, submitted_url, subject_url, category, status, created_at, updated_at)
       VALUES ('sub-cli', 'Site Tool', 'submitter', 'A tool', 'https://example.com/tool/', 'https://example.com/tool', 'Networking', 'received', '${NOW}', '${NOW}')`,
    );
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('when claim, pass1, finish and listed run in turn, then the submission is claimed once, decided and recorded', () => {
    const claimed = autoqa(['claim', '--run-id', '4242', '--out', file('claim.json'), '--github-output', file('claim.out')]);
    expect(claimed.stderr).toBe('');
    expect(claimed.status).toBe(0);
    expect(json('claim.json')).toMatchObject({ submission: { id: 'sub-cli', subjectUrl: 'https://example.com/tool', nameSource: 'submitter' }, waiting: 0 });
    expect(outputs('claim.out')).toEqual({ submission_id: 'sub-cli', waiting: '0' });

    const again = autoqa(['claim', '--run-id', '4243', '--out', file('claim2.json'), '--github-output', file('claim2.out')]);
    expect(again.status).toBe(0);
    expect(outputs('claim2.out')).toEqual({ submission_id: '', waiting: '0' });

    const first = autoqa(['pass1', '--claim', file('claim.json'), '--out', file('pass1.json'), '--github-output', file('pass1.out')]);
    expect(first.status, first.stderr).toBe(0);
    expect(outputs('pass1.out')).toEqual({ scan_url: '' });

    const done = autoqa([
      'finish', '--run-id', '4242', '--claim', file('claim.json'), '--pass1', file('pass1.json'), '--review', file('none.json'),
      '--scan-result', 'skipped', '--out', file('outcome.json'), '--github-output', file('finish.out'),
    ]);
    expect(done.status, done.stderr).toBe(0);
    expect(outputs('finish.out')).toEqual({ status: 'held', resource_id: '' });
    expect(query("SELECT status, autoqa_run_id, json_extract(autoqa_json, '$.outcome.safety.verdict') AS verdict FROM submissions")).toEqual([
      { status: 'held', autoqa_run_id: 4242, verdict: 'not_scanned' },
    ]);

    const replay = autoqa(['finish', '--run-id', '4242', '--claim', file('claim.json'), '--pass1', file('pass1.json'), '--scan-result', 'skipped', '--out', file('outcome2.json')]);
    expect(replay.status).not.toBe(0);
    expect(replay.stderr).toMatch(/no longer holds/);

    query("UPDATE submissions SET status = 'published', resource_id = 'site-tool-1'");
    const read = autoqa(['listed', '--out', file('listed.json')]);
    expect(read.status, read.stderr).toBe(0);
    expect(json('listed.json').submissions.map((s: { id: string; resourceId: string }) => [s.id, s.resourceId])).toEqual([['sub-cli', 'site-tool-1']]);
  }, 300_000);

  it('when run without a run id, a database flag or --out, then it fails before touching anything', () => {
    for (const args of [['claim', '--out', file('x.json')], ['claim', '--run-id', '1'], ['bogus', '--out', file('x.json')]]) {
      const result = autoqa(args);
      expect(result.status, args.join(' ')).not.toBe(0);
    }
    const remoteAndLocal = spawnSync(process.execPath, [tsxCli, autoqaScript, 'listed', '--local', '--remote', '--out', file('x.json')], { cwd: root, encoding: 'utf8', env });
    expect(remoteAndLocal.stderr).toMatch(/exactly one of --local or --remote/);
  }, 300_000);
});
