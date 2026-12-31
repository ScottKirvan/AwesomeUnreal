import { apiError, isReadMethod } from '../http.js';
import { readSessionCookie } from './session.js';

/**
 * Refuses a write that carries the session cookie unless it comes from this site and, when it has
 * a body, sends JSON. SameSite=Lax still sends the cookie from sibling subdomains, and a browser
 * sends other content types cross-origin without a preflight. Writes without the cookie (API keys,
 * MCP clients) carry no ambient authority, so they're left to the route.
 */
export function refuseCrossSiteWrite(
  request: Request,
  options: { acceptsRawBody?: boolean } = {},
): Response | null {
  if (isReadMethod(request) || request.method === 'OPTIONS') return null;
  if (!readSessionCookie(request)) return null;

  if (request.headers.get('origin') !== new URL(request.url).origin) {
    return apiError(403, 'cross_origin', { message: 'Send changes from the site itself.' });
  }
  if (request.body !== null && !options.acceptsRawBody) {
    const mediaType = (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (mediaType !== 'application/json') {
      return apiError(415, 'unsupported_media_type', { message: 'Send application/json.' });
    }
  }
  return null;
}
