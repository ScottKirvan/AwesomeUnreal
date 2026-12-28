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
    expect(resource.ueVersions).toEqual(['5.5']);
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

  it('captures custom GraphQL openGraphImageUrl when usesCustomOpenGraphImage is true', async () => {
    const entry: ParsedEntry = {
      id: 'pafuhana1213-kawaiiphysics-111111',
      subjectUrl: 'https://github.com/pafuhana1213/KawaiiPhysics',
      name: 'KawaiiPhysics',
      category: 'Physics',
      categorySlug: 'physics',
      description: 'Simple bone physics',
      sourceType: 'github',
      githubOwner: 'pafuhana1213',
      githubRepo: 'KawaiiPhysics',
    };

    const mockFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url === 'https://api.github.com/repos/pafuhana1213/KawaiiPhysics') {
        return new Response(JSON.stringify({ stargazers_count: 3498, default_branch: 'master' }), {
          status: 200,
        });
      }
      if (
        url ===
        'https://api.github.com/repos/pafuhana1213/KawaiiPhysics/git/trees/master?recursive=1'
      ) {
        return new Response(JSON.stringify({ sha: 'abc', tree: [] }), { status: 200 });
      }
      if (url === 'https://api.github.com/graphql') {
        return new Response(
          JSON.stringify({
            data: {
              repository: {
                usesCustomOpenGraphImage: true,
                openGraphImageUrl:
                  'https://repository-images.githubusercontent.com/194710038/80677126-5bcc-4e0c-879a-40a510a764dd',
                fundingLinks: [],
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
    expect(resource.imageUrl).toBe(
      'https://repository-images.githubusercontent.com/194710038/80677126-5bcc-4e0c-879a-40a510a764dd',
    );
  });

  it('given a release with notes and recent commits, then both are kept for the Underground', async () => {
    const entry: ParsedEntry = {
      id: 'owner-plugin-222222',
      subjectUrl: 'https://github.com/owner/Plugin',
      name: 'Plugin',
      category: 'Tools',
      categorySlug: 'tools',
      description: 'A plugin',
      sourceType: 'github',
      githubOwner: 'owner',
      githubRepo: 'Plugin',
    };
    const longNotes = `## What's new\n\n- First change\n${'x'.repeat(4000)}`;
    const mockFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url === 'https://api.github.com/repos/owner/Plugin') {
        return new Response(JSON.stringify({ default_branch: 'main' }), { status: 200 });
      }
      if (url === 'https://api.github.com/repos/owner/Plugin/git/trees/main?recursive=1') {
        return new Response(JSON.stringify({ sha: 'abc', tree: [] }), { status: 200 });
      }
      if (url === 'https://api.github.com/graphql') {
        return new Response(
          JSON.stringify({
            data: {
              repository: {
                defaultBranchRef: {
                  target: {
                    committedDate: '2026-12-25T08:30:00Z',
                    history: {
                      nodes: [
                        {
                          abbreviatedOid: 'f00d123',
                          messageHeadline: 'Merge pull request #12 from someone/branch',
                          committedDate: '2026-12-25T09:00:00Z',
                          url: 'https://github.com/owner/Plugin/commit/f00d123',
                        },
                        {
                          abbreviatedOid: 'a1b2c3d',
                          messageHeadline: 'Fix crash on load',
                          committedDate: '2026-12-25T08:30:00Z',
                          url: 'https://github.com/owner/Plugin/commit/a1b2c3d',
                        },
                        { abbreviatedOid: 'e4f5a6b', messageHeadline: '', committedDate: '2026-12-24T00:00:00Z', url: 'https://github.com/owner/Plugin/commit/e4f5a6b' },
                      ],
                    },
                  },
                },
                latestRelease: {
                  tagName: 'v2.0',
                  name: 'Big release',
                  publishedAt: '2026-12-20T10:00:00Z',
                  url: 'https://github.com/owner/Plugin/releases/tag/v2.0',
                  description: longNotes,
                  releaseAssets: { nodes: [] },
                },
                fundingLinks: [],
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
    expect(resource.latestRelease?.notes?.startsWith("## What's new\n\n- First change")).toBe(true);
    expect(resource.latestRelease?.notes?.length).toBeLessThanOrEqual(3000);
    expect(resource.recentCommits).toEqual([
      {
        sha: 'a1b2c3d',
        headline: 'Fix crash on load',
        committedAt: '2026-12-25T08:30:00Z',
        url: 'https://github.com/owner/Plugin/commit/a1b2c3d',
      },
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
    expect(resource.enrichmentStatus).toBe('ok');
  });
});

describe('enrichEntry failure status', () => {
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
  const repoUrl = 'https://api.github.com/repos/Foo/Bar';
  const treeUrl = 'https://api.github.com/repos/Foo/Bar/git/trees/main?recursive=1';

  function fetchWith(routes: Record<string, () => Response>): FetchLike {
    return async (input) => {
      const route = routes[String(input)];
      return route ? route() : new Response('Not Found', { status: 404 });
    };
  }

  const okRepo = () =>
    new Response(JSON.stringify({ stargazers_count: 42, default_branch: 'main' }), {
      status: 200,
    });

  it("given a license GitHub can't classify (NOASSERTION), then the license is unknown and the custom-license signal says so", async () => {
    const result = await enrichEntry(entry, {
      fetchFn: fetchWith({
        [repoUrl]: () =>
          new Response(JSON.stringify({ stargazers_count: 1, default_branch: 'main', license: { spdx_id: 'NOASSERTION' } }), { status: 200 }),
        [treeUrl]: () => new Response(JSON.stringify({ sha: 'abc', tree: [] }), { status: 200 }),
      }),
    });

    expect(result.resource.license).toBeNull();
    expect((result.resource.reviewSignals ?? []).map((s) => s.code)).toContain('custom-license');
  });

  it('given no license at all, then there is no custom-license signal', async () => {
    const result = await enrichEntry(entry, {
      fetchFn: fetchWith({
        [repoUrl]: okRepo,
        [treeUrl]: () => new Response(JSON.stringify({ sha: 'abc', tree: [] }), { status: 200 }),
      }),
    });

    expect(result.resource.license).toBeNull();
    expect((result.resource.reviewSignals ?? []).map((s) => s.code)).not.toContain('custom-license');
  });

  it('marks a successful enrichment as ok with no failure', async () => {
    const result = await enrichEntry(entry, {
      fetchFn: fetchWith({
        [repoUrl]: okRepo,
        [treeUrl]: () => new Response(JSON.stringify({ sha: 'abc', tree: [] }), { status: 200 }),
      }),
    });
    expect(result.resource.enrichmentStatus).toBe('ok');
    expect(result.failure).toBeNull();
    expect(result.resource.githubStars).toBe(42);
  });

  it('marks a primary rate limit (403 with x-ratelimit-remaining: 0) as rate_limited', async () => {
    const result = await enrichEntry(entry, {
      fetchFn: fetchWith({
        [repoUrl]: () =>
          new Response('{"message":"API rate limit exceeded"}', {
            status: 403,
            headers: { 'x-ratelimit-remaining': '0' },
          }),
      }),
    });
    expect(result.resource.enrichmentStatus).toBe('rate_limited');
    expect(result.failure).toMatchObject({ reason: 'rate_limited', httpStatus: 403, url: repoUrl });
  });

  it('marks a 429 response as rate_limited', async () => {
    const result = await enrichEntry(entry, {
      fetchFn: fetchWith({ [repoUrl]: () => new Response('Too Many Requests', { status: 429 }) }),
    });
    expect(result.resource.enrichmentStatus).toBe('rate_limited');
    expect(result.failure?.httpStatus).toBe(429);
  });

  it('marks a secondary rate limit (403 mentioning rate limit) as rate_limited', async () => {
    const result = await enrichEntry(entry, {
      fetchFn: fetchWith({
        [repoUrl]: () =>
          new Response('{"message":"You have exceeded a secondary rate limit."}', {
            status: 403,
          }),
      }),
    });
    expect(result.resource.enrichmentStatus).toBe('rate_limited');
  });

  it('marks a 403 without rate-limit signals as error', async () => {
    const result = await enrichEntry(entry, {
      fetchFn: fetchWith({
        [repoUrl]: () => new Response('{"message":"Repository access blocked"}', { status: 403 }),
      }),
    });
    expect(result.resource.enrichmentStatus).toBe('error');
    expect(result.failure?.httpStatus).toBe(403);
  });

  it('marks a repo that returns 404 as not_found rather than a healthy repo', async () => {
    const result = await enrichEntry(entry, { fetchFn: fetchWith({}) });
    expect(result.resource.enrichmentStatus).toBe('not_found');
    expect(result.failure).toMatchObject({ reason: 'not_found', httpStatus: 404 });
  });

  it('marks a 5xx response as error', async () => {
    const result = await enrichEntry(entry, {
      fetchFn: fetchWith({ [repoUrl]: () => new Response('Bad Gateway', { status: 502 }) }),
    });
    expect(result.resource.enrichmentStatus).toBe('error');
    expect(result.failure?.httpStatus).toBe(502);
  });

  it('marks a network error as error with no HTTP status', async () => {
    const result = await enrichEntry(entry, {
      fetchFn: async () => {
        throw new TypeError('fetch failed');
      },
    });
    expect(result.resource.enrichmentStatus).toBe('error');
    expect(result.failure).toMatchObject({ reason: 'error', httpStatus: null });
    expect(result.failure?.detail).toContain('fetch failed');
  });

  it('marks a rate-limited tree request as rate_limited while keeping repo metadata', async () => {
    const result = await enrichEntry(entry, {
      fetchFn: fetchWith({
        [repoUrl]: okRepo,
        [treeUrl]: () => new Response('Too Many Requests', { status: 429 }),
      }),
    });
    expect(result.resource.enrichmentStatus).toBe('rate_limited');
    expect(result.failure?.url).toBe(treeUrl);
    expect(result.resource.githubStars).toBe(42);
  });

  it('treats an empty repository tree (409) as a successful enrichment', async () => {
    const result = await enrichEntry(entry, {
      fetchFn: fetchWith({
        [repoUrl]: okRepo,
        [treeUrl]: () => new Response('{"message":"Git Repository is empty."}', { status: 409 }),
      }),
    });
    expect(result.resource.enrichmentStatus).toBe('ok');
    expect(result.failure).toBeNull();
  });

  it('marks a rate-limited GraphQL lookup as rate_limited', async () => {
    const result = await enrichEntry(entry, {
      token: 'test-token',
      fetchFn: fetchWith({
        [repoUrl]: okRepo,
        [treeUrl]: () => new Response(JSON.stringify({ sha: 'abc', tree: [] }), { status: 200 }),
        'https://api.github.com/graphql': () =>
          new Response(
            JSON.stringify({ errors: [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded' }] }),
            { status: 200 },
          ),
      }),
    });
    expect(result.resource.enrichmentStatus).toBe('rate_limited');
    expect(result.failure?.url).toBe('https://api.github.com/graphql');
  });

  it('tags a GraphQL-only failure as the graphql stage and keeps the fresh repo data', async () => {
    const result = await enrichEntry(entry, {
      token: 'test-token',
      fetchFn: fetchWith({
        [repoUrl]: okRepo,
        [treeUrl]: () => new Response(JSON.stringify({ sha: 'abc', tree: [] }), { status: 200 }),
        'https://api.github.com/graphql': () => new Response('Bad Gateway', { status: 502 }),
      }),
    });
    expect(result.failure).toMatchObject({ reason: 'error', stage: 'graphql', httpStatus: 502 });
    expect(result.resource.enrichmentStatus).toBe('error');
    expect(result.resource.githubStars).toBe(42);
    expect(result.resource.headSha).toBe('abc');
  });

  describe('when the repo has a FUNDING.yml', () => {
    const treeWithFunding = () =>
      new Response(
        JSON.stringify({ sha: 'abc', tree: [{ path: '.github/FUNDING.yml', type: 'blob' }] }),
        { status: 200 },
      );
    const fundingYml = () => new Response('ko_fi: foo\n',{ status: 200 });
    const fundingUrl = 'https://raw.githubusercontent.com/Foo/Bar/main/.github/FUNDING.yml';

    it.each([
      ['error', () => new Response('Bad Gateway', { status: 502 })],
      [
        'rate_limited',
        () =>
          new Response(
            JSON.stringify({ errors: [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded' }] }),
            { status: 200 },
          ),
      ],
    ] as const)('still reports a failed GraphQL lookup (%s)', async (reason, graphql) => {
      const result = await enrichEntry(entry, {
        token: 'test-token',
        fetchFn: fetchWith({
          [repoUrl]: okRepo,
          [treeUrl]: treeWithFunding,
          [fundingUrl]: fundingYml,
          'https://api.github.com/graphql': graphql,
        }),
      });
      expect(result.failure).toMatchObject({ reason, stage: 'graphql' });
      expect(result.resource.enrichmentStatus).toBe(reason);
      expect(result.resource.fundingLinks).toEqual([
        { platform: 'ko_fi', url: 'https://ko-fi.com/foo' },
      ]);
      expect(result.resource.githubStars).toBe(42);
    });
  });

  it('tags repo and tree request failures with their stage', async () => {
    const repoFailure = await enrichEntry(entry, { fetchFn: fetchWith({}) });
    expect(repoFailure.failure?.stage).toBe('repo');
    const treeFailure = await enrichEntry(entry, {
      fetchFn: fetchWith({
        [repoUrl]: okRepo,
        [treeUrl]: () => new Response('Bad Gateway', { status: 502 }),
      }),
    });
    expect(treeFailure.failure?.stage).toBe('tree');
  });
});
