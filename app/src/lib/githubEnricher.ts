import { parseFundingYaml } from './funding.js';
import { extractFirstReadmeImage, renderSanitizedReadme } from './readmeHtml.js';
import { detectReviewSignals } from './reviewSignals.js';
import type {
  CatalogResource,
  EnrichmentFailureReason,
  FundingLink,
  MemberProfile,
  ParsedEntry,
  RepoContributor,
  RecentCommit,
  UpluginMeta,
} from './types.js';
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
  homepage?: string | null;
  description?: string | null;
  fork?: boolean;
  parent?: { full_name?: string | null } | null;
}

interface GitHubTreeResponse {
  sha?: string;
  tree?: Array<{ path?: string; type?: string }>;
}

// Which request failed: 'graphql' failures leave the repo and tree data fresh.
export type EnrichFailureStage = 'repo' | 'tree' | 'graphql';

export interface EnrichFailure {
  reason: EnrichmentFailureReason;
  stage: EnrichFailureStage;
  url: string;
  httpStatus: number | null;
  detail: string;
}

export interface EnrichResult {
  resource: CatalogResource;
  readmeHtml: string | null;
  failure: EnrichFailure | null;
}

const MAX_DETAIL_LENGTH = 200;

function truncateDetail(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > MAX_DETAIL_LENGTH ? `${flat.slice(0, MAX_DETAIL_LENGTH)}...` : flat;
}

// GitHub signals a primary rate limit with 403/429 and x-ratelimit-remaining: 0, and a
// secondary rate limit with 403/429, optionally retry-after, and a "rate limit" message.
// https://docs.github.com/en/rest/using-the-rest-api/troubleshooting-the-rest-api#rate-limit-errors
export async function describeFailedResponse(
  res: Response,
  url: string,
  stage: EnrichFailureStage,
): Promise<EnrichFailure> {
  const body = await res.text().catch(() => '');
  const detail = truncateDetail(body) || res.statusText;
  const rateLimited =
    res.status === 429 ||
    (res.status === 403 &&
      (res.headers.get('x-ratelimit-remaining') === '0' ||
        res.headers.has('retry-after') ||
        /rate limit/i.test(body)));
  let reason: EnrichmentFailureReason = 'error';
  if (rateLimited) reason = 'rate_limited';
  else if (res.status === 404 || res.status === 410) reason = 'not_found';
  return { reason, stage, url, httpStatus: res.status, detail };
}

