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
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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

    describe('given listed submissions were read from D1', () => {
      let dir: string;
      let listed: string;
      beforeAll(() => {
        dir = mkdtempSync(path.join(tmpdir(), 'listed-'));
        listed = path.join(dir, 'listed-submissions.json');
        writeFileSync(listed, JSON.stringify({ submissions: [] }));
      });
      afterAll(() => rmSync(dir, { recursive: true, force: true }));

      it.each([
        [{ EVENT_NAME: 'push' }, 'run enrich -- --mode incremental'],
        [{ EVENT_NAME: 'schedule', ENRICH_SCHEDULE: '30 */6 * * *' }, 'run enrich -- --mode slice --schedule 30 */6 * * *'],
        [{ EVENT_NAME: 'repository_dispatch' }, 'run enrich -- --mode incremental'],
        [{ EVENT_NAME: 'workflow_dispatch', ENRICH_MODE: 'single', ENRICH_TARGET: 'foo-123456' }, 'run enrich -- --mode single --target foo-123456'],
      ])('given a %j run, then the enrichment merges them, and a push enriches instead of shipping the shared cache', (env, expected) => {
        const result = run({ ...env, LISTED_SUBMISSIONS: listed });
        expect(result.status, result.stderr).toBe(0);
        expect(enrichCalls(result.npmCalls)).toEqual([`${expected} --submissions ${listed}`]);
        expect(result.stdout).toContain('listed submissions=0');
      });

      it('given the cached catalog is missing, then the full enrichment merges them too', () => {
        const result = run({ EVENT_NAME: 'push', LISTED_SUBMISSIONS: listed }, false);
        expect(enrichCalls(result.npmCalls)).toEqual([`run enrich -- --mode full --submissions ${listed}`]);
      });

      it('given the file is not a listed-submissions file, then it fails before any work', () => {
        writeFileSync(path.join(dir, 'bad.json'), '{}');
        const result = run({ EVENT_NAME: 'push', LISTED_SUBMISSIONS: path.join(dir, 'bad.json') });
        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain('no "submissions" array');
        expect(enrichCalls(result.npmCalls)).toEqual([]);
      });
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
  'working-directory'?: string;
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
      expect.arrayContaining(['docs/**', 'app/**', 'site-address.*', 'web-analytics.*', 'build-environment.*', 'worker/**', '.github/workflows/deploy.yml']),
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

  it('given the GitHub Pages deploy is retired, then the jobs are enrich, cloudflare, and auto_code_review and none touches Pages', () => {
    expect(Object.keys(workflow.jobs)).toEqual(['enrich', 'cloudflare', 'auto_code_review']);
    const pagesSteps = Object.values(workflow.jobs)
      .flatMap((job) => job.steps ?? [])
      .filter((s) => /^actions\/(configure-pages|upload-pages-artifact|deploy-pages)@/.test(s.uses ?? ''));
    expect(pagesSteps).toEqual([]);
  });

  it('given the token permissions, then enrich/cloudflare only read the repository and auto_code_review only dispatches workflows', () => {
    expect(workflow.permissions).toEqual({ contents: 'read' });
    for (const [id, job] of Object.entries(workflow.jobs)) {
      if (id === 'auto_code_review') {
        expect(job.permissions, id).toEqual({ actions: 'write' });
      } else {
        expect(job.permissions, id).toBeUndefined();
      }
    }
  });

  it('given the cache, then it holds the enrichment output and the last news, not the files each build renders', () => {
    const cache = enrich.steps?.find((s) => s.uses?.startsWith('actions/cache@'));
    expect(cache?.with?.path?.split('\n').filter(Boolean).sort()).toEqual([
      'app/public/catalog.json',
      'app/public/readmes',
      'app/src/data/news.json',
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
      stepIndex((s) => runText(s).includes('npm run load-catalog -- --remote')),
      stepIndex((s) => /wrangler deploy(?! --dry-run)/.test(runText(s))),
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
        .map((s) => `${id} › ${s.name}`),
    );
    expect(secretUsers.sort()).toEqual(
      [
        'enrich › Read Listed Submissions',
        ...cfSteps.filter((s) => s.env?.CLOUDFLARE_API_TOKEN).map((s) => `cloudflare › ${s.name}`),
      ].sort(),
    );
  });

  it('given the listed submissions, then they are read from the target\'s D1 before enrichment, only when the deploy will run', () => {
    const steps = enrich.steps ?? [];
    const read = steps.find((s) => s.name === 'Read Listed Submissions');
    expect(read?.if).toBe("steps.cloudflare-credentials.outputs.deploy == 'true'");
    expect(read?.env).toMatchObject({ WRANGLER_ENV: '${{ steps.deploy-target.outputs.wrangler_env }}' });
    expect(runText(read!)).toContain(
      'npm run autoqa -- listed --remote ${WRANGLER_ENV:+--env "$WRANGLER_ENV"} --out /tmp/listed-submissions.json',
    );
    const enrichStep = steps.find((s) => runText(s).includes('npm run enrich'));
    expect(enrichStep?.env?.LISTED_SUBMISSIONS).toBe('/tmp/listed-submissions.json');
    expect(steps.indexOf(read!)).toBeLessThan(steps.indexOf(enrichStep!));
    expect(steps.indexOf(read!)).toBeGreaterThan(steps.indexOf(credentialsStep!));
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
  const dryRunSteps = steps.filter((s) => runText(s).includes('wrangler deploy --dry-run'));
  const dryRunOf = (flag: RegExp) => dryRunSteps.find((s) => flag.test(runText(s)));

  it('given a pull request, then it builds both deploy bundles with no Cloudflare account', () => {
    expect(dryRunSteps).toHaveLength(2);
    for (const step of dryRunSteps) {
      const script = runText(step);
      expect(script.indexOf('npm run stage'), step.name).toBeGreaterThan(-1);
      expect(script.indexOf('npm run stage'), step.name).toBeLessThan(script.indexOf('wrangler deploy --dry-run'));
    }
    expect(JSON.stringify(steps)).not.toContain('secrets.');
  });

  it('given the production bundle, then it is built, staged and dry-run with no SITE_ENV and no --env', () => {
    const production = dryRunOf(/wrangler deploy --dry-run\s*$/m);
    expect(production).toBeDefined();
    const upToIt = steps.slice(0, steps.indexOf(production!) + 1);
    for (const step of upToIt) expect(step.env?.SITE_ENV, step.name).toBeUndefined();
    expect(upToIt.some((s) => runText(s).includes('npm run build'))).toBe(true);
    expect(upToIt.some((s) => runText(s).includes('npm run docs:build'))).toBe(true);
  });

  it('given the staging bundle, then the app and docs are rebuilt, then staged, tested and dry-run for staging', () => {
    const staging = dryRunOf(/wrangler deploy --dry-run --env staging\s*$/m);
    expect(staging).toBeDefined();
    const index = steps.indexOf(staging!);
    const stagingSteps = steps.filter((s) => s.env?.SITE_ENV === 'staging');
    expect(stagingSteps).toContain(staging);
    const builds = stagingSteps.filter(
      (s) => runText(s).includes('npm run build') || runText(s).includes('npm run docs:build'),
    );
    expect(builds).toHaveLength(2);
    for (const build of builds) {
      expect(steps.indexOf(build)).toBeGreaterThan(steps.indexOf(dryRunOf(/wrangler deploy --dry-run\s*$/m)!));
      expect(steps.indexOf(build)).toBeLessThan(index);
    }
    const script = runText(staging!);
    expect(script.indexOf('npm run stage')).toBeLessThan(script.indexOf('test/acceptance.test.ts'));
    expect(script.indexOf('test/acceptance.test.ts')).toBeLessThan(script.indexOf('wrangler deploy --dry-run'));
  });

  it('given the Worker test suite, then it is split across parallel shard jobs that together run every test once', () => {
    const workflow = readWorkflow('worker-ci.yml') as FullWorkflow & {
      jobs: Record<string, FullJob & { strategy?: { matrix?: { shard?: number[] }; 'fail-fast'?: boolean } }>;
    };
    const sharded = Object.values(workflow.jobs).filter((job) => job.strategy?.matrix?.shard);
    expect(sharded).toHaveLength(1);
    const [job] = sharded;
    const shards = job.strategy!.matrix!.shard!;
    expect(shards).toEqual(Array.from({ length: shards.length }, (_, i) => i + 1));
    expect(shards.length).toBeGreaterThan(1);
    expect(job.strategy!['fail-fast']).toBe(false);
    const runSteps = (job.steps ?? []).filter((step) => /vitest run/.test(runText(step)));
    expect(runSteps).toHaveLength(1);
    expect(runText(runSteps[0])).toContain(`vitest run --shard="$SHARD/${shards.length}" --maxWorkers=2`);
    expect(runSteps[0].env?.SHARD).toBe('${{ matrix.shard }}');
    expect(steps.some((s) => /npm test\b/.test(runText(s)))).toBe(false);
  });

  it('given a newer push to the same pull request, then the older Worker CI run is cancelled', () => {
    const workflow = readWorkflow('worker-ci.yml');
    expect(workflow.concurrency?.['cancel-in-progress']).toBe(true);
    expect(workflow.concurrency?.group).toContain('github.ref');
  });
});

describe('workflows that start deploy.yml', () => {
  const files = readdirSync(workflowsDir).filter((f) => /\.ya?ml$/i.test(f));
  const startLines = (file: string) =>
    readFileSync(path.join(workflowsDir, file), 'utf8')
      .split('\n')
      .filter((l) => /gh workflow run deploy\.yml/.test(l));

  it.each(files)('%s names the deploy target of every deploy.yml run it starts', (file) => {
    for (const line of startLines(file)) expect(line).toMatch(/-f deploy_target=(staging|production)\b/);
  });

  it('given code-review.yml saves a review to main, then it refreshes production from main', () => {
    const [line] = startLines('code-review.yml');
    expect(line).toMatch(/--ref main\b/);
    expect(line).toMatch(/-f deploy_target=production\b/);
  });
});

// The one script that chooses a deploy target, run by deploy.yml and code-review.yml.
const DEPLOY_TARGET_SCRIPT = path.resolve(workflowsDir, '../scripts/deploy-target.sh');
const DEPLOY_TARGET_RUN = 'bash .github/scripts/deploy-target.sh';

describe('deploy.yml deploy targets', () => {
  const workflow = readWorkflow('deploy.yml');
  const enrich = workflow.jobs.enrich;
  const cloudflare = workflow.jobs.cloudflare;
  const targetStep = (enrich.steps ?? []).find((s) => s.id === 'deploy-target');
  const ENV_FLAG = '${WRANGLER_ENV:+--env "$WRANGLER_ENV"}';

  it('given a manual run, then it offers staging and production, staging by default', () => {
    const inputs = (workflow.on.workflow_dispatch as { inputs: Record<string, unknown> }).inputs;
    expect(inputs.deploy_target).toMatchObject({ type: 'choice', options: ['staging', 'production'], default: 'staging' });
  });

  it('given the enrich job, then choosing the target follows the checkout, before the cache or enrichment', () => {
    expect(targetStep).toBeDefined();
    expect(enrich.steps?.[0]?.uses).toMatch(/^actions\/checkout@/);
    expect(enrich.steps?.[1]).toBe(targetStep);
    expect(targetStep?.run).toBe(DEPLOY_TARGET_RUN);
    expect(targetStep?.env).toEqual({
      EVENT_NAME: '${{ github.event_name }}',
      DEPLOY_TARGET: '${{ inputs.deploy_target }}',
    });
    expect(enrich.outputs).toMatchObject({
      site_env: '${{ steps.deploy-target.outputs.site_env }}',
      wrangler_env: '${{ steps.deploy-target.outputs.wrangler_env }}',
    });
  });

  it('given the Cloudflare job, then every build, check and wrangler command gets the chosen target', () => {
    expect(cloudflare.env).toMatchObject({
      SITE_ENV: '${{ needs.enrich.outputs.site_env }}',
      WRANGLER_ENV: '${{ needs.enrich.outputs.wrangler_env }}',
    });
    for (const step of cloudflare.steps ?? []) {
      expect(step.env?.SITE_ENV, step.name).toBeUndefined();
      expect(step.env?.WRANGLER_ENV, step.name).toBeUndefined();
      for (const line of runText(step).split('\n')) {
        if (/wrangler |check-deploy-config|load-catalog/.test(line)) expect(line, step.name).toContain(ENV_FLAG);
      }
    }
  });

  describe('the concurrency group', () => {
    const group = workflow.concurrency?.group ?? '';
    const groupOf = (context: Record<string, unknown>) =>
      group.replace(/\$\{\{(.*?)\}\}/gs, (_m, expression: string) => String(evaluateExpression(expression, context)));
    const main = 'refs/heads/main';
    const dispatch = (deployTarget: string, ref: string) => ({
      github: { event_name: 'workflow_dispatch', ref, run_id: '42' },
      inputs: { deploy_target: deployTarget },
    });

    it.each(['push', 'schedule', 'repository_dispatch'])('given a %s run, then it queues as production', (event) => {
      expect(groupOf({ github: { event_name: event, ref: main, run_id: '42' }, inputs: {} })).toBe('deploy-production');
    });

    it('given a manual production run on main, then it queues as production', () => {
      expect(groupOf(dispatch('production', main))).toBe('deploy-production');
    });

    it.each([main, 'refs/heads/feat/x'])(
      'given a manual staging run on %s, then it queues as staging, apart from production',
      (ref) => {
        expect(groupOf(dispatch('staging', ref))).toBe('deploy-staging');
      },
    );

    it.each([
      ['production', 'refs/heads/feat/x'],
      ['prod', main],
      ['', main],
    ])(
      'given a manual %j run on %s, then it has a group of its own, so it can neither wait on nor cancel a real deploy',
      (target, ref) => {
        expect(groupOf(dispatch(target, ref))).toBe('deploy-42');
      },
    );

    it('then runs for one target queue and never cancel a running one', () => {
      expect(workflow.concurrency?.['cancel-in-progress']).toBe(false);
    });
  });

  const bash = findBash();

  describe.skipIf(!bash)('running .github/scripts/deploy-target.sh', { timeout: 30_000 }, () => {
    const run = (env: Record<string, string>) => runOutputStep(bash!, readFileSync(DEPLOY_TARGET_SCRIPT, 'utf8'), env);
    const main = 'refs/heads/main';

    it.each(['push', 'schedule', 'repository_dispatch'])('given a %s run on main, then it deploys production', (event) => {
      const result = run({ EVENT_NAME: event, DEPLOY_TARGET: '', GITHUB_REF: main });
      expect(result.status).toBe(0);
      expect(result.outputs).toEqual({ site_env: 'production', wrangler_env: '' });
    });

    it('given a manual production run on main, then it deploys production', () => {
      const result = run({ EVENT_NAME: 'workflow_dispatch', DEPLOY_TARGET: 'production', GITHUB_REF: main });
      expect(result.status).toBe(0);
      expect(result.outputs).toEqual({ site_env: 'production', wrangler_env: '' });
    });

    it.each([main, 'refs/heads/feat/x', 'refs/tags/v1.0.0'])(
      'given a manual staging run on %s, then it deploys staging',
      (ref) => {
        const result = run({ EVENT_NAME: 'workflow_dispatch', DEPLOY_TARGET: 'staging', GITHUB_REF: ref });
        expect(result.status).toBe(0);
        expect(result.outputs).toEqual({ site_env: 'staging', wrangler_env: 'staging' });
      },
    );

    it.each([
      ['workflow_dispatch', 'production', 'refs/heads/feat/x'],
      ['workflow_dispatch', 'production', 'refs/heads/mainline'],
      ['workflow_dispatch', 'production', 'refs/tags/v1.0.0'],
      ['push', '', 'refs/heads/feat/x'],
      ['schedule', '', 'refs/heads/feat/x'],
    ])('given a %s %j run on %s, then it fails before anything, naming main', (event, target, ref) => {
      const result = run({ EVENT_NAME: event, DEPLOY_TARGET: target, GITHUB_REF: ref });
      expect(result.status).not.toBe(0);
      expect(result.outputs).toEqual({});
      expect(result.stdout).toMatch(/::error.*production.*refs\/heads\/main/);
    });

    it.each([
      ['workflow_dispatch', 'prod'],
      ['workflow_dispatch', ''],
      ['workflow_dispatch', 'Production'],
      ['pull_request', ''],
      ['', ''],
    ])('given a %j run with target %j, then it fails, saying what it accepts', (event, target) => {
      const result = run({ EVENT_NAME: event, DEPLOY_TARGET: target, GITHUB_REF: main });
      expect(result.status).not.toBe(0);
      expect(result.outputs).toEqual({});
      expect(result.stdout).toContain('::error');
    });
  });

  describe.skipIf(!bash)('running the Cloudflare job scripts (npm and npx faked)', { timeout: 60_000 }, () => {
    const commands = (target: { SITE_ENV: string; WRANGLER_ENV: string; GITHUB_REF_NAME: string }) =>
      runJobScripts(bash!, cloudflare.steps ?? [], target);

    it('given production, then no command names a wrangler environment, so each uses the top-level config, and the Worker learns its branch', () => {
      expect(commands({ SITE_ENV: 'production', WRANGLER_ENV: '', GITHUB_REF_NAME: 'main' })).toEqual([
        'npm ci',
        'npm run build',
        'npm ci',
        'npm run docs:build',
        'npm ci',
        'npm run stage',
        'npx wrangler deploy --dry-run --var DEPLOY_REF:main',
        'npm run check-deploy-config --',
        'npx wrangler d1 migrations apply DB --remote',
        'npm run load-catalog -- --remote --catalog ../app/public/catalog.json',
        'npx wrangler deploy --var DEPLOY_REF:main',
      ]);
    });

    it('given staging, then every check, migration, load and deploy names --env staging, and the Worker learns its branch', () => {
      expect(commands({ SITE_ENV: 'staging', WRANGLER_ENV: 'staging', GITHUB_REF_NAME: 'feat/admin-editor-queue' })).toEqual([
        'npm ci',
        'npm run build',
        'npm ci',
        'npm run docs:build',
        'npm ci',
        'npm run stage',
        'npx wrangler deploy --dry-run --env staging --var DEPLOY_REF:feat/admin-editor-queue',
        'npm run check-deploy-config -- --env staging',
        'npx wrangler d1 migrations apply DB --remote --env staging',
        'npm run load-catalog -- --remote --env staging --catalog ../app/public/catalog.json',
        'npx wrangler deploy --env staging --var DEPLOY_REF:feat/admin-editor-queue',
      ]);
    });
  });
});

describe('code-review.yml deploy targets', () => {
  const workflow = readWorkflow('code-review.yml');
  const resolve = workflow.jobs.resolve;
  const persist = workflow.jobs.persist;
  const refreshStaging = workflow.jobs['refresh-staging'];
  const targetStep = (resolve.steps ?? []).find((s) => s.id === 'deploy-target');
  const ifOf = (job: FullJob | undefined, context: Record<string, unknown>) =>
    Boolean(evaluateExpression(String(job?.if ?? 'false'), context));
  const context = (siteEnv: string, ref = 'refs/heads/main') => ({
    needs: { resolve: { outputs: { resource_id: 'foo-1', site_env: siteEnv } } },
    github: { ref },
  });

  it('given a manual run, then it offers staging and production, staging by default', () => {
    const inputs = (workflow.on.workflow_dispatch as { inputs: Record<string, unknown> }).inputs;
    expect(inputs.deploy_target).toMatchObject({ type: 'choice', options: ['staging', 'production'], default: 'staging' });
  });

  it('given the resolve job, then it chooses the target with the shared script right after checkout, and shares it', () => {
    expect(resolve.steps?.[0]?.uses).toMatch(/^actions\/checkout@/);
    expect(resolve.steps?.[1]).toBe(targetStep);
    expect(targetStep?.run).toBe(DEPLOY_TARGET_RUN);
    expect(targetStep?.env).toEqual({
      EVENT_NAME: '${{ github.event_name }}',
      DEPLOY_TARGET: '${{ inputs.deploy_target }}',
    });
    expect(resolve.outputs?.site_env).toBe('${{ steps.deploy-target.outputs.site_env }}');
  });

  it('given a production review on main, then only the persist job runs: it saves to main and refreshes production', () => {
    expect(ifOf(persist, context('production'))).toBe(true);
    expect(ifOf(refreshStaging, context('production'))).toBe(false);
    expect(persist.permissions).toEqual({ contents: 'write', actions: 'write' });
  });

  it.each(['refs/heads/main', 'refs/heads/feat/x'])(
    'given a staging review on %s, then nothing is saved to main and only staging is refreshed',
    (ref) => {
      expect(ifOf(persist, context('staging', ref))).toBe(false);
      expect(ifOf(refreshStaging, context('staging', ref))).toBe(true);
    },
  );

  it('given production off main somehow, then the persist job still does not run', () => {
    expect(ifOf(persist, context('production', 'refs/heads/feat/x'))).toBe(false);
  });

  it.each([[''], ['prod']])('given the site environment %j, then neither job runs', (siteEnv) => {
    expect(ifOf(persist, context(siteEnv))).toBe(false);
    expect(ifOf(refreshStaging, context(siteEnv))).toBe(false);
  });

  it('given the staging refresh, then it can only start workflows: no contents write, no checkout, no push', () => {
    expect(refreshStaging?.needs).toEqual(['resolve', 'scan']);
    expect(refreshStaging?.permissions).toEqual({ actions: 'write' });
    expect(JSON.stringify(refreshStaging?.steps ?? null)).not.toMatch(/actions\/checkout|git push|contents/);
    expect(refreshStaging?.steps).toHaveLength(1);
  });

  const bash = findBash();

  describe.skipIf(!bash)('running the staging refresh script (gh faked)', { timeout: 30_000 }, () => {
    it('given a staging review of a branch, then it refreshes that resource on staging from the same branch', () => {
      const [step] = refreshStaging?.steps ?? [];
      expect(step?.env).toMatchObject({ RESOURCE_ID: '${{ needs.resolve.outputs.resource_id }}' });
      const calls = runLoggedScript(bash!, runText(step ?? {}), ['gh', 'git'], {
        RESOURCE_ID: 'foo-1',
        GITHUB_REF_NAME: 'feat/x',
        GITHUB_REPOSITORY: 'ScottKirvan/AwesomeUnreal',
      });
      expect(calls).toEqual([
        'gh workflow run deploy.yml --repo ScottKirvan/AwesomeUnreal --ref feat/x -f enrich_mode=single -f target=foo-1 -f deploy_target=staging',
      ]);
    });
  });
});

describe('autoqa.yml', () => {
  const workflow = readWorkflow('autoqa.yml') as FullWorkflow & {
    jobs: Record<string, FullJob & { uses?: string; with?: Record<string, string>; secrets?: unknown; 'timeout-minutes'?: number }>;
  };
  const { claim, pass1, scan, finish } = workflow.jobs;
  const stepNamed = (job: FullJob, name: string) => (job.steps ?? []).find((s) => s.name === name);
  const ifOf = (job: FullJob | undefined, context: Record<string, unknown>) =>
    Boolean(evaluateExpression(String(job?.if ?? 'false').replace(/^always\(\)\s*&&\s*/, ''), context));

  it('given its triggers, then it runs on an hourly schedule off the top of the hour, and by hand', () => {
    expect(Object.keys(workflow.on).sort()).toEqual(['schedule', 'workflow_dispatch']);
    const schedule = workflow.on.schedule as Array<{ cron: string }>;
    expect(schedule).toEqual([{ cron: '17 * * * *' }]);
    expect(slicesPerDayFromCron(schedule[0].cron)).toBe(24);
    const inputs = (workflow.on.workflow_dispatch as { inputs: Record<string, unknown> }).inputs;
    expect(inputs.deploy_target).toMatchObject({ type: 'choice', options: ['staging', 'production'], default: 'staging' });
    expect(inputs.submission).toMatchObject({ type: 'string', default: '' });
  });

  it('given the jobs, then a claim feeds pass 1, the scanner and the verdict, in that order', () => {
    expect(Object.keys(workflow.jobs)).toEqual(['claim', 'pass1', 'scan', 'finish']);
    expect(needsOf(pass1)).toEqual(['claim']);
    expect(needsOf(scan)).toEqual(['pass1']);
    expect(needsOf(finish)).toEqual(['claim', 'pass1', 'scan']);
    expect(workflow.permissions).toEqual({});
  });

  describe('the concurrency group', () => {
    const group = workflow.concurrency?.group ?? '';
    const groupOf = (context: Record<string, unknown>) =>
      group.replace(/\$\{\{(.*?)\}\}/gs, (_m, expression: string) => String(evaluateExpression(expression, context)));
    const dispatch = (deployTarget: string, ref: string) => ({
      github: { event_name: 'workflow_dispatch', ref, run_id: '42' },
      inputs: { deploy_target: deployTarget },
    });

    it('given a scheduled run, then it queues as production', () => {
      expect(groupOf({ github: { event_name: 'schedule', ref: 'refs/heads/main', run_id: '42' }, inputs: {} })).toBe('autoqa-production');
    });

    it.each([
      [dispatch('production', 'refs/heads/main'), 'autoqa-production'],
      [dispatch('staging', 'refs/heads/feat/x'), 'autoqa-staging'],
      [dispatch('production', 'refs/heads/feat/x'), 'autoqa-42'],
    ])('given %j, then it queues in %s, never cancelling a running one', (context, expected) => {
      expect(groupOf(context)).toBe(expected);
      expect(workflow.concurrency?.['cancel-in-progress']).toBe(false);
    });
  });

  it('given the claim job, then it chooses the target with the shared script right after checkout', () => {
    const steps = claim.steps ?? [];
    expect(steps[0]?.uses).toMatch(/^actions\/checkout@/);
    expect(steps[1]?.run).toBe(DEPLOY_TARGET_RUN);
    expect(steps[1]?.env).toEqual({ EVENT_NAME: '${{ github.event_name }}', DEPLOY_TARGET: '${{ inputs.deploy_target }}' });
    expect(claim.outputs).toMatchObject({
      site_env: '${{ steps.deploy-target.outputs.site_env }}',
      wrangler_env: '${{ steps.deploy-target.outputs.wrangler_env }}',
      submission_id: '${{ steps.claim.outputs.submission_id }}',
    });
  });

  it('given nothing claimed, then pass 1, the scan and the verdict do not run', () => {
    const context = { needs: { claim: { outputs: { submission_id: '' } }, pass1: { outputs: { scan_url: '' } } } };
    expect(ifOf(pass1, context)).toBe(false);
    expect(ifOf(scan, context)).toBe(false);
    expect(ifOf(finish, context)).toBe(false);
    expect(String(finish.if)).toMatch(/^always\(\) && /);
  });

  it('given the scanner, then it is the pinned reusable workflow, given the repository and no secrets', () => {
    expect(scan.uses).toBe('ScottKirvan/AwesomeUnreal-CodeReview/.github/workflows/vet.yml@v1.1.1');
    expect(scan.with).toEqual({ repo_url: '${{ needs.pass1.outputs.scan_url }}' });
    expect(scan.secrets).toBeUndefined();
    expect(scan.permissions).toEqual({ contents: 'read' });
  });

  it('given the Cloudflare secrets, then only the steps that read or write D1 get them', () => {
    const users = Object.entries(workflow.jobs).flatMap(([id, job]) =>
      (job.steps ?? []).filter((s) => /secrets\.CLOUDFLARE_\w+ }}/.test(JSON.stringify(s.env ?? {}))).map((s) => `${id} › ${s.name}`),
    );
    expect(users).toEqual(['claim › Claim a Submission', 'pass1 › Pass 1 (Enrichment and Fork Rules)', 'finish › Record the Verdict']);
    for (const job of Object.values(workflow.jobs)) expect(JSON.stringify(job.env ?? {})).not.toContain('secrets.');
  });

  it('given the jobs that run code, then each has a time limit, and only the verdict job can start workflows', () => {
    for (const job of [claim, pass1, finish]) expect(job['timeout-minutes']).toBeGreaterThan(0);
    expect(claim.permissions).toEqual({ contents: 'read' });
    expect(pass1.permissions).toEqual({ contents: 'read' });
    expect(finish.permissions).toEqual({ contents: 'read', actions: 'write' });
  });

  it('given the verdict, then a published one is deployed and more waiting starts another run', () => {
    expect(stepNamed(finish, 'Deploy the Published Submission')?.if).toBe("steps.verdict.outputs.status == 'published'");
    expect(stepNamed(finish, 'Vet the Next Submission')?.if).toBe("needs.claim.outputs.waiting != '0' && needs.claim.outputs.waiting != ''");
  });

  const bash = findBash();

  describe.skipIf(!bash)('running its scripts (npm, npx and gh faked)', { timeout: 60_000 }, () => {
    const scripts = (target: { WRANGLER_ENV: string }, job: FullJob, extra: Record<string, string> = {}) =>
      runJobScripts(bash!, job.steps ?? [], { RUN_ID: '42', SUBMISSION: '', PASS1_RESULT: 'success', SCAN_RESULT: 'success', COMMIT_SHA: 'abc', BRANCH: 'main', GITHUB_OUTPUT: path.join(tmpdir(), 'unused-output'), HAS_API_TOKEN: 'true', HAS_ACCOUNT_ID: 'true', EVENT_NAME: 'schedule', DEPLOY_TARGET: '', GITHUB_REF: 'refs/heads/main', ...target, ...extra })
        .filter((c) => c.startsWith('npm run autoqa'));

    it.each([
      ['production', '', ''],
      ['staging', 'staging', ' --env staging'],
    ])('given %s, then every autoqa command names its target database', (_target, wranglerEnv, flag) => {
      const claimSteps = (claim.steps ?? []).filter((s) => s.name === 'Claim a Submission');
      expect(scripts({ WRANGLER_ENV: wranglerEnv }, { steps: claimSteps })).toEqual([
        `npm run autoqa -- claim --remote${flag} --run-id 42 --out /tmp/autoqa/claim.json --github-output ${path.join(tmpdir(), 'unused-output')}`,
      ]);
      expect(scripts({ WRANGLER_ENV: wranglerEnv }, pass1)).toEqual([
        `npm run autoqa -- pass1 --remote${flag} --claim /tmp/autoqa/claim.json --out /tmp/autoqa/pass1.json --github-output ${path.join(tmpdir(), 'unused-output')}`,
      ]);
      const verdict = { steps: [stepNamed(finish, 'Record the Verdict')!] };
      expect(scripts({ WRANGLER_ENV: wranglerEnv }, verdict)).toEqual([
        `npm run autoqa -- finish --remote${flag} --run-id 42 --claim /tmp/autoqa/claim.json --pass1 /tmp/autoqa/pass1.json --review /tmp/autoqa/code-review-report.json --scan-result success --commit-sha abc --branch main --out /tmp/autoqa/outcome.json --github-output ${path.join(tmpdir(), 'unused-output')}`,
      ]);
      expect(scripts({ WRANGLER_ENV: wranglerEnv }, verdict, { PASS1_RESULT: 'failure', SCAN_RESULT: 'skipped' })[0]).not.toContain('--pass1');
    });

    it('given a run by hand naming a submission, then the claim names it', () => {
      const claimSteps = (claim.steps ?? []).filter((s) => s.name === 'Claim a Submission');
      expect(scripts({ WRANGLER_ENV: '' }, { steps: claimSteps }, { SUBMISSION: 'sub-1' })[0]).toContain('--run-id 42 --submission sub-1 --out');
    });

    it.each([
      ['production', 'feat/x', [
        'gh workflow run deploy.yml --repo ScottKirvan/AwesomeUnreal --ref main -f enrich_mode=incremental -f deploy_target=production',
        'gh workflow run autoqa.yml --repo ScottKirvan/AwesomeUnreal --ref main -f deploy_target=production',
      ]],
      ['staging', 'feat/x', [
        'gh workflow run deploy.yml --repo ScottKirvan/AwesomeUnreal --ref feat/x -f enrich_mode=incremental -f deploy_target=staging',
        'gh workflow run autoqa.yml --repo ScottKirvan/AwesomeUnreal --ref feat/x -f deploy_target=staging',
      ]],
    ])('given a %s verdict, then it deploys that target and starts the next run there', (siteEnv, ref, expected) => {
      const env = { SITE_ENV: siteEnv, GITHUB_REF_NAME: ref, GITHUB_REPOSITORY: 'ScottKirvan/AwesomeUnreal' };
      const calls = ['Deploy the Published Submission', 'Vet the Next Submission'].flatMap((name) =>
        runLoggedScript(bash!, runText(stepNamed(finish, name)!), ['gh'], env),
      );
      expect(calls).toEqual(expected);
    });

    it('given an unknown site environment, then it starts nothing and fails', () => {
      expect(() =>
        runLoggedScript(bash!, runText(stepNamed(finish, 'Deploy the Published Submission')!), ['gh'], { SITE_ENV: '', GITHUB_REF_NAME: 'main', GITHUB_REPOSITORY: 'x/y' }),
      ).toThrow(/failed/);
    });
  });
});

// Runs a script with bash, with the named commands replaced by loggers, and returns the
// commands they were asked to run.
function runLoggedScript(bash: string, script: string, commands: string[], env: Record<string, string>): string[] {
  const root = mkdtempSync(path.join(tmpdir(), 'logged-script-'));
  try {
    const binDir = path.join(root, 'bin');
    mkdirSync(binDir);
    for (const name of commands) writeFileSync(path.join(binDir, name), FAKE_COMMAND, { mode: 0o755 });
    const log = path.join(root, 'commands.log');
    writeFileSync(log, '');
    const scriptPath = path.join(root, 'step.sh');
    writeFileSync(scriptPath, script);
    const childEnv: Record<string, string | undefined> = { ...process.env };
    const pathKey = Object.keys(childEnv).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
    childEnv[pathKey] = `${binDir}${path.delimiter}${childEnv[pathKey] ?? ''}`;
    Object.assign(childEnv, env, { COMMAND_LOG: log });
    const result = spawnSync(bash, ['--noprofile', '--norc', '-eo', 'pipefail', scriptPath], {
      cwd: root,
      env: childEnv,
      encoding: 'utf8',
    });
    if (result.status !== 0) throw new Error(`the script failed: ${result.stderr}`);
    return readFileSync(log, 'utf8').split(/\r?\n/).filter(Boolean);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

// A GitHub Actions expression evaluator for what the concurrency group uses: property
// paths, string literals, == and != (case-insensitive, as GitHub compares strings), and
// && and || (returning an operand, as GitHub does). A missing property is null.
function evaluateExpression(expression: string, context: Record<string, unknown>): unknown {
  const tokens = expression.match(/'(?:[^']|'')*'|&&|\|\||==|!=|[\w.-]+/g) ?? [];
  let at = 0;
  const lookup = (name: string) =>
    name.split('.').reduce<unknown>((value, key) => (value as Record<string, unknown> | null)?.[key] ?? null, context);
  const primary = (): unknown => {
    const token = tokens[at++];
    if (token === undefined) throw new Error(`Unexpected end of ${expression}`);
    return token.startsWith("'") ? token.slice(1, -1).replaceAll("''", "'") : lookup(token);
  };
  const same = (a: unknown, b: unknown) =>
    typeof a === 'string' && typeof b === 'string' ? a.toLowerCase() === b.toLowerCase() : a === b;
  const comparison = (): unknown => {
    const left = primary();
    if (tokens[at] !== '==' && tokens[at] !== '!=') return left;
    const op = tokens[at++];
    const right = primary();
    return op === '==' ? same(left, right) : !same(left, right);
  };
  const and = (): unknown => {
    let value = comparison();
    while (tokens[at] === '&&') {
      at++;
      const right = comparison();
      value = value ? right : value;
    }
    return value;
  };
  const or = (): unknown => {
    let value = and();
    while (tokens[at] === '||') {
      at++;
      const right = and();
      value = value ? value : right;
    }
    return value;
  };
  const value = or();
  if (at !== tokens.length) throw new Error(`Unparsed tokens in ${expression}: ${tokens.slice(at).join(' ')}`);
  return value;
}

const FAKE_COMMAND = `#!/usr/bin/env bash
echo "$(basename "$0") $*" >> "$COMMAND_LOG"
`;

// Runs each run: script of a job's steps with bash, in order, with npm and npx replaced
// by loggers, and returns the commands they were asked to run.
function runJobScripts(bash: string, steps: FullStep[], env: Record<string, string>): string[] {
  const root = mkdtempSync(path.join(tmpdir(), 'job-scripts-'));
  try {
    const binDir = path.join(root, 'bin');
    mkdirSync(binDir);
    for (const name of ['npm', 'npx']) writeFileSync(path.join(binDir, name), FAKE_COMMAND, { mode: 0o755 });
    const log = path.join(root, 'commands.log');
    writeFileSync(log, '');
    const childEnv: Record<string, string | undefined> = { ...process.env };
    const pathKey = Object.keys(childEnv).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
    childEnv[pathKey] = `${binDir}${path.delimiter}${childEnv[pathKey] ?? ''}`;
    Object.assign(childEnv, env, { COMMAND_LOG: log });
    for (const [i, step] of steps.entries()) {
      if (typeof step.run !== 'string') continue;
      const scriptPath = path.join(root, `step-${i}.sh`);
      writeFileSync(scriptPath, step.run);
      const result = spawnSync(bash, ['--noprofile', '--norc', '-eo', 'pipefail', scriptPath], {
        cwd: root,
        env: childEnv,
        encoding: 'utf8',
      });
      if (result.status !== 0) throw new Error(`${step.name} failed: ${result.stderr}`);
    }
    return readFileSync(log, 'utf8').split(/\r?\n/).filter(Boolean);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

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
      // In the deploy itself these tests run inside the enrich step, whose
      // LISTED_SUBMISSIONS file exists; a test gets listed submissions only by passing them.
      LISTED_SUBMISSIONS: path.join(root, 'no-listed-submissions.json'),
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

// worker/scripts/autoqa.mjs imports the app's library code, so it needs the app's packages
// (marked and the rest) whatever subcommand it runs.
describe('given every workflow step that runs the autoQA script', () => {
  const appInstall = /\bnpm ci --prefix \.\.\/app\b/;
  const runs = readdirSync(workflowsDir)
    .filter((file) => file.endsWith('.yml'))
    .flatMap((file) =>
      Object.entries(readWorkflow(file).jobs).flatMap(([jobName, job]) => {
        let installed = false;
        return (job.steps ?? []).flatMap((step) => {
          const script = runText(step);
          if (step['working-directory'] === 'app' && /\bnpm ci\b/.test(script)) installed = true;
          const found: { where: string; installedFirst: boolean }[] = [];
          for (const line of script.split('\n')) {
            if (appInstall.test(line)) installed = true;
            if (/\bnpm run autoqa\b/.test(line)) found.push({ where: `${file} › ${jobName} › ${step.name ?? '(unnamed)'}`, installedFirst: installed });
          }
          return found;
        });
      }),
    );

  it('then the check finds them all', () => {
    expect(runs.length).toBeGreaterThanOrEqual(4);
  });

  it("then each one's job installs the app's packages before it runs", () => {
    expect(runs.filter((run) => !run.installedFirst).map((run) => run.where)).toEqual([]);
  });
});

describe('given the release notes footer in release.yml and pre-release-staging.yml', () => {
  const footers = ['release.yml', 'pre-release-staging.yml'].map((file) => ({
    file,
    text: readFileSync(path.join(workflowsDir, file), 'utf8'),
  }));

  it("then the User Guide link is production's docs address from site-address.mjs", async () => {
    const { siteAddress } = await import('../../site-address.mjs');
    for (const { file, text } of footers) expect(text, file).toContain(`[User Guide](${siteAddress('production').docsUrl})`);
  });

  it('then no workflow links to the retired GitHub Pages site', () => {
    for (const { file, text } of footers) expect(text, file).not.toContain('.github.io');
  });
});
