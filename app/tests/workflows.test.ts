import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { slicesPerDayFromCron } from '../src/lib/slice.js';

// GitHub expands ${{ }} before the shell runs, so any expression inside run: is
// pasted into the script as code. Values must reach scripts through env: instead.
const workflowsDir = path.resolve(process.cwd(), '../.github/workflows');

interface Step {
  name?: string;
  run?: unknown;
}

interface Workflow {
  jobs?: Record<string, { steps?: Step[] }>;
}

function runScriptsWithExpressions(file: string): string[] {
  const workflow = parse(readFileSync(path.join(workflowsDir, file), 'utf8')) as Workflow;
  const offenders: string[] = [];
  for (const [jobId, job] of Object.entries(workflow.jobs ?? {})) {
    for (const [i, step] of (job.steps ?? []).entries()) {
      if (typeof step.run === 'string' && step.run.includes('${{')) {
        offenders.push(`${file} › ${jobId} › ${step.name ?? `step ${i + 1}`}`);
      }
    }
  }
  return offenders;
}

describe('GitHub workflow run: scripts', () => {
  const files = readdirSync(workflowsDir).filter((f) => /\.ya?ml$/i.test(f));

  it('finds the workflows to check', () => {
    expect(files).toContain('deploy-pages.yml');
  });

  it.each(files)('%s has no ${{ }} expressions inside run: scripts', (file) => {
    expect(runScriptsWithExpressions(file)).toEqual([]);
  });
});

interface DeployWorkflow {
  on: {
    schedule?: Array<{ cron: string }>;
    workflow_dispatch?: { inputs?: Record<string, { options?: string[] }> };
  };
  jobs: Record<string, { steps?: Array<Step & { env?: Record<string, string> }> }>;
}

describe('deploy-pages.yml scheduled enrichment', () => {
  const workflow = parse(
    readFileSync(path.join(workflowsDir, 'deploy-pages.yml'), 'utf8'),
  ) as DeployWorkflow;
  const enrichStep = Object.values(workflow.jobs)
    .flatMap((job) => job.steps ?? [])
    .find((step) => typeof step.run === 'string' && step.run.includes('npm run enrich'));
  const script = String(enrichStep?.run ?? '');

  it('given the schedule, then it has one cron line that runs 4 times a day', () => {
    expect(workflow.on.schedule).toHaveLength(1);
    expect(slicesPerDayFromCron(workflow.on.schedule![0].cron)).toBe(4);
  });

  it('passes the trigger and the hand-started inputs to the enrich step through env', () => {
    expect(enrichStep?.env).toMatchObject({
      EVENT_NAME: '${{ github.event_name }}',
      ENRICH_MODE: '${{ inputs.enrich_mode }}',
      ENRICH_TARGET: '${{ inputs.target }}',
      ENRICH_SLICES: '${{ inputs.slices }}',
      ENRICH_SCHEDULE: '${{ github.event.schedule }}',
    });
  });

  it('given a hand-started run, then full, incremental, single and slice modes are offered', () => {
    const inputs = workflow.on.workflow_dispatch?.inputs ?? {};
    expect(inputs.enrich_mode?.options).toEqual(['incremental', 'full', 'single', 'slice']);
    expect(inputs.slices).toBeDefined();
  });

  it('checks the enrichment arguments before the docs build', () => {
    const steps = Object.values(workflow.jobs).flatMap((job) => job.steps ?? []);
    const docsBuild = steps.findIndex((s) => String(s.run ?? '').includes('docs:build'));
    expect(docsBuild).toBeGreaterThan(-1);
    expect(steps.indexOf(enrichStep!)).toBeLessThan(docsBuild);
  });

  const bash = findBash();

  describe.skipIf(!bash)('running the enrich step script (npm faked, argument check real)', { timeout: 30_000 }, () => {
    const run = (env: Record<string, string>, catalogExists = true) =>
      runEnrichStep(bash!, script, env, catalogExists);
    const enrichCalls = (calls: string[]) =>
      calls.filter((c) => c.startsWith('run enrich') && !c.includes('--check-args'));

    it('given a scheduled run, then it does a slice run sized from the cron that started it', () => {
      const result = run({ EVENT_NAME: 'schedule', ENRICH_SCHEDULE: '30 */6 * * *' });
      expect(result.status).toBe(0);
      expect(result.stdout).toContain('slices=4');
      expect(enrichCalls(result.npmCalls)).toEqual([
        'run enrich -- --mode slice --schedule 30 */6 * * *',
      ]);
    });

    it('given a hand-started slice run with no N, then it uses the N of the workflow schedule', () => {
      const result = run({ EVENT_NAME: 'workflow_dispatch', ENRICH_MODE: 'slice', ENRICH_SLICES: '' });
      expect(result.status).toBe(0);
      expect(result.stdout).toContain('slices=4');
      expect(enrichCalls(result.npmCalls)).toHaveLength(1);
      expect(enrichCalls(result.npmCalls)[0]).not.toContain('--slices');
    });

    it('given a hand-started slice run with N entered, then it uses that N', () => {
      const result = run({ EVENT_NAME: 'workflow_dispatch', ENRICH_MODE: 'slice', ENRICH_SLICES: '2' });
      expect(result.status).toBe(0);
      expect(result.stdout).toContain('slices=2');
      expect(enrichCalls(result.npmCalls)[0]).toContain('--slices 2');
    });

    it.each(['0', 'four', '-1'])(
      'given a hand-started slice run with N=%s, then it fails with a clear message before any build or enrichment work',
      (slices) => {
        const result = run({ EVENT_NAME: 'workflow_dispatch', ENRICH_MODE: 'slice', ENRICH_SLICES: slices });
        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain('--slices must be a positive whole number');
        expect(result.npmCalls.filter((c) => c !== 'ci' && !c.includes('--check-args'))).toEqual([]);
      },
    );

    it('given an invalid hand-started N and no cached catalog, then it still fails before any work', () => {
      const result = run({ EVENT_NAME: 'workflow_dispatch', ENRICH_MODE: 'slice', ENRICH_SLICES: '0' }, false);
      expect(result.status).not.toBe(0);
      expect(enrichCalls(result.npmCalls)).toEqual([]);
    });

    it('given the cached catalog is missing, then the run falls back to a full enrichment', () => {
      const result = run({ EVENT_NAME: 'schedule', ENRICH_SCHEDULE: '30 */6 * * *' }, false);
      expect(result.status).toBe(0);
      expect(enrichCalls(result.npmCalls)).toEqual(['run enrich -- --mode full']);
    });

    it('given a push to main, then no enrichment happens and the app is still built', () => {
      const result = run({ EVENT_NAME: 'push' });
      expect(result.status).toBe(0);
      expect(enrichCalls(result.npmCalls)).toEqual([]);
      expect(result.npmCalls).toContain('run build');
    });

    it('given a repository_dispatch from the Data Fork, then it does an incremental run', () => {
      const result = run({ EVENT_NAME: 'repository_dispatch' });
      expect(enrichCalls(result.npmCalls)).toEqual(['run enrich -- --mode incremental']);
    });

    it.each([
      [{ ENRICH_MODE: 'full' }, 'run enrich -- --mode full'],
      [{ ENRICH_MODE: 'incremental' }, 'run enrich -- --mode incremental'],
      [{ ENRICH_MODE: 'single', ENRICH_TARGET: 'foo-123456' }, 'run enrich -- --mode single --target foo-123456'],
    ])('given a hand-started %j run, then it is passed through unchanged', (inputs, expected) => {
      const result = run({ EVENT_NAME: 'workflow_dispatch', ...inputs });
      expect(result.status).toBe(0);
      expect(enrichCalls(result.npmCalls)).toEqual([expected]);
    });

    it('checks the arguments before typecheck, tests, enrichment and build', () => {
      const result = run({ EVENT_NAME: 'schedule', ENRICH_SCHEDULE: '30 */6 * * *' });
      const check = result.npmCalls.findIndex((c) => c.includes('--check-args'));
      expect(check).toBeGreaterThan(-1);
      expect(check).toBeLessThan(result.npmCalls.indexOf('run typecheck'));
    });
  });
});