function describeThrownError(err: unknown, url: string, stage: EnrichFailureStage): EnrichFailure {
  const detail = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  return { reason: 'error', stage, url, httpStatus: null, detail: truncateDetail(detail) };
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

const GRAPHQL_URL = 'https://api.github.com/graphql';

const REPO_GRAPHQL_QUERY = `
query ($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    usesCustomOpenGraphImage
    openGraphImageUrl
    defaultBranchRef {
      target {
        ... on Commit {
          committedDate
          history(first: 10) {
            nodes { abbreviatedOid messageHeadline committedDate url }
          }
        }
      }
    }
    latestRelease {
      tagName
      name
      publishedAt
      url
      description
      releaseAssets(first: 20) {
        nodes { name }
      }
    }
    fundingLinks { platform url }
    owner {
      login
      avatarUrl
      ... on User {
        name
        bio
        company
        location
        websiteUrl
        hasSponsorsListing
        socialAccounts(first: 10) {
          nodes { provider displayName url }
        }
      }
      ... on Organization {
        name
        description
        location
        websiteUrl
        hasSponsorsListing
      }
    }
  }
}`;

interface GraphQLRepoResponse {
  data?: {
    repository?: {
      usesCustomOpenGraphImage?: boolean;
      openGraphImageUrl?: string | null;
      defaultBranchRef?: {
        target?: {
          committedDate?: string | null;
          history?: {
            nodes?: Array<{
              abbreviatedOid?: string;
              messageHeadline?: string;
              committedDate?: string;
              url?: string;
            } | null>;
          } | null;
        };
      } | null;
      latestRelease?: {
        tagName?: string;
        name?: string | null;
        publishedAt?: string | null;
        url?: string;
        description?: string | null;
        releaseAssets?: {
          nodes?: Array<{ name?: string | null }>;
        } | null;
      } | null;
      fundingLinks?: Array<{ platform?: string; url?: string }>;
      owner?: {
        login?: string;
        avatarUrl?: string | null;
        name?: string | null;
        bio?: string | null;
        description?: string | null;
        company?: string | null;
        location?: string | null;
        websiteUrl?: string | null;
        hasSponsorsListing?: boolean;
        socialAccounts?: {
          nodes?: Array<{ provider?: string; displayName?: string; url?: string }>;
        } | null;
      };
    };
  };
  errors?: Array<{ type?: string; message?: string }>;
}

interface GraphQLRepoExtras {
  links: FundingLink[];
  customImageUrl: string | null;
  defaultBranchCommittedAt: string | null;
  latestRelease: CatalogResource['latestRelease'];
  recentCommits: RecentCommit[];
  releaseAssetNames: string[];
  memberProfile: MemberProfile | null;
  failure: EnrichFailure | null;
}

export const RELEASE_NOTES_MAX_CHARS = 3000;
const RECENT_COMMITS_KEPT = 5;

function emptyExtras(failure: EnrichFailure): GraphQLRepoExtras {
  return {
    links: [],
    customImageUrl: null,
    defaultBranchCommittedAt: null,
    latestRelease: null,
    recentCommits: [],
    releaseAssetNames: [],
    memberProfile: null,
    failure,
  };
}

const MERGE_COMMIT_RE = /^Merge (?:pull request|branch|remote-tracking branch)\b/;

async function fetchGraphQLRepoExtras(
  owner: string,
  repo: string,
  token: string,
  fetchFn: FetchLike,
): Promise<GraphQLRepoExtras> {
  try {
    const res = await fetchFn(GRAPHQL_URL, {
      method: 'POST',
      headers: {
        ...buildHeaders(token),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        query: REPO_GRAPHQL_QUERY,
        variables: { owner, name: repo },
      }),
    });
    if (!res.ok) {
      const failure = await describeFailedResponse(res, GRAPHQL_URL, 'graphql');
      // The REST call already proved the repo exists, so a 404 here is an endpoint error.
      if (failure.reason === 'not_found') failure.reason = 'error';
      return emptyExtras(failure);
    }
    const payload = (await res.json()) as GraphQLRepoResponse;
    const rateLimitError = payload.errors?.find((e) => e.type === 'RATE_LIMITED');
    if (rateLimitError) {
      return emptyExtras({
        reason: 'rate_limited',
        stage: 'graphql',
        url: GRAPHQL_URL,
        httpStatus: res.status,
        detail: truncateDetail(rateLimitError.message ?? 'RATE_LIMITED'),
      });
    }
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
    const customImageUrl =
      repoNode?.usesCustomOpenGraphImage && repoNode.openGraphImageUrl
        ? repoNode.openGraphImageUrl
        : null;
    const defaultBranchCommittedAt = repoNode?.defaultBranchRef?.target?.committedDate ?? null;
    const rel = repoNode?.latestRelease;
    const releaseAssetNames = (rel?.releaseAssets?.nodes ?? [])
      .map((n) => n?.name)
      .filter((n): n is string => Boolean(n));
    const latestRelease =
      rel?.tagName && rel?.url
        ? {
            tagName: rel.tagName,
            name: rel.name ?? null,
            publishedAt: rel.publishedAt ?? null,
            url: rel.url,
            notes: rel.description?.trim().slice(0, RELEASE_NOTES_MAX_CHARS) || null,
          }
        : null;
    const recentCommits: RecentCommit[] = (repoNode?.defaultBranchRef?.target?.history?.nodes ?? [])
      .filter(
        (c): c is { abbreviatedOid: string; messageHeadline: string; committedDate: string; url: string } =>
          Boolean(c?.abbreviatedOid && c.messageHeadline && c.committedDate && c.url),
      )
      .filter((c) => !MERGE_COMMIT_RE.test(c.messageHeadline))
      .slice(0, RECENT_COMMITS_KEPT)
      .map((c) => ({ sha: c.abbreviatedOid, headline: c.messageHeadline, committedAt: c.committedDate, url: c.url }));
    const ownerNode = repoNode?.owner;
    const memberProfile: MemberProfile | null = ownerNode?.login
      ? {
          login: ownerNode.login,
          name: ownerNode.name ?? null,
          bio: ownerNode.bio ?? ownerNode.description ?? null,
          company: ownerNode.company ?? null,
          location: ownerNode.location ?? null,
          websiteUrl: ownerNode.websiteUrl ?? null,
          avatarUrl: ownerNode.avatarUrl ?? null,
          socialAccounts: (ownerNode.socialAccounts?.nodes ?? [])
            .filter((s): s is { provider: string; displayName: string; url: string } =>
              Boolean(s.url),
            )
            .map((s) => ({
              provider: (s.provider ?? 'GENERIC').toUpperCase(),
              displayName: s.displayName ?? s.url,
              url: s.url,
            })),
          hasSponsorsListing: Boolean(ownerNode.hasSponsorsListing),
        }
      : null;
    return {
      links,
      customImageUrl,
      defaultBranchCommittedAt,
      latestRelease,
      recentCommits,
      releaseAssetNames,
      memberProfile,
      failure: null,
    };
  } catch (err) {
    return emptyExtras(describeThrownError(err, GRAPHQL_URL, 'graphql'));
  }
}

