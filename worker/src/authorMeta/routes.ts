import type { SiteEnvironment } from '../../../site-address.d.mts';
import { siteAddress } from '../../../site-address.mjs';
import { OAuthFlowError } from '../auth/atprotoOAuth.js';
import { CLIENT_METADATA_ROUTE } from '../auth/clientMetadata.js';
import { PdsClientError, putPdsRecord } from '../auth/pdsClient.js';
import type { AuthEnv } from '../auth/routes.js';
import { resolveSessionFromRequest } from '../auth/session.js';
import { loadItemMaintainers, loadSubject } from '../auth/subject.js';
import { apiError, isReadMethod, json, readBody } from '../http.js';
import { LEXICON_NSIDS } from '../lexicons/namespace.js';
import { normalizeSubjectUrl } from '../lexicons/subjectUrl.js';
import type { AuthorMetaRecord, AuthorMetaSupportLink } from '../lexicons/types.js';
import { validateRecord } from '../lexicons/validate.js';
import { evaluatePermission } from '../permissions.js';
import type { Outbound } from '../submissions.js';

export const API_AUTHOR_META_ROUTE = '/api/author-meta';

const MAX_AUTHOR_META_BODY_BYTES = 16 * 1024;
const NO_STORE = { 'cache-control': 'no-store' };

interface RawAuthorMetaRow {
  subject_url: string;
  author_did: string;
  tagline: string | null;
  category: string | null;
  docs_url: string | null;
  ue_versions_json: string | null;
  platforms_json: string | null;
  hide_support_links: number | null;
  support_links_json: string | null;
  social_image_url: string | null;
  social_graphic_color: string | null;
  social_graphic_pattern: string | null;
  chip_icon: string | null;
  chip_color: string | null;
  updated_at: string;
}

interface RawResourceRow {
  id: string;
  github_owner: string | null;
}

export interface AuthorMetaResponseEntry extends AuthorMetaRecord {
  authorDid: string;
}

function parseStringArray(raw: string | null): string[] | undefined {
  if (!raw) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return undefined;
    return parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    return undefined;
  }
}

function parseSupportLinks(raw: string | null): AuthorMetaSupportLink[] | undefined {
  if (!raw) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return undefined;
    return parsed.filter(
      (item): item is AuthorMetaSupportLink =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as Record<string, unknown>).platform === 'string' &&
        typeof (item as Record<string, unknown>).url === 'string',
    );
  } catch {
    return undefined;
  }
}

