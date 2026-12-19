import { parseFundingYaml } from './funding.js';
import { renderSanitizedReadme } from './readmeHtml.js';
import type { CatalogResource, FundingLink, ParsedEntry, UpluginMeta } from './types.js';
import { deriveModuleScope, inferUeVersions, parseUpluginJson } from './uplugin.js';

export type FetchLike = typeof fetch;

interface GitHubRepoResponse {
  stargazers_count?: number;
  forks_count?: number;
  pushed_at?: string | null;
  created_at?: string | null;
  archived?: boolean;
  default_branch?: string;
  topics?: string[];
  license?: { spdx_id?: string | null } | null;
}

interface GitHubTreeResponse {
  sha?: string;
  tree?: Array<{ path?: string; type?: string }>;
}

export interface EnrichResult {
  resource: CatalogResource;
  readmeHtml: string | null;
}

function buildHeaders(token?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'AwesomeUnreal-Enricher/0.1',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function fetchTextIfOk(url: string, fetchFn: FetchLike): Promise<string | null> {
  try {
    const res = await fetchFn(url, { headers: { 'User-Agent': 'AwesomeUnreal-Enricher/0.1' } });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

const FUNDING_GRAPHQL_QUERY = `
query ($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    fundingLinks { platform url }
    owner {
      ... on User { hasSponsorsListing }
      ... on Organization { hasSponsorsListing }
    }
  }
}`;

interface GraphQLFundingResponse {
  data?: {
    repository?: {
      fundingLinks?: Array<{ platform?: string; url?: string }>;
      owner?: { hasSponsorsListing?: boolean };
    };
  };
}

async function fetchGraphQLFundingLinks(
  owner: string,
  repo: string,
  token: string,
  fetchFn: FetchLike,
): Promise<FundingLink[]> {
  try {
    const res = await fetchFn('https://api.github.com/graphql', {
      method: 'POST',
      headers: {
        ...buildHeaders(token),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        query: FUNDING_GRAPHQL_QUERY,
        variables: { owner, name: repo },
      }),
    });
    if (!res.ok) return [];
    const payload = (await res.json()) as GraphQLFundingResponse;
    const repoNode = payload.data?.repository;
    const links: FundingLink[] = (repoNode?.fundingLinks ?? [])
      .filter((f): f is { platform: string; url: string } => Boolean(f.platform && f.url))
      .map((f) => ({ platform: f.platform.toLowerCase(), url: f.url }));

    if (
      repoNode?.owner?.hasSponsorsListing &&
      !links.some((l) => l.platform === 'github')
    ) {
      links.unshift({ platform: 'github', url: `https://github.com/sponsors/${owner}` });
    }
    return links;
  } catch {
    return [];
  }
}

export async function enrichEntry(
  entry: ParsedEntry,
  options: {
    token?: string;
    fetchFn?: FetchLike;
    now?: string;
    orgFundingCache?: Map<string, FundingLink[]>;
  } = {},
): Promise<EnrichResult> {
  const fetchFn = options.fetchFn ?? fetch;
  const now = options.now ?? new Date().toISOString();

  const baseResource: CatalogResource = {
    ...entry,
    githubStars: 0,
    githubForks: 0,
    lastPushedAt: null,
    repoCreatedAt: null,
    isArchived: false,
    license: null,
    headSha: null,
    topics: [],
    fundingLinks: [],
    ueVersions: inferUeVersions({ description: entry.description }),
    upluginMeta: null,
    moduleType: 'unknown',
    hasBuildCs: false,
    aiReviewSummary: { status: 'stub', summary: null },
    readmeHtmlPath: null,
    updatedAt: now,
  };

  if (entry.sourceType !== 'github' || !entry.githubOwner || !entry.githubRepo) {
    return { resource: baseResource, readmeHtml: null };
  }

  const owner = entry.githubOwner;
  const repo = entry.githubRepo;
  const headers = buildHeaders(options.token);

  let repoData: GitHubRepoResponse | null = null;
  try {
    const repoRes = await fetchFn(`https://api.github.com/repos/${owner}/${repo}`, { headers });
    if (repoRes.ok) {
      repoData = (await repoRes.json()) as GitHubRepoResponse;
    }
  } catch {
    return { resource: baseResource, readmeHtml: null };
  }

  if (!repoData) {
    return { resource: baseResource, readmeHtml: null };
  }

  const defaultBranch = repoData.default_branch ?? 'main';
  const lastPushedAt = repoData.pushed_at ?? null;
  const spdx = repoData.license?.spdx_id;
  const license = spdx && spdx !== 'NOASSERTION' ? spdx : null;

  let headSha: string | null = null;
  let treePaths: string[] = [];
  try {
    const treeRes = await fetchFn(
      `https://api.github.com/repos/${owner}/${repo}/git/trees/${defaultBranch}?recursive=1`,
      { headers },
    );
    if (treeRes.ok) {
      const treeData = (await treeRes.json()) as GitHubTreeResponse;
      headSha = treeData.sha ?? null;
      treePaths = (treeData.tree ?? [])
        .filter((item) => item.type === 'blob' && typeof item.path === 'string')
        .map((item) => item.path as string);
    }
  } catch {
    // Non-fatal: continue with repo metadata even if tree fetch fails
  }

  // Locate .uplugin in root or any subfolder
  const upluginPaths = treePaths.filter((p) => p.toLowerCase().endsWith('.uplugin'));
  const primaryUpluginPath =
    upluginPaths.sort((a, b) => a.split('/').length - b.split('/').length)[0] ?? null;

  let upluginMeta: UpluginMeta | null = null;
  if (primaryUpluginPath) {
    const rawUplugin = await fetchTextIfOk(
      `https://raw.githubusercontent.com/${owner}/${repo}/${defaultBranch}/${primaryUpluginPath}`,
      fetchFn,
    );
    if (rawUplugin) {
      upluginMeta = parseUpluginJson(rawUplugin, primaryUpluginPath, treePaths);
    }
  }

  const hasBuildCs = treePaths.some((p) => p.toLowerCase().endsWith('.build.cs'));
  const moduleType = upluginMeta ? deriveModuleScope(upluginMeta.modules) : 'unknown';

  const fundingPath = treePaths.find((p) => p.toLowerCase() === '.github/funding.yml');
  let fundingLinks: FundingLink[] = [];
  if (fundingPath) {
    const rawFunding = await fetchTextIfOk(
      `https://raw.githubusercontent.com/${owner}/${repo}/${defaultBranch}/${fundingPath}`,
      fetchFn,
    );
    if (rawFunding) {
      fundingLinks = parseFundingYaml(rawFunding);
    }
  } else {
    const ownerKey = owner.toLowerCase();
    const cachedOrg = options.orgFundingCache?.get(ownerKey);
    if (cachedOrg) {
      fundingLinks = cachedOrg;
    } else {
      const rawOrgFunding = await fetchTextIfOk(
        `https://raw.githubusercontent.com/${owner}/.github/HEAD/FUNDING.yml`,
        fetchFn,
      );
      fundingLinks = rawOrgFunding ? parseFundingYaml(rawOrgFunding) : [];
      options.orgFundingCache?.set(ownerKey, fundingLinks);
    }
  }

  if (fundingLinks.length === 0 && options.token) {
    fundingLinks = await fetchGraphQLFundingLinks(owner, repo, options.token, fetchFn);
  }
  const readmePath =
    treePaths.find((p) => /^readme\.(?:md|markdown)$/i.test(p)) ??
    treePaths.find((p) => /^readme$/i.test(p));

  const rawReadme = readmePath
    ? await fetchTextIfOk(
        `https://raw.githubusercontent.com/${owner}/${repo}/${defaultBranch}/${readmePath}`,
        fetchFn,
      )
    : (await fetchTextIfOk(
        `https://raw.githubusercontent.com/${owner}/${repo}/${defaultBranch}/README.md`,
        fetchFn,
      )) ??
      (await fetchTextIfOk(
        `https://raw.githubusercontent.com/${owner}/${repo}/${defaultBranch}/readme.md`,
        fetchFn,
      ));

  const ueVersions = inferUeVersions({
    engineVersion: upluginMeta?.engineVersion,
    lastPushedAt,
    description: entry.description,
    readme: rawReadme,
    topics: repoData.topics ?? [],
    requiredPlugins: upluginMeta?.plugins ?? [],
  });

  const readmeHtml = rawReadme
    ? renderSanitizedReadme(rawReadme, owner, repo, defaultBranch)
    : null;

  return {
    resource: {
      ...baseResource,
      githubStars: repoData.stargazers_count ?? 0,
      githubForks: repoData.forks_count ?? 0,
      lastPushedAt,
      repoCreatedAt: repoData.created_at ?? null,
      isArchived: Boolean(repoData.archived),
      license,
      headSha,
      topics: Array.isArray(repoData.topics) ? repoData.topics : [],
      fundingLinks,
      ueVersions,
      upluginMeta,
      moduleType,
      hasBuildCs,
      aiReviewSummary: {
        status: 'stub',
        ...(headSha ? { commitSha: headSha } : {}),
        summary: null,
      },
      readmeHtmlPath: readmeHtml ? `readmes/${entry.id}.html` : null,
      updatedAt: now,
    },
    readmeHtml,
  };
}
