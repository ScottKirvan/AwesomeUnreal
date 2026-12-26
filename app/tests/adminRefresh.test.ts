import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('admin refresh status dot', () => {
  it('renders green/yellow/red status dot and workflow polling on [id].astro', () => {
    const detail = readFileSync(
      path.resolve(process.cwd(), 'src/pages/resources/[id].astro'),
      'utf8',
    );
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
