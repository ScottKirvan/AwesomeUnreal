import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Resource detail page hero dates', () => {
  const detailHtml = readFileSync(
    resolve(import.meta.dirname, '../src/pages/resources/[id].astro'),
    'utf8',
  );

  it('shows Updated date under the title and Created (repoCreatedAt) in header-actions without duplicating Updated', () => {
    const versionMatch = detailHtml.match(/<p class="detail-version">[\s\S]*?<\/p>/);
    expect(versionMatch).not.toBeNull();
    expect(versionMatch![0]).toContain('resource.defaultBranchCommittedAt || resource.lastPushedAt');

    const actionsMatch = detailHtml.match(
      /<div class="header-actions">[\s\S]*?<\/div>\s*<\/header>/,
    );
    expect(actionsMatch).not.toBeNull();
    const actions = actionsMatch![0];

    expect(actions).toContain('resource.repoCreatedAt');
    expect(actions).toContain('Created');
    expect(actions).not.toContain('Updated');
    expect(actions).not.toContain('defaultBranchCommittedAt');
    expect(actions).not.toContain('lastPushedAt');
  });
});
