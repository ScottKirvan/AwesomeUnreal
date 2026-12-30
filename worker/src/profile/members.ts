import type { FetchLike } from '../auth/atprotoOAuth.js';
import type { AuthEnv } from '../auth/routes.js';
import { backfillMissingAccountHandles } from '../auth/session.js';
import { apiError, isReadMethod, json, methodNotAllowed } from '../http.js';

export const API_MEMBERS_ROUTE = '/api/members';
const MAX_MEMBERS_LIMIT = 200;

export interface CommunityMemberEntry {
  did: string;
  handle: string | null;
  displayName: string | null;
  bio: string | null;
  avatarUrl: string | null;
  bannerUrl: string | null;
  websiteUrl: string | null;
  ueVersions: string[];
  platforms: string[];
  githubLogin: string | null;
  isMaintainer: boolean;
  submittedCount: number;
  updatedAt: string | null;
}

interface RawMemberRow {
  did: string;
  created_at: string;
  profile_json: string | null;
  ue_version: string | null;
  platforms_json: string | null;
  updated_at: string | null;
  github_login: string | null;
  is_maintainer: number;
  submitted_count: number;
  handle: string | null;
}

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function parseJsonObject(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

function parseStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of value) {
    const str = asNonEmptyString(item);
    if (!str || seen.has(str)) continue;
    seen.add(str);
    result.push(str);
  }
  return result;
}

function parseJsonStringArray(raw: string | null): string[] {
  if (!raw) return [];
  try {
    return parseStringArray(JSON.parse(raw));
  } catch {
    return [];
  }
}

function mapMemberRow(row: RawMemberRow): CommunityMemberEntry {
  const profile = parseJsonObject(row.profile_json);

  const profileUeVersions = parseStringArray(profile?.ueVersions);
  const profileUeVersion = asNonEmptyString(profile?.ueVersion);
  const fallbackUeVersion = asNonEmptyString(row.ue_version);
  const ueVersions =
    profileUeVersions.length > 0
      ? profileUeVersions
      : profileUeVersion
        ? [profileUeVersion]
        : fallbackUeVersion
          ? [fallbackUeVersion]
          : [];

  const profilePlatforms = parseStringArray(profile?.platforms);
  const platforms =
    profilePlatforms.length > 0 ? profilePlatforms : parseJsonStringArray(row.platforms_json);

  return {
    did: row.did,
    handle: asNonEmptyString(row.handle),
    displayName: asNonEmptyString(profile?.displayName),
    bio: asNonEmptyString(profile?.bio),
    avatarUrl: asNonEmptyString(profile?.avatarUrl),
    bannerUrl: asNonEmptyString(profile?.bannerUrl),
    websiteUrl: asNonEmptyString(profile?.websiteUrl),
    ueVersions,
    platforms,
    githubLogin: asNonEmptyString(row.github_login),
    isMaintainer: Boolean(row.is_maintainer),
    submittedCount: Number(row.submitted_count ?? 0),
    updatedAt: asNonEmptyString(row.updated_at),
  };
}

/**
 * Handles `GET /api/members` returning active signed-in community members.
 */
