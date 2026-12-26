import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { codeReviewDispatch, refreshDispatch } from '../src/lib/adminRefresh.js';

const detail = readFileSync(path.resolve(process.cwd(), 'src/pages/resources/[id].astro'), 'utf8');

describe('admin refresh status dot', () => {
  it('renders green/yellow/red status dot and workflow polling on [id].astro', () => {
    expect(detail).toContain('id="admin-refresh-dot"');
    expect(detail).toContain('status-green');
    expect(detail).toContain('status-yellow');
    expect(detail).toContain('status-red');
    expect(detail).toContain('data-enrich-status');
    expect(detail).toContain('data-deploy-ref');
    expect(detail).toContain('actions/workflows/deploy.yml/dispatches');
    expect(detail).toContain('actions/workflows/deploy.yml/runs');
    expect(detail).not.toContain('deploy-pages.yml');
  });
});

describe('refreshDispatch', () => {
  it('given a staging page, then the dispatch deploys to staging', () => {
    expect(refreshDispatch({ resourceId: 'foo-1', ref: 'feat/x', deployTarget: 'staging' })).toEqual({
      ref: 'feat/x',
      inputs: { enrich_mode: 'single', target: 'foo-1', deploy_target: 'staging' },
    });
  });

  it('given a production page, then the dispatch deploys to production', () => {
    expect(refreshDispatch({ resourceId: 'foo-1', ref: 'main', deployTarget: 'production' }).inputs.deploy_target).toBe(
      'production',
    );
  });

  it.each(['', null])('given the deploy target %j, then it throws instead of letting the workflow default', (deployTarget) => {
    expect(() => refreshDispatch({ resourceId: 'foo-1', ref: 'main', deployTarget })).toThrow(/deploy target/);
  });

  it('then it does not import the site addresses, so the browser bundle carries only its own', () => {
    const source = readFileSync(path.resolve(process.cwd(), 'src/lib/adminRefresh.ts'), 'utf8');
    expect(source).not.toMatch(/^import (?!type )[^;]*site-address/m);
  });

  it('given the detail page, then the button carries the environment it was built for, and the click dispatches with it', () => {
    expect(detail).toMatch(/data-deploy-target=\{deployTarget\}/);
    expect(detail).toMatch(/const deployTarget = siteEnvironment\(\);/);
    expect(detail).toMatch(/getAttribute\('data-deploy-target'\)/);
    expect(detail).toMatch(/JSON\.stringify\(\s*refreshDispatch\(/);
  });
});

describe('codeReviewDispatch', () => {
  it('given a staging page, then the code review run is told its target is staging', () => {
    expect(codeReviewDispatch({ resourceId: 'foo-1', ref: 'feat/x', deployTarget: 'staging' })).toEqual({
      ref: 'feat/x',
      inputs: { target: 'foo-1', deploy_target: 'staging' },
    });
  });

  it('given a production page, then the code review run on main is told its target is production', () => {
    expect(codeReviewDispatch({ resourceId: 'foo-1', ref: 'main', deployTarget: 'production' })).toEqual({
      ref: 'main',
      inputs: { target: 'foo-1', deploy_target: 'production' },
    });
  });

  it.each(['', null])('given the deploy target %j, then it throws instead of letting the workflow default', (deployTarget) => {
    expect(() => codeReviewDispatch({ resourceId: 'foo-1', ref: 'main', deployTarget })).toThrow(/deploy target/);
  });

  it('given the detail page, then the code review button carries the page environment and the click dispatches with it', () => {
    const button = /<button[^>]*id="admin-code-review-btn"[^>]*>/s.exec(detail)?.[0] ?? '';
    expect(button).toContain('data-deploy-target={deployTarget}');
    expect(detail).toMatch(/adminCodeReviewBtn\.getAttribute\('data-deploy-target'\)/);
    expect(detail).toMatch(/JSON\.stringify\(\s*codeReviewDispatch\(/);
  });
});