// On Windows, a bare `bash` is usually WSL's, so use the Git for Windows one that sits
// next to git; skip if it can't be found. CI runs on Linux, where `bash` is fine.
function findBash(): string | null {
  if (process.platform !== 'win32') return 'bash';
  try {
    const gitExec = execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim();
    const gitBash = path.resolve(gitExec, '../../../bin/bash.exe');
    return existsSync(gitBash) ? gitBash : null;
  } catch {
    return null;
  }
}

const FAKE_NPM = `#!/usr/bin/env bash
echo "$*" >> "$NPM_LOG"
if [[ "$1" == "run" && "$2" == "enrich" && " $* " == *" --check-args "* ]]; then
  shift 3
  exec node "$TSX_CLI" "$ENRICH_SCRIPT" "$@"
fi
`;

// Runs the step's script the way GitHub Actions does (bash -eo pipefail, working
// directory app/) in a scratch repo layout, with npm replaced by a logger that only
// really runs the enrich CLI's offline --check-args.
function runEnrichStep(
  bash: string,
  stepScript: string,
  env: Record<string, string>,
  catalogExists: boolean,
) {
  const root = mkdtempSync(path.join(tmpdir(), 'enrich-step-'));
  try {
    const appDir = path.join(root, 'app');
    const binDir = path.join(root, 'bin');
    mkdirSync(path.join(appDir, 'public'), { recursive: true });
    mkdirSync(path.join(root, '.github', 'workflows'), { recursive: true });
    mkdirSync(binDir);
    copyFileSync(
      path.join(workflowsDir, 'deploy-pages.yml'),
      path.join(root, '.github', 'workflows', 'deploy-pages.yml'),
    );
    if (catalogExists) writeFileSync(path.join(appDir, 'public', 'catalog.json'), '{}');
    writeFileSync(path.join(binDir, 'npm'), FAKE_NPM, { mode: 0o755 });
    const scriptPath = path.join(root, 'step.sh');
    writeFileSync(scriptPath, stepScript);
    const npmLog = path.join(root, 'npm.log');
    writeFileSync(npmLog, '');

    const childEnv: Record<string, string | undefined> = { ...process.env };
    const pathKey = Object.keys(childEnv).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
    childEnv[pathKey] = `${binDir}${path.delimiter}${childEnv[pathKey] ?? ''}`;
    Object.assign(childEnv, {
      EVENT_NAME: '',
      ENRICH_MODE: '',
      ENRICH_TARGET: '',
      ENRICH_SLICES: '',
      ENRICH_SCHEDULE: '',
      ...env,
      NPM_LOG: npmLog,
      TSX_CLI: path.resolve(process.cwd(), 'node_modules/tsx/dist/cli.mjs'),
      ENRICH_SCRIPT: path.resolve(process.cwd(), 'scripts/enrich.ts'),
    });

    const result = spawnSync(bash, ['--noprofile', '--norc', '-eo', 'pipefail', scriptPath], {
      cwd: appDir,
      env: childEnv,
      encoding: 'utf8',
    });
    return {
      status: result.status,
      stdout: result.stdout,
      stderr: result.stderr,
      npmCalls: readFileSync(npmLog, 'utf8').split(/\r?\n/).filter(Boolean),
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