async function fetchRepoContributors(
  owner: string,
  repo: string,
  token?: string,
  fetchFn: FetchLike = fetch,
): Promise<RepoContributor[]> {
  try {
    const res = await fetchFn(
      `https://api.github.com/repos/${owner}/${repo}/contributors?per_page=15&anon=false`,
      { headers: buildHeaders(token) },
    );
    if (!res.ok) return [];
    const data = (await res.json()) as Array<{
      login?: string;
      avatar_url?: string;
      contributions?: number;
      type?: string;
    }>;
    if (!Array.isArray(data)) return [];
    return data
      .filter((c): c is { login: string; avatar_url?: string; contributions?: number; type?: string } =>
        Boolean(c?.login),
      )
      .map((c) => {
        const isBot = c.type === 'Bot' || c.login.endsWith('[bot]');
        return {
          login: c.login,
          avatarUrl: c.avatar_url ?? null,
          contributions: c.contributions ?? 0,
          ...(isBot ? { isBot: true } : {}),
        };
      });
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
    enrichmentStatus: 'ok',
  };

  const failed = (failure: EnrichFailure, resource: CatalogResource = baseResource): EnrichResult => ({
    resource: { ...resource, enrichmentStatus: failure.reason },
    readmeHtml: null,
    failure,
  });

  if (entry.sourceType !== 'github' || !entry.githubOwner || !entry.githubRepo) {
    return { resource: baseResource, readmeHtml: null, failure: null };
  }

  const owner = entry.githubOwner;
  const repo = entry.githubRepo;
  const headers = buildHeaders(options.token);

  const repoUrl = `https://api.github.com/repos/${owner}/${repo}`;
  let repoData: GitHubRepoResponse;
  try {
    const repoRes = await fetchFn(repoUrl, { headers });
    if (!repoRes.ok) {
      return failed(await describeFailedResponse(repoRes, repoUrl, 'repo'));
    }
    repoData = (await repoRes.json()) as GitHubRepoResponse;
  } catch (err) {
    return failed(describeThrownError(err, repoUrl, 'repo'));
  }

  const defaultBranch = repoData.default_branch ?? 'main';
  const lastPushedAt = repoData.pushed_at ?? null;
  const spdx = repoData.license?.spdx_id;
  const license = spdx && spdx !== 'NOASSERTION' ? spdx : null;

  const repoMetadata: CatalogResource = {
    ...baseResource,
    githubStars: repoData.stargazers_count ?? 0,
    githubForks: repoData.forks_count ?? 0,
    lastPushedAt,
    repoCreatedAt: repoData.created_at ?? null,
    isArchived: Boolean(repoData.archived),
    license,
    topics: Array.isArray(repoData.topics) ? repoData.topics : [],
  };

  let headSha: string | null = null;
  let treePaths: string[] = [];
  const treeUrl = `https://api.github.com/repos/${owner}/${repo}/git/trees/${defaultBranch}?recursive=1`;
  try {
    const treeRes = await fetchFn(treeUrl, { headers });
    if (treeRes.ok) {
      const treeData = (await treeRes.json()) as GitHubTreeResponse;
      headSha = treeData.sha ?? null;
      treePaths = (treeData.tree ?? [])
        .filter((item) => item.type === 'blob' && typeof item.path === 'string')
        .map((item) => item.path as string);
    } else if (treeRes.status !== 404 && treeRes.status !== 409) {
      // 409 means an empty repository and 404 a missing branch: real answers, not failures.
      return failed(await describeFailedResponse(treeRes, treeUrl, 'tree'), repoMetadata);
    }
  } catch (err) {
    return failed(describeThrownError(err, treeUrl, 'tree'), repoMetadata);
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

  let failure: EnrichFailure | null = null;
  let customImageUrl: string | null = null;
  let defaultBranchCommittedAt: string | null = null;
  let latestRelease: CatalogResource['latestRelease'] = null;
  let recentCommits: RecentCommit[] = [];
  let releaseAssetNames: string[] = [];
  let memberProfile: MemberProfile | null = null;
  if (options.token) {
    const graphql = await fetchGraphQLRepoExtras(owner, repo, options.token, fetchFn);
    customImageUrl = graphql.customImageUrl;
    defaultBranchCommittedAt = graphql.defaultBranchCommittedAt;
    latestRelease = graphql.latestRelease;
    recentCommits = graphql.recentCommits;
    releaseAssetNames = graphql.releaseAssetNames;
    memberProfile = graphql.memberProfile;
    failure = graphql.failure;
    if (fundingLinks.length === 0) {
      fundingLinks = graphql.links;
    }
  }
  if (
    upluginMeta &&
    !upluginMeta.hasPrebuiltBinaries &&
    releaseAssetNames.some((n) => /\.(?:zip|7z|rar|tar\.gz)$/i.test(n))
  ) {
    upluginMeta.hasPrebuiltBinaries = true;
  }
  const contributors = await fetchRepoContributors(owner, repo, options.token, fetchFn);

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
    releaseAssets: releaseAssetNames,
  });

  const isFork = Boolean(repoData.fork);
  const forkParent = repoData.parent?.full_name ?? null;

  const reviewSignals = detectReviewSignals({
    name: entry.name,
    description: repoData.description || entry.description,
    readmeText: rawReadme,
    homepage: repoData.homepage,
    // GitHub's own id: the record's license drops NOASSERTION, which the signal looks for.
    license: spdx ?? null,
    upluginPlugins: upluginMeta?.plugins ?? [],
    isFork,
    forkParent,
  });

  const readmeHtml = rawReadme
    ? renderSanitizedReadme(rawReadme, owner, repo, defaultBranch)
    : null;
  const imageUrl =
    customImageUrl ??
    (rawReadme ? extractFirstReadmeImage(rawReadme, owner, repo, defaultBranch) : null);

  return {
    resource: {
      ...repoMetadata,
      defaultBranchCommittedAt,
      latestRelease,
      recentCommits,
      memberProfile,
      contributors,
      headSha,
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
      imageUrl,
      updatedAt: now,
      enrichmentStatus: failure ? failure.reason : 'ok',
      ...(isFork ? { isFork: true } : {}),
      ...(isFork && forkParent ? { forkParent } : {}),
      ...(reviewSignals.length > 0 ? { reviewSignals } : {}),
    },
    readmeHtml,
    failure,
  };
}
