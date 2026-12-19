import { describe, expect, it } from 'vitest';
import { enrichEntry, type FetchLike } from '../src/lib/githubEnricher.js';
import type { ParsedEntry } from '../src/lib/types.js';

describe('enrichEntry', () => {
  it('enriches a GitHub repo including subfolder .uplugin, .Build.cs, and sanitized README', async () => {
    const entry: ParsedEntry = {
      id: 'foo-bar-123456',
      subjectUrl: 'https://github.com/Foo/Bar',
      name: 'Bar',
      category: 'AI',
      categorySlug: 'ai',
      description: 'AI helper',
      sourceType: 'github',
      githubOwner: 'Foo',
      githubRepo: 'Bar',
    };

    const mockFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url === 'https://api.github.com/repos/Foo/Bar') {
        return new Response(
          JSON.stringify({
            stargazers_count: 42,
            pushed_at: '2025-03-01T00:00:00Z',
            archived: false,
            default_branch: 'main',
            topics: ['unreal-engine', 'ai'],
            license: { spdx_id: 'MIT' },
          }),
          { status: 200 },
        );
      }
      if (url === 'https://api.github.com/repos/Foo/Bar/git/trees/main?recursive=1') {
        return new Response(
          JSON.stringify({
            sha: 'deadbeef',
            tree: [
              { path: 'Plugins/Bar/Bar.uplugin', type: 'blob' },
              { path: 'Plugins/Bar/Source/Bar/Bar.Build.cs', type: 'blob' },
              { path: '.github/FUNDING.yml', type: 'blob' },
              { path: 'README.md', type: 'blob' },
            ],
          }),
          { status: 200 },
        );
      }
      if (url === 'https://raw.githubusercontent.com/Foo/Bar/main/Plugins/Bar/Bar.uplugin') {
        return new Response(
          JSON.stringify({
            EngineVersion: '5.5.0',
            Modules: [{ Name: 'Bar', Type: 'Runtime' }],
          }),
          { status: 200 },
        );
      }
      if (url === 'https://raw.githubusercontent.com/Foo/Bar/main/.github/FUNDING.yml') {
        return new Response('github: Foo\n', { status: 200 });
      }
      if (url === 'https://raw.githubusercontent.com/Foo/Bar/main/README.md') {
        return new Response('# Bar\n![img](docs/img.png)', { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    };

    const { resource, readmeHtml } = await enrichEntry(entry, {
      fetchFn: mockFetch,
      now: '2026-01-01T00:00:00Z',
    });

    expect(resource.githubStars).toBe(42);
    expect(resource.license).toBe('MIT');
    expect(resource.headSha).toBe('deadbeef');
    expect(resource.topics).toEqual(['unreal-engine', 'ai']);
    expect(resource.fundingLinks).toEqual([
      { platform: 'github', url: 'https://github.com/sponsors/Foo' },
    ]);
    expect(resource.hasBuildCs).toBe(true);
    expect(resource.moduleType).toBe('runtime');
    expect(resource.ueVersions).toEqual(['UE5', '5.5']);
    expect(resource.upluginMeta?.upluginPath).toBe('Plugins/Bar/Bar.uplugin');
    expect(resource.aiReviewSummary).toEqual({
      status: 'stub',
      commitSha: 'deadbeef',
      summary: null,
    });
    expect(resource.readmeHtmlPath).toBe('readmes/foo-bar-123456.html');
    expect(readmeHtml).toContain('https://raw.githubusercontent.com/Foo/Bar/main/docs/img.png');
  });

  it('falls back to {owner}/.github/HEAD/FUNDING.yml when repo has no FUNDING.yml', async () => {
    const entry: ParsedEntry = {
      id: 'scottkirvan-ue-quicklaunch-98edd8',
      subjectUrl: 'https://github.com/ScottKirvan/UE_QuickLaunch',
      name: 'UE_QuickLaunch',
      category: 'Tools',
      categorySlug: 'tools',
      description: 'Quick launcher',
      sourceType: 'github',
      githubOwner: 'ScottKirvan',
      githubRepo: 'UE_QuickLaunch',
    };

    const mockFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url === 'https://api.github.com/repos/ScottKirvan/UE_QuickLaunch') {
        return new Response(
          JSON.stringify({ stargazers_count: 13, default_branch: 'main' }),
          { status: 200 },
        );
      }
      if (url === 'https://api.github.com/repos/ScottKirvan/UE_QuickLaunch/git/trees/main?recursive=1') {
        return new Response(JSON.stringify({ sha: 'abc', tree: [] }), { status: 200 });
      }
      if (url === 'https://raw.githubusercontent.com/ScottKirvan/.github/HEAD/FUNDING.yml') {
        return new Response('github: ScottKirvan\nko_fi: ScottKirvan\n', { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    };

    const cache = new Map();
    const { resource } = await enrichEntry(entry, { fetchFn: mockFetch, orgFundingCache: cache });
    expect(resource.fundingLinks).toEqual([
      { platform: 'github', url: 'https://github.com/sponsors/ScottKirvan' },
      { platform: 'ko_fi', url: 'https://ko-fi.com/ScottKirvan' },
    ]);
    expect(cache.get('scottkirvan')).toHaveLength(2);
  });

  it('resolves mixed-case ReadMe.md from git tree paths', async () => {
    const entry: ParsedEntry = {
      id: 'benpyton-proceduraldungeon-0bfa82',
      subjectUrl: 'https://github.com/BenPyton/ProceduralDungeon',
      name: 'ProceduralDungeon',
      category: 'Gameplay',
      categorySlug: 'gameplay',
      description: 'Procedural dungeon plugin',
      sourceType: 'github',
      githubOwner: 'BenPyton',
      githubRepo: 'ProceduralDungeon',
    };

    const mockFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url === 'https://api.github.com/repos/BenPyton/ProceduralDungeon') {
        return new Response(
          JSON.stringify({ stargazers_count: 853, default_branch: 'master' }),
          { status: 200 },
        );
      }
      if (
        url ===
        'https://api.github.com/repos/BenPyton/ProceduralDungeon/git/trees/master?recursive=1'
      ) {
        return new Response(
          JSON.stringify({ sha: 'def', tree: [{ path: 'ReadMe.md', type: 'blob' }] }),
          { status: 200 },
        );
      }
      if (url === 'https://raw.githubusercontent.com/BenPyton/ProceduralDungeon/master/ReadMe.md') {
        return new Response('# Procedural Dungeon\nWorks!', { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    };

    const { resource, readmeHtml } = await enrichEntry(entry, { fetchFn: mockFetch });
    expect(resource.readmeHtmlPath).toBe('readmes/benpyton-proceduraldungeon-0bfa82.html');
    expect(readmeHtml).toContain('<h1>Procedural Dungeon</h1>');
  });

  it('falls back to GitHub GraphQL fundingLinks when no FUNDING.yml exists and token is set', async () => {
    const entry: ParsedEntry = {
      id: 'benpyton-proceduraldungeon-0bfa82',
      subjectUrl: 'https://github.com/BenPyton/ProceduralDungeon',
      name: 'ProceduralDungeon',
      category: 'Gameplay',
      categorySlug: 'gameplay',
      description: 'Procedural dungeon plugin',
      sourceType: 'github',
      githubOwner: 'BenPyton',
      githubRepo: 'ProceduralDungeon',
    };

    const mockFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url === 'https://api.github.com/repos/BenPyton/ProceduralDungeon') {
        return new Response(
          JSON.stringify({ stargazers_count: 853, default_branch: 'master' }),
          { status: 200 },
        );
      }
      if (
        url ===
        'https://api.github.com/repos/BenPyton/ProceduralDungeon/git/trees/master?recursive=1'
      ) {
        return new Response(JSON.stringify({ sha: 'def', tree: [] }), { status: 200 });
      }
      if (url === 'https://api.github.com/graphql') {
        return new Response(
          JSON.stringify({
            data: {
              repository: {
                fundingLinks: [{ platform: 'KO_FI', url: 'https://ko-fi.com/benpyton' }],
                owner: { hasSponsorsListing: false },
              },
            },
          }),
          { status: 200 },
        );
      }
      return new Response('Not Found', { status: 404 });
    };

    const { resource } = await enrichEntry(entry, { fetchFn: mockFetch, token: 'test-token' });
    expect(resource.fundingLinks).toEqual([
      { platform: 'ko_fi', url: 'https://ko-fi.com/benpyton' },
    ]);
  });

  it('passes through external URLs without GitHub requests', async () => {
    const entry: ParsedEntry = {
      id: 'ue-docs-abcdef',
      subjectUrl: 'https://dev.epicgames.com/docs',
      name: 'UE Docs',
      category: 'Documents',
      categorySlug: 'documents',
      description: 'Official UE5 docs',
      sourceType: 'external',
    };

    const { resource, readmeHtml } = await enrichEntry(entry, {
      now: '2026-01-01T00:00:00Z',
    });
    expect(resource.githubStars).toBe(0);
    expect(resource.ueVersions).toEqual(['UE5']);
    expect(readmeHtml).toBeNull();
  });
});
