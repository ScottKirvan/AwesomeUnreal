import { siteAddress } from '../../site-address.mjs';
import { MCP_PATH } from '../../app/src/lib/generators.js';
import { JSON_CONTENT_TYPE } from './http.js';
import { callTool, isToolName, TOOLS } from './mcpTools.js';

// Streamable HTTP, MCP 2026-07-28, stateless: no sessions, no GET stream, one JSON
// response per POST. Clients of the handshake revisions (2025-11-25, 2025-06-18) get the
// initialize handshake those revisions define, also without sessions.
export const MCP_ROUTE = `/${MCP_PATH}`;
export const MODERN_PROTOCOL_VERSION = '2026-07-28';
export const LEGACY_PROTOCOL_VERSIONS: readonly string[] = ['2025-11-25', '2025-06-18'];
export const SUPPORTED_PROTOCOL_VERSIONS: readonly string[] = [MODERN_PROTOCOL_VERSION, ...LEGACY_PROTOCOL_VERSIONS];

const MAX_BODY_BYTES = 64 * 1024;
const LIST_TTL_MS = 60 * 60 * 1000;
const PROTOCOL_VERSION_KEY = 'io.modelcontextprotocol/protocolVersion';
const CLIENT_CAPABILITIES_KEY = 'io.modelcontextprotocol/clientCapabilities';
const SERVER_INFO_KEY = 'io.modelcontextprotocol/serverInfo';

const { origin: SITE_ORIGIN } = siteAddress();

// The version of the tool interface, raised when a tool's input or output changes.
const SERVER_INFO = { name: 'awesome-unreal', title: 'Awesome Unreal', version: '1', websiteUrl: siteAddress().appUrl };
const INSTRUCTIONS =
  'Read-only catalog of open-source Unreal Engine plugins, tools and resources. Call list_filter_values for valid ' +
  'filter values, search_catalog to find resources, and get_resource for one full record.';
const CAPABILITIES = { tools: {} };

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const HEADER_MISMATCH = -32020;
const UNSUPPORTED_PROTOCOL_VERSION = -32022;

type Id = string | number;
type Params = Record<string, unknown>;

type Message =
  | { kind: 'request'; id: Id; method: string; params: Params }
  | { kind: 'notification'; method: string }
  | { kind: 'response' };

interface Call {
  request: Request;
  env: Env;
  ctx: ExecutionContext;
  cache: Cache;
}

function reply(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': JSON_CONTENT_TYPE, 'cache-control': 'no-store', ...headers },
  });
}

function error(id: Id | undefined, code: number, message: string, status: number, data?: unknown): Response {
  return reply({ jsonrpc: '2.0', ...(id === undefined ? {} : { id }), error: { code, message, ...(data === undefined ? {} : { data }) } }, status);
}

const accepted = () => new Response(null, { status: 202 });

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function mediaType(value: string): string {
  return value.split(';')[0].trim().toLowerCase();
}

function acceptsJson(accept: string | null): boolean {
  if (accept === null) return true;
  return accept.split(',').some((range) => ['application/json', 'application/*', '*/*'].includes(mediaType(range)));
}

async function readBody(request: Request): Promise<string | null> {
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) return null;
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

function toMessage(value: unknown): Message | string {
  if (Array.isArray(value)) return 'batches are not supported';
  if (!isObject(value) || value.jsonrpc !== '2.0') return 'not a JSON-RPC 2.0 message';
  const hasId = 'id' in value;
  if (hasId && typeof value.id !== 'string' && typeof value.id !== 'number') return 'id must be a string or a number';
  if ('method' in value) {
    if (typeof value.method !== 'string') return 'method must be a string';
    if ('params' in value && !isObject(value.params)) return 'params must be an object';
    const params = (value.params ?? {}) as Params;
    return hasId ? { kind: 'request', id: value.id as Id, method: value.method, params } : { kind: 'notification', method: value.method };
  }
  if (hasId && ('result' in value) !== ('error' in value)) return { kind: 'response' };
  return 'not a request, notification or response';
}

