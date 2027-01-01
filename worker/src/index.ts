import { ADMIN_API_PREFIX, type AdminEnv, handleAdminApi } from './admin/routes.js';
import {
  API_ACTIVITY_PING_ROUTE,
  API_ACTIVITY_ROUTE,
  API_KEYS_ROUTE,
  handleActivityRoute,
  handleKeysRoute,
  recordApiActivity,
  resolveApiKeyAuthor,
} from './account/routes.js';
import { API_AUTHOR_META_ROUTE, handleAuthorMetaRoute } from './authorMeta/routes.js';
import { API_GITHUB_LINK_ROUTE, handleGitHubLinkRoute } from './auth/githubOAuth.js';
import { API_ME_ROUTE, type AuthEnv, handleApiMe, handleOAuthRoute } from './auth/routes.js';
import { cachedForGeneration } from './cache.js';
import { catalogBody } from './catalog.js';
import { canonicalCatalogSearch, parseCatalogQuery } from './catalogQuery.js';
import {
  API_IMPRESSIONS_ROUTE,
  API_VOTES_ROUTE,
  handleImpressionsRoute,
  handleVotesRoute,
} from './engagement/routes.js';
import { FEED_CONTENT_TYPE, FEED_ROUTE, feedBody } from './feed.js';
import { apiError, conditional, forMethod, isReadMethod, json, jsonText, methodNotAllowed, strongEtag } from './http.js';
import { refuseCrossSiteWrite } from './auth/crossSiteWrites.js';
import { MCP_ROUTE, mcp } from './mcp.js';
import { movedPageRedirect } from './movedPages.js';
import {
  API_PROFILE_MEDIA_ROUTE,
  handleProfileMediaServe,
  handleProfileMediaUpload,
  PROFILE_MEDIA_SERVE_PREFIX,
} from './profile/media.js';
import {
  API_DEVRANK_HISTORY_ROUTE,
  API_MEMBERS_ROUTE,
  API_PLUGIN_RANK_HISTORY_ROUTE,
  handleDevRankHistoryRoute,
  handleMembersRoute,
  handlePluginRankHistoryRoute,
} from './profile/members.js';
import { API_PROFILE_ROUTE, handleProfileRoute } from './profile/routes.js';
import {
  API_RATINGS_SUMMARY_ROUTE,
  API_REVIEWS_ROUTE,
  handleRatingsSummaryRoute,
  handleReviewsRoute,
} from './reviews/routes.js';
import { API_FEEDS_ROUTE, handleFeedsRoute } from './feeds/routes.js';
import {
  API_CODE_REVIEW_RUNS_ROUTE,
  API_HELP_REQUESTS_ROUTE,
  handleCodeReviewRunsRoute,
  handleHelpRequestsRoute,
} from './maintainer/routes.js';
import { API_PETITIONS_ROUTE, handlePetitionsRoute } from './petitions/routes.js';
import { API_STACKS_ROUTE, handleStacksRoute } from './stacks/routes.js';
import { API_WATCH_ROUTE, handleWatchRoute } from './watch/routes.js';
import {
  API_DISCORD_WEBHOOKS_ROUTE,
  handleDiscordWebhooksRoute,
} from './webhooks/discordRoutes.js';
import { IMAGE_ROUTE, imageFile, MAX_ID_LENGTH, resourceBody, resourceImagesBody } from './resources.js';
import {
  type Outbound,
  preview,
  submissionConfig,
  SUBMISSION_CONFIG_ROUTE,
  SUBMISSION_DEADLINES,
  type SubmissionDeadlines,
  SUBMISSION_PREVIEW_ROUTE,
  SUBMISSIONS_ROUTE,
  submit,
} from './submissions.js';
import { siteAddress } from '../../site-address.mjs';

type Route =
  | { kind: 'health' }
  | { kind: 'me' }
  | { kind: 'catalog' }
  | { kind: 'submissionConfig' }
  | { kind: 'resource'; id: string }
  | { kind: 'resourceImages'; id: string }
  | { kind: 'imageFile'; id: string }
  | { kind: 'badId' }
  | null;

function decodeId(segment: string): string | null {
  try {
    const id = decodeURIComponent(segment);
    return id.length > 0 && id.length <= MAX_ID_LENGTH ? id : null;
  } catch {
    return null;
  }
}