export async function handleMembersRoute(
  request: Request,
  env: AuthEnv,
  outbound: FetchLike = fetch,
): Promise<Response> {
  if (!isReadMethod(request)) {
    return methodNotAllowed();
  }

  const { results } = await env.DB.prepare(
    `SELECT
       a.did AS did,
       a.created_at AS created_at,
       p.profile_json AS profile_json,
       p.ue_version AS ue_version,
       p.platforms_json AS platforms_json,
       p.updated_at AS updated_at,
       g.github_login AS github_login,
       CASE WHEN rg.did IS NOT NULL THEN 1 ELSE 0 END AS is_maintainer,
       (
         SELECT COUNT(*)
         FROM submissions sub
         WHERE sub.submitter_did = a.did
           AND sub.resource_id IS NOT NULL
           AND sub.status IN ('published', 'handed_off', 'pr_opened', 'merged', 'pr_rejected', 'upstream_pr')
       ) AS submitted_count,
       COALESCE(
         NULLIF(a.handle, ''),
         (
           SELECT s.handle
           FROM oauth_sessions s
           WHERE s.did = a.did
           ORDER BY s.updated_at DESC
           LIMIT 1
         )
       ) AS handle
     FROM accounts a
     LEFT JOIN profiles p ON p.author_did = a.did
     LEFT JOIN github_links g ON g.author_did = a.did
     LEFT JOIN role_grants rg ON rg.did = a.did AND rg.role = 'maintainer'
     WHERE a.status = 'active'
     ORDER BY COALESCE(p.updated_at, a.created_at) DESC
     LIMIT ?`,
  )
    .bind(MAX_MEMBERS_LIMIT)
    .all<RawMemberRow>();

  const members = await backfillMissingAccountHandles(
    env.DB,
    (results ?? []).map(mapMemberRow),
    outbound,
  );

  return json(
    {
      ok: true,
      members,
    },
    { headers: { 'cache-control': 'no-store' } },
  );
}

export const API_DEVRANK_HISTORY_ROUTE = '/api/devrank-history';

interface DevRankHistoryRow {
  dev_rank: number;
  score: number;
  recorded_at: number;
}

/**
 * Handles `GET /api/devrank-history?owner=<slug>` returning chronological DEVmeter rank
 * snapshots recorded whenever the owner's rank changed.
 */
export async function handleDevRankHistoryRoute(request: Request, env: AuthEnv): Promise<Response> {
  if (!isReadMethod(request)) return methodNotAllowed();
  const owner = new URL(request.url).searchParams.get('owner')?.trim().toLowerCase() ?? '';
  if (!owner) {
    return apiError(400, 'invalid_parameter', {
      parameter: 'owner',
      message: 'owner query parameter is required',
    });
  }

  const { results } = await env.DB.prepare(
    `SELECT dev_rank, score, recorded_at
     FROM devrank_history
     WHERE owner_slug = ?
     ORDER BY recorded_at ASC, id ASC`,
  )
    .bind(owner)
    .all<DevRankHistoryRow>();

  return json(
    {
      ok: true,
      owner,
      history: (results ?? []).map((r) => ({
        devRank: Number(r.dev_rank),
        score: Number(r.score),
        recordedAt: Number(r.recorded_at),
      })),
    },
    { headers: { 'cache-control': 'public, max-age=300' } },
  );
}

export const API_PLUGIN_RANK_HISTORY_ROUTE = '/api/plugin-rank-history';

interface PluginRankHistoryRow {
  popularity_rank: number;
  score: number;
  stars: number;
  recorded_at: number;
}

/**
 * Handles `GET /api/plugin-rank-history?id=<resourceId>` returning chronological popularity rank
 * snapshots recorded whenever the resource's rank changed.
 */
export async function handlePluginRankHistoryRoute(
  request: Request,
  env: AuthEnv,
): Promise<Response> {
  if (!isReadMethod(request)) return methodNotAllowed();
  const resourceId = new URL(request.url).searchParams.get('id')?.trim() ?? '';
  if (!resourceId) {
    return apiError(400, 'invalid_parameter', {
      parameter: 'id',
      message: 'id query parameter is required',
    });
  }

  const { results } = await env.DB.prepare(
    `SELECT popularity_rank, score, stars, recorded_at
     FROM plugin_rank_history
     WHERE resource_id = ?
     ORDER BY recorded_at ASC, id ASC`,
  )
    .bind(resourceId)
    .all<PluginRankHistoryRow>();

  return json(
    {
      ok: true,
      id: resourceId,
      history: (results ?? []).map((r) => ({
        popularityRank: Number(r.popularity_rank),
        score: Number(r.score),
        stars: Number(r.stars),
        recordedAt: Number(r.recorded_at),
      })),
    },
    { headers: { 'cache-control': 'public, max-age=300' } },
  );
}