// Streamable HTTP §Value Encoding: =?base64?…?= carries a UTF-8 value in Base64.
function decodeHeaderValue(value: string): string | null {
  const encoded = /^=\?base64\?([A-Za-z0-9+/]*={0,2})\?=$/.exec(value);
  if (!encoded) return value.startsWith('=?base64?') ? null : value;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(encoded[1]), (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

async function toolsCall(id: Id, params: Params, call: Call, decorate: (result: Params) => Params): Promise<Response> {
  const { name, arguments: args = {} } = params;
  if (!isToolName(name)) return error(id, INVALID_PARAMS, `Unknown tool: ${String(name)}`, 200);
  if (!isObject(args)) return error(id, INVALID_PARAMS, 'arguments must be an object', 200);

  const key = `mcp:${call.request.headers.get('cf-connecting-ip') ?? 'unknown'}`;
  const outcome = (await call.env.MCP_RATE_LIMITER.limit({ key })).success
    ? await callTool(name, args, { db: call.env.DB, ctx: call.ctx, cache: call.cache, origin: new URL(call.request.url).origin }).catch(
        (cause: unknown) => {
          console.error(cause);
          return { isError: true, text: 'The catalog could not be read; try again later.' };
        },
      )
    : { isError: true, text: 'Rate limit exceeded for this client. Retry after a minute.' };
  return reply({ jsonrpc: '2.0', id, result: decorate({ content: [{ type: 'text', text: outcome.text }], isError: outcome.isError }) });
}

function initialize(id: Id, params: Params): Response {
  const requested = params.protocolVersion;
  if (typeof requested !== 'string') return error(id, INVALID_PARAMS, 'protocolVersion must be a string', 200);
  const protocolVersion = LEGACY_PROTOCOL_VERSIONS.includes(requested) ? requested : LEGACY_PROTOCOL_VERSIONS[0];
  return reply({ jsonrpc: '2.0', id, result: { protocolVersion, capabilities: CAPABILITIES, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS } });
}

// The handshake revisions: JSON-RPC errors travel in 200 responses.
async function legacy(message: Message, call: Call): Promise<Response> {
  if (message.kind !== 'request') return accepted();
  const { id, method, params } = message;
  const plain = (result: Params) => result;
  switch (method) {
    case 'ping':
      return reply({ jsonrpc: '2.0', id, result: {} });
    case 'tools/list':
      return reply({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    case 'tools/call':
      return toolsCall(id, params, call, plain);
    default:
      return error(id, METHOD_NOT_FOUND, `Method not found: ${method}`, 200);
  }
}

function unsupportedVersion(id: Id | undefined, requested: string): Response {
  return error(id, UNSUPPORTED_PROTOCOL_VERSION, 'Unsupported protocol version', 400, { supported: SUPPORTED_PROTOCOL_VERSIONS, requested });
}

const complete = (result: Params): Params => ({ resultType: 'complete', ...result, _meta: { [SERVER_INFO_KEY]: SERVER_INFO } });
const cacheable = (result: Params): Params => complete({ ...result, ttlMs: LIST_TTL_MS, cacheScope: 'public' });

// 2026-07-28: every request carries its version and capabilities in _meta, mirrored in headers.
async function modern(message: Message, header: string | null, call: Call): Promise<Response> {
  if (message.kind === 'response') return error(undefined, INVALID_REQUEST, 'clients must not send JSON-RPC responses', 400);
  if (message.kind === 'notification') return accepted();
  const { id, method, params } = message;
  const headers = call.request.headers;

  if (header === null) return error(id, HEADER_MISMATCH, 'Header mismatch: MCP-Protocol-Version header is required', 400);
  if (!SUPPORTED_PROTOCOL_VERSIONS.includes(header)) return unsupportedVersion(id, header);
  const methodHeader = headers.get('mcp-method');
  if (methodHeader !== method) {
    return error(id, HEADER_MISMATCH, `Header mismatch: Mcp-Method header ${methodHeader === null ? 'is missing' : `'${methodHeader}' does not match body value '${method}'`}`, 400);
  }
  const meta = params._meta;
  if (!isObject(meta) || typeof meta[PROTOCOL_VERSION_KEY] !== 'string' || !isObject(meta[CLIENT_CAPABILITIES_KEY])) {
    return error(id, INVALID_PARAMS, `_meta must carry ${PROTOCOL_VERSION_KEY} and ${CLIENT_CAPABILITIES_KEY}`, 400);
  }
  if (meta[PROTOCOL_VERSION_KEY] !== header) {
    return error(id, HEADER_MISMATCH, `Header mismatch: MCP-Protocol-Version header value '${header}' does not match body value '${String(meta[PROTOCOL_VERSION_KEY])}'`, 400);
  }
  if (header !== MODERN_PROTOCOL_VERSION) return legacy(message, call);

  switch (method) {
    case 'server/discover':
      return reply({
        jsonrpc: '2.0',
        id,
        result: cacheable({ supportedVersions: SUPPORTED_PROTOCOL_VERSIONS, capabilities: CAPABILITIES, instructions: INSTRUCTIONS }),
      });
    case 'tools/list':
      if (params.cursor !== undefined) return error(id, INVALID_PARAMS, 'Invalid cursor: the tool list has one page', 200);
      return reply({ jsonrpc: '2.0', id, result: cacheable({ tools: TOOLS }) });
    case 'tools/call': {
      const nameHeader = headers.get('mcp-name');
      const name = nameHeader === null ? null : decodeHeaderValue(nameHeader);
      if (name !== params.name) {
        return error(id, HEADER_MISMATCH, `Header mismatch: Mcp-Name header ${name === null ? 'is missing or malformed' : `'${name}' does not match body value '${String(params.name)}'`}`, 400);
      }
      return toolsCall(id, params, call, complete);
    }
    default:
      return error(id, METHOD_NOT_FOUND, `Method not found: ${method}`, 404);
  }
}

export async function mcp(request: Request, env: Env, ctx: ExecutionContext, cache: Cache): Promise<Response> {
  // DNS rebinding: a browser page may only reach this endpoint from the site itself.
  const origin = request.headers.get('origin');
  if (origin !== null && origin !== SITE_ORIGIN) return error(undefined, INVALID_REQUEST, 'Forbidden: Origin not allowed', 403);
  if (request.method !== 'POST') {
    const response = error(undefined, INVALID_REQUEST, 'Method not allowed: this endpoint takes POST only', 405);
    response.headers.set('allow', 'POST');
    return response;
  }
  if (mediaType(request.headers.get('content-type') ?? '') !== 'application/json') {
    return error(undefined, INVALID_REQUEST, 'Content-Type must be application/json', 415);
  }
  if (!acceptsJson(request.headers.get('accept'))) return error(undefined, INVALID_REQUEST, 'Accept must allow application/json', 406);

  const text = await readBody(request);
  if (text === null) return error(undefined, INVALID_REQUEST, `Request body is over ${MAX_BODY_BYTES} bytes`, 413);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return error(undefined, PARSE_ERROR, 'Parse error', 400);
  }
  const message = toMessage(parsed);
  if (typeof message === 'string') return error(undefined, INVALID_REQUEST, `Invalid request: ${message}`, 400);

  const call = { request, env, ctx, cache };
  const header = request.headers.get('mcp-protocol-version');
  const metaVersion = message.kind === 'request' && isObject(message.params._meta) ? message.params._meta[PROTOCOL_VERSION_KEY] : undefined;
  const id = message.kind === 'request' ? message.id : undefined;

  // Versioning §Backward Compatibility: per-request _meta selects this revision, and an
  // initialize request selects the handshake.
  if (metaVersion !== undefined || header === MODERN_PROTOCOL_VERSION) return modern(message, header, call);
  if (message.kind === 'request' && message.method === 'initialize' && (header === null || LEGACY_PROTOCOL_VERSIONS.includes(header))) {
    return initialize(message.id, message.params);
  }
  // 2025-03-26 clients send no header; that revision allowed batches, which aren't served.
  if (header === null) return error(id, HEADER_MISMATCH, 'Header mismatch: MCP-Protocol-Version header is required', 400);
  if (LEGACY_PROTOCOL_VERSIONS.includes(header)) return legacy(message, call);
  return unsupportedVersion(id, header);
}
