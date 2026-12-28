import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ListedSubmission } from '../src/lib/submittedListings.js';
import type { CatalogOutput, CatalogResource } from '../src/lib/types.js';
import { makeResourceId } from '../src/lib/url.js';
import { unreferencedReadmeFiles } from '../src/lib/incremental.js';

// deploy.yml shares one enrichment cache (catalog.json and readmes/) between staging and
// production. These run the real enrich script, offline (the README from a file, every
// GitHub entry already cached), then the build's feed rendering, on a cache the other
// environment left, and look for anything of the other environment's submissions.
const appDir = process.cwd();
const tsxCli = path.join(appDir, 'node_modules/tsx/dist/cli.mjs');
const NOW = '2026-12-27T00:00:00.000Z';

const SHARED_URL = 'https://github.com/team/Shared';
const SHARED_ID = makeResourceId(SHARED_URL, 'Shared');
const README = `# Awesome Unreal

## Networking
- [Shared](${SHARED_URL}) - In both environments' README.
- [Docs Site](https://example.com/docs) - An external entry.
`;

function record(id: string, subjectUrl: string, name: string, overrides: Partial<CatalogResource> = {}): CatalogResource {
  const gh = /^https:\/\/github\.com\/([^/]+)\/([^/]+)$/.exec(subjectUrl);
  return {
    id, subjectUrl, name, category: 'Networking', categorySlug: 'networking', description: `${name} description`,
    sourceType: gh ? 'github' : 'external', ...(gh ? { githubOwner: gh[1], githubRepo: gh[2] } : {}),
    githubStars: 5, githubForks: 0, lastPushedAt: NOW, repoCreatedAt: NOW, isArchived: false, license: 'MIT', headSha: null,
    topics: [], fundingLinks: [], ueVersions: [], upluginMeta: null, moduleType: 'unknown', hasBuildCs: false,
    aiReviewSummary: { status: 'stub', summary: null }, readmeHtmlPath: gh ? `readmes/${id}.html` : null,
    updatedAt: NOW, enrichmentStatus: 'ok', ...overrides,
  };
}

function submission(subjectUrl: string, name: string): ListedSubmission {
  return {
    id: `sub-${name}`, name, description: `${name} submitted`, subjectUrl, category: 'Networking', status: 'published',
    resourceId: makeResourceId(subjectUrl, name),
    autoqa: {
      outcome: { version: 1, runId: 1, evaluatedAt: NOW, rules: [], safety: { verdict: 'safe', failedChecks: [] }, blacklist: { checked: false, reason: 'none' } },
      codeReview: { scope: 'full', evaluatedAt: NOW, overallScore: 77, buckets: [{ id: 'safety', label: 'Safety', score: 100, findings: [] }] },
    },
  };
}

// A submitted listing as the other environment's enrichment wrote it.
function submittedRecord(s: ListedSubmission): CatalogResource {
  return record(s.resourceId, s.subjectUrl, s.name, {
    description: s.description, isStaging: true, submission: { id: s.id, autoqa: s.autoqa!.outcome }, codeReview: s.autoqa!.codeReview!,
  });
}

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

// Leaves the cache as a run for the other environment would: its catalog and READMEs,
// including a README file for an entry since removed from the README.
function cacheFromOtherEnvironment(others: CatalogResource[]): { root: string; publicDir: string } {
  const root = mkdtempSync(path.join(tmpdir(), 'enrich-env-'));
  roots.push(root);
  const publicDir = path.join(root, 'public');
  mkdirSync(path.join(publicDir, 'readmes'), { recursive: true });
  const resources = [record(SHARED_ID, SHARED_URL, 'Shared'), record(makeResourceId('https://example.com/docs', 'Docs Site'), 'https://example.com/docs', 'Docs Site'), ...others];
  const catalog: CatalogOutput = { generatedAt: NOW, sourceRepo: 'ScottKirvan/awesome-unreal', totalCount: resources.length, categories: [], resources };
  writeFileSync(path.join(publicDir, 'catalog.json'), JSON.stringify(catalog));
  for (const r of resources) if (r.readmeHtmlPath) writeFileSync(path.join(publicDir, r.readmeHtmlPath), `<p>${r.name}</p>`);
  writeFileSync(path.join(publicDir, 'readmes', 'removed-entry-abc123.html'), '<p>Removed from the README</p>');
  writeFileSync(path.join(root, 'README.md'), README);
  return { root, publicDir };
}

