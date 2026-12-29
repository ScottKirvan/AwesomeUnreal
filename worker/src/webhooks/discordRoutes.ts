import type { AuthEnv } from '../auth/routes.js';
import { resolveSessionFromRequest } from '../auth/session.js';
import { loadSubject } from '../auth/subject.js';
import { apiError, isReadMethod, json, readBody } from '../http.js';
import { evaluatePermission } from '../permissions.js';

export const API_DISCORD_WEBHOOKS_ROUTE = '/api/webhooks/discord';

const MAX_WEBHOOK_BODY_BYTES = 16 * 1024;
const MAX_WEBHOOKS_PER_USER = 10;
const DISCORD_WEBHOOK_HOSTS = new Set(['discord.com', 'discordapp.com']);
const DISCORD_WEBHOOK_PATH_PATTERN = /^\/api\/webhooks\/[0-9]+\/[A-Za-z0-9._-]+$/;

export interface MaskedDiscordWebhook {
  id: string;
  feedAtUri: string | null;
  maskedUrl: string;
  createdAt: string;
}

interface RawDiscordWebhookRow {
  id: string;
  feed_at_uri: string | null;
  webhook_url: string;
  created_at: string;
}

/**
 * Masks a Discord webhook URL so the webhook ID and token secret are never exposed.
 */
export function maskWebhookUrl(webhookUrl: string): string {
  try {
    const parsed = new URL(webhookUrl);
    const segments = parsed.pathname.split('/').filter(Boolean);
    const token = segments[3] ?? '';
    const suffix = token.length >= 4 ? token.slice(-4) : token;
    return `${parsed.origin}/api/webhooks/…${suffix}`;
  } catch {
    const suffix = webhookUrl.slice(-4);
    return `https://discord.com/api/webhooks/…${suffix}`;
  }
}

function validateDiscordWebhookUrl(rawUrl: unknown): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:') return null;
  if (!DISCORD_WEBHOOK_HOSTS.has(parsed.hostname.toLowerCase())) return null;
  if (parsed.username || parsed.password) return null;
  if (!DISCORD_WEBHOOK_PATH_PATTERN.test(parsed.pathname)) return null;

  return `${parsed.origin}${parsed.pathname}`;
}

async function handleGetDiscordWebhooks(request: Request, env: AuthEnv): Promise<Response> {
  const session = await resolveSessionFromRequest(request, env.DB, env.SESSION_SECRET, {
    allowSuspended: true,
  });
  if (!session) {
    return apiError(401, 'unauthenticated', { message: 'Authentication required' });
  }

  const subject = await loadSubject(env.DB, session.did);
  const decision = evaluatePermission(subject, 'webhook:manage');
  if (!decision.allowed) {
    return apiError(
      403,
      decision.reason === 'account_suspended' ? 'account_suspended' : 'forbidden',
      { message: 'Account is not permitted to manage Discord webhooks' },
    );
  }

  const { results } = await env.DB.prepare(
    `SELECT id, feed_at_uri, webhook_url, created_at
     FROM discord_webhooks
     WHERE author_did = ?
     ORDER BY created_at DESC`,
  )
    .bind(session.did)
    .all<RawDiscordWebhookRow>();

  const webhooks: MaskedDiscordWebhook[] = (results ?? []).map((row) => ({
    id: row.id,
    feedAtUri: row.feed_at_uri,
    maskedUrl: maskWebhookUrl(row.webhook_url),
    createdAt: row.created_at,
  }));

  return json({ ok: true, webhooks }, { headers: { 'cache-control': 'no-store' } });
}