function matchRoute(pathname: string): Route {
  if (pathname === '/api/health') return { kind: 'health' };
  if (pathname === API_ME_ROUTE) return { kind: 'me' };
  if (pathname === '/api/catalog') return { kind: 'catalog' };
  if (pathname === SUBMISSION_CONFIG_ROUTE) return { kind: 'submissionConfig' };
  const resource = /^\/api\/resources\/([^/]+)(\/images)?$/.exec(pathname);
  if (resource) {
    const id = decodeId(resource[1]);
    if (id === null) return { kind: 'badId' };
    return resource[2] ? { kind: 'resourceImages', id } : { kind: 'resource', id };
  }
  const image = new RegExp(`^${IMAGE_ROUTE}([^/]+)$`).exec(pathname);
  if (image) {
    const id = decodeId(image[1]);
    return id === null ? { kind: 'badId' } : { kind: 'imageFile', id };
  }
  return null;
}

const notFound = () => apiError(404, 'not_found');

function cachedBody(
  env: Env,
  ctx: ExecutionContext,
  cache: Cache,
  url: URL,
  search: string,
  body: () => Promise<string | null>,
): Promise<Response> {
  return cachedForGeneration(env.DB, ctx, cache, url, search, async () => {
    const text = await body();
    return text === null ? notFound() : jsonText(text);
  });
}

function invalidParameter({ parameter, message }: { parameter: string; message: string }): Response {
  return apiError(400, 'invalid_parameter', { parameter, message });
}

// Takes /api/catalog's parameters and answers with the same page as RSS. Errors are the
// API's JSON errors.
async function feed(request: Request, env: Env, ctx: ExecutionContext, cache: Cache): Promise<Response> {
  if (!isReadMethod(request)) return methodNotAllowed();
  const url = new URL(request.url);
  const parsed = parseCatalogQuery(url.searchParams);
  if (!parsed.ok) return invalidParameter(parsed);
  const search = canonicalCatalogSearch(parsed.query);
  const selfUrl = `${url.origin}${FEED_ROUTE}?${search}`;
  const response = await cachedForGeneration(env.DB, ctx, cache, url, search, async () => {
    const text = await feedBody(env.DB, parsed.query, selfUrl, siteAddress(env.SITE_ENV).appUrl);
    return new Response(text, { headers: { 'content-type': FEED_CONTENT_TYPE, etag: await strongEtag(text) } });
  });
  return conditional(request, response);
}

async function api(request: Request, env: AuthEnv, ctx: ExecutionContext, cache: Cache): Promise<Response> {
  const url = new URL(request.url);
  const route = matchRoute(url.pathname);
  if (!route) return notFound();
  if (!isReadMethod(request)) return methodNotAllowed();

  switch (route.kind) {
    case 'health':
      return json({ status: 'ok' });
    case 'submissionConfig':
      return submissionConfig(env);
    case 'me':
      return handleApiMe(request, env);
    case 'badId':
      return apiError(400, 'invalid_parameter', { parameter: 'id', message: `id must be 1 to ${MAX_ID_LENGTH} characters of valid percent-encoding` });
    case 'catalog': {
      const parsed = parseCatalogQuery(url.searchParams);
      if (!parsed.ok) return invalidParameter(parsed);
      return cachedBody(env, ctx, cache, url, canonicalCatalogSearch(parsed.query), () => catalogBody(env.DB, parsed.query));
    }
    case 'resource':
      return cachedBody(env, ctx, cache, url, '', () => resourceBody(env.DB, route.id));
    case 'resourceImages':
      return cachedBody(env, ctx, cache, url, '', () => resourceImagesBody(env.DB, route.id));
    case 'imageFile':
      return (await imageFile(env.DB, env.BUCKET, route.id)) ?? notFound();
  }
}

// GitHub Pages serves /x.html and /dir/index.html with 200, but Static Assets'
// html_handling redirects both to their clean URLs. Asking assets for the clean URL
// instead returns the same file with 200, so links to .html files keep working.
function cleanHtmlUrl(request: Request): Request {
  const url = new URL(request.url);
  url.pathname = url.pathname.replace(/(^|\/)index\.html$/, '$1').replace(/\.html$/, '');
  return new Request(url, request);
}

const defaultOutbound: Outbound = (url, init) => fetch(url, init);

