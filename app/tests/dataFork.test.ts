import { readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const dataForkGithubDir = path.resolve(process.cwd(), '../data-fork/.github');

describe('data-fork/.github mirror of ScottKirvan/awesome-unreal', () => {
  it('contains every workflow the live Data Fork runs', () => {
    const workflows = readdirSync(path.join(dataForkGithubDir, 'workflows')).sort();
    expect(workflows).toEqual([
      'issue-to-pr.yml',
      'notify-app.yml',
      'push-upstream.yml',
      'sync-upstream.yml',
      'vet-submission.yml',
    ]);
  });

  it('contains the submission Issue Form', () => {
    expect(readdirSync(path.join(dataForkGithubDir, 'ISSUE_TEMPLATE'))).toEqual(['submit-resource.yml']);
  });
});
