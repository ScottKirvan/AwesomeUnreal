import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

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