// enrich.ts for this environment, then the build's first step (render-catalog-feeds.ts).
function deployBuild(root: string, publicDir: string, listed: ListedSubmission[]) {
  const listedFile = path.join(root, 'listed.json');
  writeFileSync(listedFile, JSON.stringify({ submissions: listed }));
  const env = { ...process.env, GITHUB_TOKEN: '', NEW_PLUGINS_OUT: '' };
  const enrich = spawnSync(process.execPath, [
    tsxCli, path.join(appDir, 'scripts/enrich.ts'), '--mode', 'incremental', '--readme-file', path.join(root, 'README.md'),
    '--submissions', listedFile, '--out', publicDir,
  ], { cwd: root, encoding: 'utf8', env });
  expect(enrich.status, enrich.stderr).toBe(0);
  const render = spawnSync(process.execPath, [tsxCli, path.join(appDir, 'scripts/render-catalog-feeds.ts'), publicDir], { cwd: root, encoding: 'utf8', env });
  expect(render.status, render.stderr).toBe(0);
}

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const file = path.join(dir, name);
    return statSync(file).isDirectory() ? files(file) : [file];
  });
}

// Every file the build ships from public/ that names the submission anywhere.
function traces(publicDir: string, s: ListedSubmission): string[] {
  return files(publicDir).filter((file) => {
    const text = readFileSync(file, 'utf8');
    return path.basename(file).includes(s.resourceId) || [s.resourceId, s.id, s.subjectUrl, s.name].some((needle) => text.includes(needle));
  }).map((file) => path.relative(publicDir, file));
}

describe('given the enrichment cache shared by staging and production', () => {
  it('when production deploys after staging cached a staging-only submission, then nothing of it ships in production\'s build', () => {
    const stagingOnly = submission('https://github.com/me/StagingOnly', 'StagingOnly');
    const { root, publicDir } = cacheFromOtherEnvironment([submittedRecord(stagingOnly)]);
    deployBuild(root, publicDir, []);

    expect(traces(publicDir, stagingOnly)).toEqual([]);
    const catalog = JSON.parse(readFileSync(path.join(publicDir, 'catalog.json'), 'utf8')) as CatalogOutput;
    expect(catalog.resources.map((r) => r.id).sort()).toEqual([SHARED_ID, makeResourceId('https://example.com/docs', 'Docs Site')].sort());
    expect(readFileSync(path.join(publicDir, 'llms.txt'), 'utf8')).toContain('- Total Resources: 2');
    expect(readFileSync(path.join(publicDir, 'llms.txt'), 'utf8')).toContain('Networking (2)');
  });

  it('when staging deploys after production cached a production-only submission, then nothing of it ships in staging\'s build, and staging\'s own is there', () => {
    const productionOnly = submission('https://github.com/me/ProductionOnly', 'ProductionOnly');
    const stagingOwn = submission('https://example.com/staging-tool', 'StagingTool');
    const { root, publicDir } = cacheFromOtherEnvironment([submittedRecord(productionOnly)]);
    deployBuild(root, publicDir, [stagingOwn]);

    expect(traces(publicDir, productionOnly)).toEqual([]);
    const catalog = JSON.parse(readFileSync(path.join(publicDir, 'catalog.json'), 'utf8')) as CatalogOutput;
    expect(catalog.resources.find((r) => r.id === stagingOwn.resourceId)).toMatchObject({ isStaging: true, submission: { id: stagingOwn.id } });
    expect(readFileSync(path.join(publicDir, 'llms.txt'), 'utf8')).toContain('- Total Resources: 3');
  });

  it('when an entry has left the README, then its cached README file is not shipped, and every listed entry keeps its own', () => {
    const { root, publicDir } = cacheFromOtherEnvironment([]);
    deployBuild(root, publicDir, []);
    expect(existsSync(path.join(publicDir, 'readmes', 'removed-entry-abc123.html'))).toBe(false);
    expect(readdirSync(path.join(publicDir, 'readmes'))).toEqual([`${SHARED_ID}.html`]);
  });
});

describe('unreferencedReadmeFiles', () => {
  it('given the README files and the catalog, then it names the files no record points at', () => {
    const resources = [record('kept-1', 'https://github.com/a/kept', 'kept'), record('ext-1', 'https://example.com/x', 'x')];
    expect(unreferencedReadmeFiles(['kept-1.html', 'gone-2.html', 'notes.txt'], resources)).toEqual(['gone-2.html']);
  });
});
