import { readdirSync, readFileSync } from 'node:fs';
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

  it('given a scheduled run, then it does a slice run sized from the cron that started it', () => {
    expect(enrichStep?.env?.ENRICH_SCHEDULE).toBe('${{ github.event.schedule }}');
    expect(script).toContain('--mode slice --schedule "$ENRICH_SCHEDULE"');
  });

  it('given a hand-started run, then full, incremental, single and slice modes are offered', () => {
    const inputs = workflow.on.workflow_dispatch?.inputs ?? {};
    expect(inputs.enrich_mode?.options).toEqual(['incremental', 'full', 'single', 'slice']);
    expect(inputs.slices).toBeDefined();
    expect(enrichStep?.env?.ENRICH_SLICES).toBe('${{ inputs.slices }}');
    expect(script).toContain('--mode slice --slices "$ENRICH_SLICES"');
  });

  it('given the cached catalog is missing, then the run falls back to a full enrichment', () => {
    expect(script).toMatch(/if \[\[ ! -f public\/catalog\.json \]\]; then\s*\n\s*npm run enrich -- --mode full/);
  });
});