export async function handle(
  request: Request,
  env: AuthEnv,
  ctx: ExecutionContext,
  cache: Cache,
  outbound: Outbound = defaultOutbound,
  deadlines: SubmissionDeadlines = SUBMISSION_DEADLINES,
): Promise<Response> {
  const { pathname } = new URL(request.url);
  const route =
    pathname === FEED_ROUTE ? feed
    : pathname === MCP_ROUTE ? mcp
    : pathname.startsWith('/oauth/') ? (r: Request, e: AuthEnv) => handleOAuthRoute(r, e, outbound)
    : pathname === API_GITHUB_LINK_ROUTE ? (r: Request, e: AuthEnv) => handleGitHubLinkRoute(r, e)
    : pathname === API_MEMBERS_ROUTE ? (r: Request, e: AuthEnv) => handleMembersRoute(r, e, outbound)
    : pathname === API_DEVRANK_HISTORY_ROUTE ? (r: Request, e: AuthEnv) => handleDevRankHistoryRoute(r, e)
    : pathname === API_PLUGIN_RANK_HISTORY_ROUTE ? (r: Request, e: AuthEnv) => handlePluginRankHistoryRoute(r, e)
    : pathname === API_PROFILE_ROUTE ? (r: Request, e: AuthEnv) => handleProfileRoute(r, e, outbound)
    : pathname === API_AUTHOR_META_ROUTE ? (r: Request, e: AuthEnv) => handleAuthorMetaRoute(r, e, outbound)
    : pathname === API_HELP_REQUESTS_ROUTE ? (r: Request, e: AuthEnv) => handleHelpRequestsRoute(r, e)
    : pathname === API_CODE_REVIEW_RUNS_ROUTE ? (r: Request, e: AuthEnv) => handleCodeReviewRunsRoute(r, e, outbound)
    : pathname === API_PETITIONS_ROUTE ? (r: Request, e: AuthEnv) => handlePetitionsRoute(r, e)
    : pathname === API_REVIEWS_ROUTE ? (r: Request, e: AuthEnv) => handleReviewsRoute(r, e, outbound)
    : pathname === API_RATINGS_SUMMARY_ROUTE ? (r: Request, e: AuthEnv) => handleRatingsSummaryRoute(r, e)
    : pathname === API_VOTES_ROUTE ? (r: Request, e: AuthEnv) => handleVotesRoute(r, e)
    : pathname === API_IMPRESSIONS_ROUTE ? (r: Request, e: AuthEnv) => handleImpressionsRoute(r, e)
    : pathname === API_WATCH_ROUTE ? (r: Request, e: AuthEnv) => handleWatchRoute(r, e, outbound)
    : pathname === API_STACKS_ROUTE ? (r: Request, e: AuthEnv) => handleStacksRoute(r, e, outbound)
    : pathname === API_FEEDS_ROUTE ? (r: Request, e: AuthEnv) => handleFeedsRoute(r, e, outbound)
    : pathname === API_DISCORD_WEBHOOKS_ROUTE ? (r: Request, e: AuthEnv) => handleDiscordWebhooksRoute(r, e)
    : pathname === API_ACTIVITY_ROUTE || pathname === API_ACTIVITY_PING_ROUTE
      ? (r: Request, e: AuthEnv) => handleActivityRoute(r, e)
    : pathname === API_KEYS_ROUTE ? (r: Request, e: AuthEnv) => handleKeysRoute(r, e)
    : pathname === API_PROFILE_MEDIA_ROUTE ? (r: Request, e: AuthEnv) => handleProfileMediaUpload(r, e)
    : pathname.startsWith(PROFILE_MEDIA_SERVE_PREFIX) ? (r: Request, e: AuthEnv) => handleProfileMediaServe(r, e)
    : pathname === SUBMISSIONS_ROUTE ? (r: Request, e: Env, c: ExecutionContext) => submit(r, e, outbound, c, deadlines)
    : pathname === SUBMISSION_PREVIEW_ROUTE ? (r: Request, e: Env) => preview(r, e, outbound, deadlines)
    : pathname.startsWith(ADMIN_API_PREFIX) ? (r: Request, e: AdminEnv) => handleAdminApi(r, e, outbound)
    : pathname.startsWith('/api/') ? api
    : null;
  if (route) {
    const refused = await refuseCrossSiteWrite(request, { acceptsRawBody: pathname === API_PROFILE_MEDIA_ROUTE });
    if (refused) return refused;
    try {
      const response = forMethod(request, await route(request, env, ctx, cache));
      if (
        response.ok &&
        pathname !== API_ACTIVITY_ROUTE &&
        pathname !== API_ACTIVITY_PING_ROUTE &&
        (pathname === MCP_ROUTE || pathname.startsWith('/api/'))
      ) {
        const apiKeyDid = await resolveApiKeyAuthor(request, env.DB);
        if (apiKeyDid) {
          await recordApiActivity(env.DB, apiKeyDid);
        }
      }
      return response;
    } catch (error) {
      console.error(error);
      return apiError(500, 'internal_error');
    }
  }
  const moved = movedPageRedirect(new URL(request.url), siteAddress(env.SITE_ENV).appBase);
  if (moved) return moved;
  if (pathname.endsWith('.html')) return env.ASSETS.fetch(cleanHtmlUrl(request));
  return env.ASSETS.fetch(request);
}

export default {
  fetch(request, env, ctx): Promise<Response> {
    return handle(request, env, ctx, caches.default);
  },
} satisfies ExportedHandler<Env>;
