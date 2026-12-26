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
    expect(files).toContain('deploy.yml');
  });

  it.each(files)('%s names the deploy workflow by its current file name', (file) => {
    expect(readFileSync(path.join(workflowsDir, file), 'utf8')).not.toContain('deploy-pages');
  });

  it.each(files)('%s sets no SITE_HOST: the site has one address', (file) => {
    expect(readFileSync(path.join(workflowsDir, file), 'utf8')).not.toContain('SITE_HOST');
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

describe('deploy.yml scheduled enrichment', () => {
  const workflow = parse(
    readFileSync(path.join(workflowsDir, 'deploy.yml'), 'utf8'),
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

  it('given a hand-started slice run, then --schedule-file names this workflow, so N comes from its cron', () => {
    const scheduleFile = /--schedule-file ([^\s)]+)/.exec(script)?.[1];
    expect(scheduleFile).toBeDefined();
    expect(path.resolve(process.cwd(), scheduleFile!)).toBe(path.join(workflowsDir, 'deploy.yml'));
  });

  it('given the enrich step, then it builds neither the app nor the docs: the Cloudflare job does', () => {
    expect(script).not.toContain('npm run build');
    expect(script).not.toContain('docs:build');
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

    it('given a push to main, then no enrichment happens and the cached catalog is used', () => {
      const result = run({ EVENT_NAME: 'push' });
      expect(result.status).toBe(0);
      expect(enrichCalls(result.npmCalls)).toEqual([]);
      expect(result.stdout).toContain('Using cached enriched catalog');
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

interface FullStep extends Step {
  id?: string;
  uses?: string;
  if?: string;
  with?: Record<string, string>;
  env?: Record<string, string>;
  'continue-on-error'?: unknown;
}

interface FullJob {
  needs?: string | string[];
  if?: string;
  permissions?: Record<string, string>;
  outputs?: Record<string, string>;
  env?: Record<string, string>;
  steps?: FullStep[];
}

interface FullWorkflow {
  on: Record<string, { branches?: string[]; paths?: string[]; types?: string[] } | unknown>;
  permissions?: Record<string, string>;
  concurrency?: { group?: string; 'cancel-in-progress'?: boolean };
  jobs: Record<string, FullJob>;
}

const readWorkflow = (file: string) =>
  parse(readFileSync(path.join(workflowsDir, file), 'utf8')) as FullWorkflow;
const runText = (step: FullStep) => String(step.run ?? '');
const needsOf = (job: FullJob) => [job.needs ?? []].flat();

describe('deploy.yml Cloudflare deploy', () => {
  const workflow = readWorkflow('deploy.yml');
  const enrich = workflow.jobs.enrich;
  const cloudflare = workflow.jobs.cloudflare;
  const cfSteps = cloudflare?.steps ?? [];
  const credentialsStep = (enrich?.steps ?? []).find((s) => s.id === 'cloudflare-credentials');
  const stepIndex = (match: (s: FullStep) => boolean) => cfSteps.findIndex(match);

  it('given every trigger, then they are push to main, the schedule, the fork dispatch and manual runs', () => {
    expect(Object.keys(workflow.on).sort()).toEqual(['push', 'repository_dispatch', 'schedule', 'workflow_dispatch']);
    const push = workflow.on.push as { branches: string[]; paths: string[] };
    expect(push.branches).toEqual(['main']);
    expect((workflow.on.repository_dispatch as { types: string[] }).types).toEqual(['data-fork-updated']);
  });

  it('given a push that changes only the Worker, then the workflow runs and deploys it', () => {
    const push = workflow.on.push as { paths: string[] };
    expect(push.paths).toEqual(
      expect.arrayContaining(['docs/**', 'app/**', 'site-address.*', 'worker/**', '.github/workflows/deploy.yml']),
    );
  });

  it('given overlapping triggers, then runs queue in one concurrency group and never cancel a running one', () => {
    expect(workflow.concurrency?.group).toBeTruthy();
    expect(workflow.concurrency?.['cancel-in-progress']).toBe(false);
  });

  it('enriches once, in the enrich job', () => {
    const enrichJobs = Object.entries(workflow.jobs).flatMap(([id, job]) =>
      (job.steps ?? []).filter((s) => runText(s).includes('npm run enrich')).map(() => id),
    );
    expect(enrichJobs).toEqual(['enrich']);
  });

  it('given the GitHub Pages deploy is retired, then the jobs are enrich and cloudflare and none touches Pages', () => {
    expect(Object.keys(workflow.jobs)).toEqual(['enrich', 'cloudflare']);
    const pagesSteps = Object.values(workflow.jobs)
      .flatMap((job) => job.steps ?? [])
      .filter((s) => /^actions\/(configure-pages|upload-pages-artifact|deploy-pages)@/.test(s.uses ?? ''));
    expect(pagesSteps).toEqual([]);
  });

  it('given the token permissions, then the workflow can only read the repository', () => {
    expect(workflow.permissions).toEqual({ contents: 'read' });
    for (const [id, job] of Object.entries(workflow.jobs)) expect(job.permissions, id).toBeUndefined();
  });

  it('given the cached catalog, then it holds only enrichment output, not the files each build renders', () => {
    const cache = enrich.steps?.find((s) => s.uses?.startsWith('actions/cache@'));
    expect(cache?.with?.path?.split('\n').filter(Boolean).sort()).toEqual([
      'app/public/catalog.json',
      'app/public/readmes',
    ]);
  });

  it('given the enriched catalog, then the enrich job shares it and the Cloudflare job builds from it', () => {
    const upload = enrich.steps?.find((s) => s.uses?.startsWith('actions/upload-artifact@'));
    const download = cfSteps.find((s) => s.uses?.startsWith('actions/download-artifact@'));
    expect(upload?.with?.path?.split('\n').filter(Boolean).sort()).toEqual([
      'app/public/catalog.json',
      'app/public/readmes',
      'app/src/data/news.json',
    ]);
    expect(download?.with?.name).toBe(upload?.with?.name);
    expect(download?.with?.path).toBe('app');
    const enrichIndex = enrich.steps!.findIndex((s) => runText(s).includes('npm run enrich'));
    expect(enrich.steps!.indexOf(upload!)).toBeGreaterThan(enrichIndex);
  });

  it('given the credentials check, then it sees only whether the secrets are set, not their values', () => {
    expect(credentialsStep?.env).toEqual({
      HAS_API_TOKEN: "${{ secrets.CLOUDFLARE_API_TOKEN != '' }}",
      HAS_ACCOUNT_ID: "${{ secrets.CLOUDFLARE_ACCOUNT_ID != '' }}",
    });
    expect(enrich.outputs?.cloudflare).toBe('${{ steps.cloudflare-credentials.outputs.deploy }}');
  });

  it('given the Cloudflare job, then it runs after enrichment only when the credentials are present', () => {
    expect(needsOf(cloudflare)).toEqual(['enrich']);
    expect(cloudflare.if).toBe("needs.enrich.outputs.cloudflare == 'true'");
  });

  it('builds the app and docs, checks the bundle and config, migrates, loads the catalog, then deploys', () => {
    const order = [
      stepIndex((s) => s.uses?.startsWith('actions/download-artifact@') ?? false),
      stepIndex((s) => runText(s).includes('npm run build')),
      stepIndex((s) => runText(s).includes('npm run docs:build')),
      stepIndex((s) => runText(s).includes('npm run stage')),
      stepIndex((s) => /wrangler deploy --dry-run\b/.test(runText(s))),
      stepIndex((s) => runText(s).includes('npm run check-deploy-config')),
      stepIndex((s) => runText(s).includes('wrangler d1 migrations apply DB --remote')),
      stepIndex((s) => runText(s).includes('npm run load-catalog -- --remote --catalog ../app/public/catalog.json')),
      stepIndex((s) => /wrangler deploy\s*$/m.test(runText(s))),
    ];
    expect(order.every((i) => i > -1), JSON.stringify(order)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(new Set(order).size).toBe(order.length);
  });

  it('given any step fails, then the job stops before the deploy', () => {
    for (const step of cfSteps) {
      expect(step.if, step.name).toBeUndefined();
      expect(step['continue-on-error'], step.name).toBeUndefined();
    }
  });

  it('gives the deploy credentials only to the steps that reach Cloudflare', () => {
    expect(JSON.stringify(cloudflare.env ?? {})).not.toContain('secrets.');
    const withToken = cfSteps.filter((s) => s.env?.CLOUDFLARE_API_TOKEN).map((s) => runText(s).trim());
    expect(withToken).toHaveLength(3);
    for (const step of cfSteps.filter((s) => s.env?.CLOUDFLARE_API_TOKEN)) {
      expect(step.env).toMatchObject({
        CLOUDFLARE_API_TOKEN: '${{ secrets.CLOUDFLARE_API_TOKEN }}',
        CLOUDFLARE_ACCOUNT_ID: '${{ secrets.CLOUDFLARE_ACCOUNT_ID }}',
      });
    }
    const secretUsers = Object.entries(workflow.jobs).flatMap(([id, job]) =>
      (job.steps ?? [])
        .filter((s) => /secrets\.CLOUDFLARE_\w+ }}/.test(JSON.stringify(s.env ?? {})))
        .map(() => id),
    );
    expect(new Set(secretUsers)).toEqual(new Set(['cloudflare']));
  });

  const bash = findBash();

  describe.skipIf(!bash)('running the credentials check script', { timeout: 30_000 }, () => {
    const run = (env: Record<string, string>) => runOutputStep(bash!, runText(credentialsStep ?? {}), env);

    it('given both secrets are set, then the Cloudflare job is told to deploy', () => {
      const result = run({ HAS_API_TOKEN: 'true', HAS_ACCOUNT_ID: 'true' });
      expect(result.status).toBe(0);
      expect(result.outputs).toEqual({ deploy: 'true' });
      expect(result.stdout).not.toContain('::notice');
    });

    it.each([
      [{ HAS_API_TOKEN: 'false', HAS_ACCOUNT_ID: 'false' }, ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID']],
      [{ HAS_API_TOKEN: 'true', HAS_ACCOUNT_ID: 'false' }, ['CLOUDFLARE_ACCOUNT_ID']],
      [{ HAS_API_TOKEN: 'false', HAS_ACCOUNT_ID: 'true' }, ['CLOUDFLARE_API_TOKEN']],
    ])('given %j, then the job is skipped with a notice naming %j, and the step succeeds', (env, missing) => {
      const result = run(env);
      expect(result.status).toBe(0);
      expect(result.outputs).toEqual({ deploy: 'false' });
      const notice = result.stdout.split('\n').find((l) => l.startsWith('::notice'));
      for (const name of missing) expect(notice).toContain(name);
      expect(notice).toContain('not deployed');
      expect(notice).not.toContain('GitHub Pages');
    });
  });
});

describe('worker-ci.yml', () => {
  const steps = Object.values(readWorkflow('worker-ci.yml').jobs).flatMap((job) => job.steps ?? []);

  it('given a pull request, then it builds the Cloudflare deploy bundle with no Cloudflare account', () => {
    const workerStep = steps.find((s) => runText(s).includes('wrangler deploy --dry-run'));
    expect(workerStep).toBeDefined();
    const script = runText(workerStep!);
    expect(script.indexOf('npm run stage')).toBeGreaterThan(-1);
    expect(script.indexOf('npm run stage')).toBeLessThan(script.indexOf('wrangler deploy --dry-run'));
    expect(JSON.stringify(steps)).not.toContain('secrets.');
  });
});

// Runs a step script with bash and returns what it wrote to $GITHUB_OUTPUT.
function runOutputStep(bash: string, stepScript: string, env: Record<string, string>) {
  const root = mkdtempSync(path.join(tmpdir(), 'output-step-'));
  try {
    const scriptPath = path.join(root, 'step.sh');
    const outputFile = path.join(root, 'output');
    writeFileSync(scriptPath, stepScript);
    writeFileSync(outputFile, '');
    const result = spawnSync(bash, ['--noprofile', '--norc', '-eo', 'pipefail', scriptPath], {
      cwd: root,
      env: { ...process.env, ...env, GITHUB_OUTPUT: outputFile },
      encoding: 'utf8',
    });
    const outputs = Object.fromEntries(
      readFileSync(outputFile, 'utf8')
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line) => line.split(/=(.*)/s).slice(0, 2)),
    );
    return { status: result.status, stdout: result.stdout, stderr: result.stderr, outputs };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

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
      path.join(workflowsDir, 'deploy.yml'),
      path.join(root, '.github', 'workflows', 'deploy.yml'),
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