function deriveAuthorMetaRkey(itemId: string): string {
  const sanitized = itemId
    .toLowerCase()
    .replace(/[^a-z0-9._:-]/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return sanitized || 'listing';
}

async function handleGetAuthorMeta(request: Request, env: AuthEnv): Promise<Response> {
  const url = new URL(request.url);
  const rawSubjectUrl = url.searchParams.get('subjectUrl') ?? '';

  let subjectUrl: string;
  try {
    subjectUrl = normalizeSubjectUrl(rawSubjectUrl);
  } catch (error) {
    return apiError(400, 'invalid_parameter', {
      parameter: 'subjectUrl',
      message: error instanceof Error ? error.message : 'Invalid subjectUrl',
    });
  }

  const row = await env.DB.prepare(
    `SELECT am.subject_url, am.author_did, am.tagline, am.category, am.docs_url, am.ue_versions_json,
            am.platforms_json, am.hide_support_links, am.support_links_json,
            am.social_image_url, am.social_graphic_color, am.social_graphic_pattern,
            am.chip_icon, am.chip_color, am.updated_at
     FROM author_meta am
     JOIN accounts a ON a.did = am.author_did
     WHERE am.subject_url = ? AND a.status = 'active'`,
  )
    .bind(subjectUrl)
    .first<RawAuthorMetaRow>();

  if (!row) {
    return json({ ok: true, authorMeta: null }, { headers: NO_STORE });
  }

  const ueVersions = parseStringArray(row.ue_versions_json);
  const platforms = parseStringArray(row.platforms_json);
  const supportLinks = parseSupportLinks(row.support_links_json);
  const authorMeta: AuthorMetaResponseEntry = {
    subjectUrl: row.subject_url,
    authorDid: row.author_did,
    ...(row.tagline !== null ? { tagline: row.tagline } : {}),
    ...(row.category !== null ? { category: row.category } : {}),
    ...(row.docs_url !== null ? { docsUrl: row.docs_url } : {}),
    ...(ueVersions !== undefined ? { ueVersions } : {}),
    ...(platforms !== undefined ? { platforms } : {}),
    ...(row.hide_support_links === 1 ? { hideSupportLinks: true } : {}),
    ...(supportLinks !== undefined ? { supportLinks } : {}),
    ...(row.social_image_url !== null ? { socialImageUrl: row.social_image_url } : {}),
    ...(row.social_graphic_color !== null ? { socialGraphicColor: row.social_graphic_color } : {}),
    ...(row.social_graphic_pattern !== null ? { socialGraphicPattern: row.social_graphic_pattern } : {}),
    ...(row.chip_icon !== null ? { chipIcon: row.chip_icon } : {}),
    ...(row.chip_color !== null ? { chipColor: row.chip_color } : {}),
    updatedAt: row.updated_at,
  };

  return json({ ok: true, authorMeta }, { headers: NO_STORE });
}

async function handlePutAuthorMeta(
  request: Request,
  env: AuthEnv,
  outbound?: Outbound,
): Promise<Response> {
  const session = await resolveSessionFromRequest(request, env.DB, env.SESSION_SECRET, {
    allowSuspended: true,
  });
  if (!session) {
    return apiError(401, 'unauthenticated', { message: 'Authentication required' });
  }

  const subject = await loadSubject(env.DB, session.did);
  if (!subject) {
    return apiError(401, 'unauthenticated', { message: 'Authentication required' });
  }
  if (subject.status === 'suspended') {
    return apiError(403, 'account_suspended', { message: 'This account is suspended.' });
  }

  const rawBody = await readBody(request, MAX_AUTHOR_META_BODY_BYTES);
  if (rawBody === null) {
    return apiError(413, 'too_large', { message: 'Author metadata payload exceeds 16 KB limit' });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return apiError(400, 'invalid_json', { message: 'Body must be valid JSON' });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return apiError(400, 'invalid_json', { message: 'Body must be a JSON object' });
  }

  const inputObj = parsed as Record<string, unknown>;
  const rawSubjectUrl = typeof inputObj.subjectUrl === 'string' ? inputObj.subjectUrl : '';

  let subjectUrl: string;
  try {
    subjectUrl = normalizeSubjectUrl(rawSubjectUrl);
  } catch (error) {
    return apiError(400, 'invalid_parameter', {
      parameter: 'subjectUrl',
      message: error instanceof Error ? error.message : 'Invalid subjectUrl',
    });
  }

  const updatedAt = new Date().toISOString();
  const collection = LEXICON_NSIDS.authorMeta;
  const payload = {
    ...inputObj,
    $type: inputObj.$type ?? collection,
    subjectUrl,
    updatedAt,
  };

  const validation = validateRecord('authorMeta', payload);
  if (!validation.ok) {
    return json(
      { error: 'validation_error', issues: validation.errors },
      { status: 400, headers: NO_STORE },
    );
  }
  const authorMeta = validation.value;

  const resource = await env.DB.prepare(
    `SELECT id, record_json ->> '$.githubOwner' AS github_owner
     FROM resources
     WHERE subject_url = ?`,
  )
    .bind(subjectUrl)
    .first<RawResourceRow>();

  if (!resource) {
    return apiError(404, 'not_found', { message: 'Listing not found' });
  }

  const maintainers = await loadItemMaintainers(env.DB, resource.id);
  const hasExplicitMaintainer = maintainers.some(
    (entry) => entry.did === session.did && entry.acceptedAt !== null,
  );
  const githubLogin = subject.githubLink?.githubLogin?.trim().toLowerCase() ?? '';
  const githubOwner = resource.github_owner?.trim().toLowerCase() ?? '';

  if (!hasExplicitMaintainer && githubLogin && githubOwner && githubLogin === githubOwner) {
    maintainers.push({
      did: session.did,
      role: 'owner',
      acceptedAt: updatedAt,
    });
  }

  const decision = evaluatePermission(subject, 'maintainer:edit_item', {
    itemId: resource.id,
    maintainers,
  });
  if (!decision.allowed) {
    return apiError(403, 'forbidden', {
      message: 'Account is not permitted to edit metadata for this listing',
    });
  }

  const siteEnv = env.SITE_ENV as SiteEnvironment | undefined;
  const clientId = `${siteAddress(siteEnv).origin}${CLIENT_METADATA_ROUTE}`;
  const rkey = deriveAuthorMetaRkey(resource.id);

  let pdsResult: { uri: string; cid: string };
  try {
    pdsResult = await putPdsRecord({
      session,
      db: env.DB,
      clientPrivateJwkJson: env.ATPROTO_OAUTH_JWK,
      clientId,
      siteEnv,
      collection,
      rkey,
      record: authorMeta,
      outbound,
    });
  } catch (error) {
    if (error instanceof PdsClientError || error instanceof OAuthFlowError) {
      return apiError(error.status, error.code, { message: error.message });
    }
    throw error;
  }

  await env.DB.prepare(
    `INSERT INTO author_meta (
       subject_url, author_did, tagline, category, docs_url, ue_versions_json,
       platforms_json, hide_support_links, support_links_json,
       social_image_url, social_graphic_color, social_graphic_pattern,
       chip_icon, chip_color, updated_at
     )
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(subject_url) DO UPDATE SET
       author_did = excluded.author_did,
       tagline = excluded.tagline,
       category = excluded.category,
       docs_url = excluded.docs_url,
       ue_versions_json = excluded.ue_versions_json,
       platforms_json = excluded.platforms_json,
       hide_support_links = excluded.hide_support_links,
       support_links_json = excluded.support_links_json,
       social_image_url = excluded.social_image_url,
       social_graphic_color = excluded.social_graphic_color,
       social_graphic_pattern = excluded.social_graphic_pattern,
       chip_icon = excluded.chip_icon,
       chip_color = excluded.chip_color,
       updated_at = excluded.updated_at`,
  )
    .bind(
      subjectUrl,
      session.did,
      authorMeta.tagline ?? null,
      authorMeta.category ?? null,
      authorMeta.docsUrl ?? null,
      authorMeta.ueVersions ? JSON.stringify(authorMeta.ueVersions) : null,
      authorMeta.platforms ? JSON.stringify(authorMeta.platforms) : null,
      authorMeta.hideSupportLinks ? 1 : 0,
      authorMeta.supportLinks ? JSON.stringify(authorMeta.supportLinks) : null,
      authorMeta.socialImageUrl ?? null,
      authorMeta.socialGraphicColor ?? null,
      authorMeta.socialGraphicPattern ?? null,
      authorMeta.chipIcon ?? null,
      authorMeta.chipColor ?? null,
      updatedAt,
    )
    .run();

  return json(
    {
      ok: true,
      atUri: pdsResult.uri,
      authorMeta,
    },
    { headers: NO_STORE },
  );
}

/**
 * Handles `GET /api/author-meta?subjectUrl=...` and `PUT /api/author-meta`.
 */
export async function handleAuthorMetaRoute(
  request: Request,
  env: AuthEnv,
  outbound?: Outbound,
): Promise<Response> {
  if (isReadMethod(request)) {
    return handleGetAuthorMeta(request, env);
  }
  if (request.method === 'PUT') {
    return handlePutAuthorMeta(request, env, outbound);
  }
  const response = apiError(405, 'method_not_allowed');
  response.headers.set('allow', 'GET, HEAD, PUT');
  return response;
}