async function handlePostDiscordWebhook(request: Request, env: AuthEnv): Promise<Response> {
  const session = await resolveSessionFromRequest(request, env.DB, env.SESSION_SECRET, {
    allowSuspended: true,
  });
  if (!session) {
    return apiError(401, 'unauthenticated', { message: 'Authentication required' });
  }

  const subject = await loadSubject(env.DB, session.did);
  const decision = evaluatePermission(subject, 'webhook:manage', { authorDid: session.did });
  if (!decision.allowed) {
    return apiError(
      403,
      decision.reason === 'account_suspended' ? 'account_suspended' : 'forbidden',
      { message: 'Account is not permitted to manage Discord webhooks' },
    );
  }

  const rawBody = await readBody(request, MAX_WEBHOOK_BODY_BYTES);
  if (rawBody === null) {
    return apiError(413, 'too_large', { message: 'Webhook payload exceeds 16 KB limit' });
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
  const webhookUrl = validateDiscordWebhookUrl(inputObj.webhookUrl);
  if (!webhookUrl) {
    return apiError(400, 'invalid_parameter', {
      message:
        'webhookUrl must be a valid https://discord.com/api/webhooks/<id>/<token> or https://discordapp.com/api/webhooks/<id>/<token> URL',
    });
  }

  let feedAtUri: string | null = null;
  if (inputObj.feedAtUri !== undefined && inputObj.feedAtUri !== null) {
    if (typeof inputObj.feedAtUri !== 'string') {
      return apiError(400, 'invalid_parameter', { message: 'feedAtUri must be a string' });
    }
    const trimmedFeedAtUri = inputObj.feedAtUri.trim();
    if (trimmedFeedAtUri.length > 0) {
      const feedRow = await env.DB.prepare(`SELECT at_uri FROM feeds WHERE at_uri = ?`)
        .bind(trimmedFeedAtUri)
        .first<{ at_uri: string }>();
      if (!feedRow) {
        return apiError(404, 'not_found', { message: 'Referenced saved feed not found' });
      }
      feedAtUri = feedRow.at_uri;
    }
  }

  const countRow = await env.DB.prepare(
    `SELECT COUNT(*) AS count FROM discord_webhooks WHERE author_did = ?`,
  )
    .bind(session.did)
    .first<{ count: number }>();

  if ((countRow?.count ?? 0) >= MAX_WEBHOOKS_PER_USER) {
    return apiError(400, 'limit_reached', {
      message: `Maximum of ${MAX_WEBHOOKS_PER_USER} Discord webhooks per account reached`,
    });
  }

  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();

  await env.DB.prepare(
    `INSERT INTO discord_webhooks (
       id, author_did, feed_at_uri, webhook_url, created_at
     ) VALUES (?, ?, ?, ?, ?)`,
  )
    .bind(id, session.did, feedAtUri, webhookUrl, createdAt)
    .run();

  return json(
    {
      ok: true,
      webhook: {
        id,
        feedAtUri,
        maskedUrl: maskWebhookUrl(webhookUrl),
        createdAt,
      },
    },
    { status: 201, headers: { 'cache-control': 'no-store' } },
  );
}

async function handleDeleteDiscordWebhook(request: Request, env: AuthEnv): Promise<Response> {
  const session = await resolveSessionFromRequest(request, env.DB, env.SESSION_SECRET, {
    allowSuspended: true,
  });
  if (!session) {
    return apiError(401, 'unauthenticated', { message: 'Authentication required' });
  }

  const url = new URL(request.url);
  const id = url.searchParams.get('id')?.trim() ?? '';
  if (!id) {
    return apiError(400, 'invalid_parameter', { message: 'id query parameter is required' });
  }

  const row = await env.DB.prepare(`SELECT id, author_did FROM discord_webhooks WHERE id = ?`)
    .bind(id)
    .first<{ id: string; author_did: string }>();

  if (!row) {
    return apiError(404, 'not_found', { message: 'Discord webhook not found' });
  }

  const subject = await loadSubject(env.DB, session.did);
  const staffDecision = evaluatePermission(subject, 'webhook:manage');
  if (!staffDecision.allowed) {
    return apiError(
      403,
      staffDecision.reason === 'account_suspended' ? 'account_suspended' : 'forbidden',
      { message: 'Not permitted to delete this Discord webhook' },
    );
  }
  const decision = evaluatePermission(subject, 'webhook:delete', { authorDid: row.author_did });
  if (!decision.allowed) {
    return apiError(
      403,
      decision.reason === 'account_suspended' ? 'account_suspended' : 'forbidden',
      { message: 'Not permitted to delete this Discord webhook' },
    );
  }

  await env.DB.prepare(`DELETE FROM discord_webhooks WHERE id = ?`).bind(id).run();

  return json({ ok: true }, { headers: { 'cache-control': 'no-store' } });
}

/**
 * Handles `GET /api/webhooks/discord`, `POST /api/webhooks/discord`, and `DELETE /api/webhooks/discord`.
 */
export async function handleDiscordWebhooksRoute(
  request: Request,
  env: AuthEnv,
): Promise<Response> {
  if (isReadMethod(request)) {
    return handleGetDiscordWebhooks(request, env);
  }
  if (request.method === 'POST') {
    return handlePostDiscordWebhook(request, env);
  }
  if (request.method === 'DELETE') {
    return handleDeleteDiscordWebhook(request, env);
  }
  const response = apiError(405, 'method_not_allowed');
  response.headers.set('allow', 'GET, HEAD, POST, DELETE');
  return response;
}
