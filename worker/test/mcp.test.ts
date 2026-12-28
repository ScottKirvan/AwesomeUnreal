import { describe, expect, it, vi } from 'vitest';
import { siteAddress } from '../../site-address.mjs';
import { handle } from '../src/index.js';
import { LEGACY_PROTOCOL_VERSIONS, MCP_ROUTE, MODERN_PROTOCOL_VERSION, SUPPORTED_PROTOCOL_VERSIONS } from '../src/mcp.js';

const URL_ = `http://localhost${MCP_ROUTE}`;
const LATEST_LEGACY = '2025-11-25';
const TOOL_NAMES = ['search_catalog', 'get_resource', 'list_filter_values'];

class MemoryCache {
  readonly entries = new Map<string, Response>();
  match = vi.fn(async (key: Request) => this.entries.get(key.url)?.clone());
  put = vi.fn(async (key: Request, response: Response) => {
    this.entries.set(key.url, response.clone());
  });
}

function context(): ExecutionContext {
  return { waitUntil: () => {}, passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext;
}

const untouchedDb = new Proxy({}, {
  get: () => {
    throw new Error('the database was used');
  },
}) as D1Database;

// A D1 stand-in that answers every query with no rows and records the SQL it was given.
function emptyDb() {
  const statements: string[] = [];
  const writes = vi.fn();
  const statement = (sql: string) => {
    const s = {
      bind: () => s,
      raw: async () => [],
      first: async () => null,
      all: async () => ({ results: [] }),
      run: writes,
    };
    statements.push(sql);
    return s;
  };
  const db = {
    prepare: statement,
    batch: async (list: unknown[]) => list.map(() => ({ results: [] })),
    exec: writes,
  } as unknown as D1Database;
  return { db, statements, writes };
}

function limiter(success = true) {
  return { limit: vi.fn(async (_options: { key: string }) => ({ success })) } as unknown as RateLimit & {
    limit: ReturnType<typeof vi.fn>;
  };
}

function envWith({ db = untouchedDb, rateLimiter = limiter() }: { db?: D1Database; rateLimiter?: RateLimit } = {}) {
  const assets = vi.fn(async () => new Response('from assets'));
  const env = { ASSETS: { fetch: assets } as unknown as Fetcher, DB: db, BUCKET: {} as R2Bucket, MCP_RATE_LIMITER: rateLimiter, SUBMISSION_RATE_LIMITER: {} as RateLimit, OAUTH_RATE_LIMITER: {} as RateLimit, PREVIEW_RATE_LIMITER: {} as RateLimit, TURNSTILE_SITE_KEY: '1x00000000000000000000AA' as Env['TURNSTILE_SITE_KEY'], ACCESS_TEAM_DOMAIN: '' as Env['ACCESS_TEAM_DOMAIN'], ACCESS_AUD: '' as Env['ACCESS_AUD'], SITE_ENV: 'production' } satisfies Env;
  return { env, assets };
}

function call(request: Request, env = envWith().env): Promise<Response> {
  return handle(request, env, context(), new MemoryCache() as unknown as Cache);
}

const JSON_HEADERS = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };

function post(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(URL_, {
    method: 'POST',
    headers: { ...JSON_HEADERS, ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

function legacy(method: string, params: unknown = {}, headers: Record<string, string> = {}, id: number | string = 1): Request {
  return post({ jsonrpc: '2.0', id, method, params }, { 'mcp-protocol-version': LATEST_LEGACY, ...headers });
}

const META = {
  'io.modelcontextprotocol/protocolVersion': MODERN_PROTOCOL_VERSION,
  'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' },
  'io.modelcontextprotocol/clientCapabilities': {},
};

function modern(method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}): Request {
  const name: Record<string, string> = typeof params.name === 'string' ? { 'mcp-name': params.name } : {};
  return post(
    { jsonrpc: '2.0', id: 7, method, params: { ...params, _meta: META } },
    { 'mcp-protocol-version': MODERN_PROTOCOL_VERSION, 'mcp-method': method, ...name, ...headers },
  );
}

interface RpcBody {
  jsonrpc: string;
  id?: string | number;
  result?: Record<string, unknown> & { content?: Array<{ type: string; text: string }>; isError?: boolean };
  error?: { code: number; message: string; data?: Record<string, unknown> };
}

async function rpc(response: Response): Promise<RpcBody> {
  expect(response.headers.get('content-type')).toMatch(/^application\/json/);
  const body = (await response.json()) as RpcBody;
  expect(body.jsonrpc).toBe('2.0');
  return body;
}

async function toolText(response: Response): Promise<{ isError: boolean; text: string }> {
  const { result } = await rpc(response);
  expect(result?.content).toHaveLength(1);
  return { isError: result?.isError === true, text: result?.content?.[0].text ?? '' };
}

describe('the MCP endpoint over HTTP', () => {
  it.each(['GET', 'DELETE', 'PUT', 'PATCH', 'HEAD', 'OPTIONS'])(
    'given %s, then 405 with Allow: POST, without the database or assets',
    async (method) => {
      const { env, assets } = envWith();
      const response = await call(new Request(URL_, { method, headers: { accept: 'text/event-stream' } }), env);

      expect(response.status).toBe(405);
      expect(response.headers.get('allow')).toBe('POST');
      expect(assets).not.toHaveBeenCalled();
    },
  );

  it('given an Origin header that is not the site, then 403 before anything else', async () => {
    for (const request of [
      legacy('tools/list', {}, { origin: 'https://evil.example' }),
      new Request(URL_, { headers: { origin: 'http://localhost:8787' } }),
      legacy('tools/list', {}, { origin: 'null' }),
    ]) {
      const response = await call(request);
      expect(response.status).toBe(403);
      const body = await rpc(response);
      expect(body.id).toBeUndefined();
      expect(body.error?.code).toBe(-32600);
    }
  });

  it("given the site's own Origin, then the request is served", async () => {
    const response = await call(legacy('tools/list', {}, { origin: siteAddress().origin }));
    expect(response.status).toBe(200);
  });

  it('given a body that is not JSON by its content type, then 415', async () => {
    const response = await call(post('{}', { 'content-type': 'text/plain' }));
    expect(response.status).toBe(415);
  });

  it('given an Accept header that rules out JSON, then 406', async () => {
    const response = await call(legacy('tools/list', {}, { accept: 'text/event-stream' }));
    expect(response.status).toBe(406);
  });

  it('given a body over the size limit, then 413 without reading it as JSON-RPC', async () => {
    const response = await call(legacy('tools/list', { padding: 'x'.repeat(70_000) }));
    expect(response.status).toBe(413);
  });

  it('given a body that is not JSON, then 400 with a parse error', async () => {
    const response = await call(post('{"jsonrpc":', { 'mcp-protocol-version': LATEST_LEGACY }));
    expect(response.status).toBe(400);
    expect((await rpc(response)).error?.code).toBe(-32700);
  });

  it.each([
    ['a batch', [{ jsonrpc: '2.0', id: 1, method: 'tools/list' }]],
    ['a JSON-RPC 1.0 message', { id: 1, method: 'tools/list' }],
    ['a null id', { jsonrpc: '2.0', id: null, method: 'tools/list' }],
    ['a method that is not a string', { jsonrpc: '2.0', id: 1, method: 3 }],
    ['params that are not an object', { jsonrpc: '2.0', id: 1, method: 'tools/list', params: [1] }],
  ])('given %s, then 400 with an invalid request error', async (_label, body) => {
    const response = await call(post(body, { 'mcp-protocol-version': LATEST_LEGACY }));
    expect(response.status).toBe(400);
    expect((await rpc(response)).error?.code).toBe(-32600);
  });
});

describe('protocol version negotiation', () => {
  it('then the server supports the current revision and the handshake revisions it can serve', () => {
    expect(MODERN_PROTOCOL_VERSION).toBe('2026-07-28');
    expect(SUPPORTED_PROTOCOL_VERSIONS).toEqual(['2026-07-28', '2025-11-25', '2025-06-18']);
    expect(LEGACY_PROTOCOL_VERSIONS).toEqual(['2025-11-25', '2025-06-18']);
  });

  it('given an MCP-Protocol-Version the server does not support, then 400 and UnsupportedProtocolVersionError listing the supported versions', async () => {
    const response = await call(legacy('tools/list', {}, { 'mcp-protocol-version': '1900-01-01' }));

    expect(response.status).toBe(400);
    const body = await rpc(response);
    expect(body.id).toBe(1);
    expect(body.error).toMatchObject({
      code: -32022,
      data: { supported: SUPPORTED_PROTOCOL_VERSIONS, requested: '1900-01-01' },
    });
  });

  it('given a request other than initialize without MCP-Protocol-Version, then 400 HeaderMismatch, since 2025-03-26 is not served', async () => {
    const response = await call(post({ jsonrpc: '2.0', id: 1, method: 'tools/list' }));

    expect(response.status).toBe(400);
    expect((await rpc(response)).error?.code).toBe(-32020);
  });
});

describe('handshake (2025-11-25 and 2025-06-18) clients', () => {
  it.each(LEGACY_PROTOCOL_VERSIONS)('given initialize for %s, then the same version, the tools capability and no session', async (version) => {
    const response = await call(
      post({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: version, capabilities: {}, clientInfo: { name: 't', version: '1' } } }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('mcp-session-id')).toBeNull();
    const { id, result } = await rpc(response);
    expect(id).toBe(0);
    expect(result).toMatchObject({
      protocolVersion: version,
      capabilities: { tools: {} },
      serverInfo: { name: 'awesome-unreal', version: expect.any(String) },
      instructions: expect.stringContaining('search_catalog'),
    });
  });

  it.each(['2025-03-26', '2024-11-05', '1.0'])('given initialize for %s, then the latest handshake version the server supports', async (version) => {
    const response = await call(
      post({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: version, capabilities: {}, clientInfo: { name: 't', version: '1' } } }),
    );

    expect((await rpc(response)).result?.protocolVersion).toBe(LATEST_LEGACY);
  });

  it('given initialize without a protocol version, then an invalid params error', async () => {
    const response = await call(post({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { capabilities: {} } }));
    expect((await rpc(response)).error?.code).toBe(-32602);
  });

  it('given the initialized notification, then 202 with no body', async () => {
    const response = await call(
      post({ jsonrpc: '2.0', method: 'notifications/initialized' }, { 'mcp-protocol-version': LATEST_LEGACY }),
    );

    expect(response.status).toBe(202);
    expect(await response.text()).toBe('');
  });

  it('given a JSON-RPC response from the client, then 202 with no body', async () => {
    const response = await call(post({ jsonrpc: '2.0', id: 5, result: {} }, { 'mcp-protocol-version': LATEST_LEGACY }));
    expect(response.status).toBe(202);
  });

  it('given ping, then an empty result', async () => {
    const { result } = await rpc(await call(legacy('ping')));
    expect(result).toEqual({});
  });

  it('given a session id from an earlier server, then it is ignored and none is minted', async () => {
    const response = await call(legacy('tools/list', {}, { 'mcp-session-id': 'abc', 'last-event-id': '3' }));

    expect(response.status).toBe(200);
    expect(response.headers.get('mcp-session-id')).toBeNull();
  });

  it('given tools/list, then the three read-only tools, each with a description and an object input schema', async () => {
    const { result } = await rpc(await call(legacy('tools/list')));
    const tools = result?.tools as Array<{ name: string; description: string; inputSchema: { type: string }; annotations: Record<string, boolean> }>;

    expect(tools.map((t) => t.name)).toEqual(TOOL_NAMES);
    for (const tool of tools) {
      expect(tool.description.length).toBeGreaterThan(40);
      expect(tool.inputSchema.type).toBe('object');
      expect(tool.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });
    }
    expect(result).not.toHaveProperty('resultType');
  });

  it('given a method the server does not offer, then a method-not-found error', async () => {
    for (const method of ['resources/list', 'prompts/list', 'server/discover', 'tools/delete']) {
      const body = await rpc(await call(legacy(method)));
      expect(body.error?.code, method).toBe(-32601);
    }
  });
});

describe('2026-07-28 clients (per-request metadata)', () => {
  it('given server/discover, then the supported versions, the tools capability, caching hints and serverInfo', async () => {
    const response = await call(modern('server/discover'));

    expect(response.status).toBe(200);
    const { id, result } = await rpc(response);
    expect(id).toBe(7);
    expect(result).toMatchObject({
      resultType: 'complete',
      supportedVersions: SUPPORTED_PROTOCOL_VERSIONS,
      capabilities: { tools: {} },
      cacheScope: 'public',
      _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'awesome-unreal' } },
    });
    expect(result?.ttlMs).toBeGreaterThanOrEqual(0);
  });

  it('given tools/list, then the same tools as a complete, cacheable result', async () => {
    const { result } = await rpc(await call(modern('tools/list')));

    expect(result).toMatchObject({ resultType: 'complete', cacheScope: 'public' });
    expect((result?.tools as Array<{ name: string }>).map((t) => t.name)).toEqual(TOOL_NAMES);
  });

  it('given tools/list with a cursor, then invalid params, since the list has one page', async () => {
    const response = await call(modern('tools/list', { cursor: 'x' }));
    expect((await rpc(response)).error?.code).toBe(-32602);
  });

  it.each([
    ['no Mcp-Method header', { 'mcp-method': '' }],
    ['an Mcp-Method header that differs from the body', { 'mcp-method': 'tools/call' }],
    ['an MCP-Protocol-Version header that differs from _meta', { 'mcp-protocol-version': '2025-11-25' }],
  ])('given %s, then 400 HeaderMismatch', async (_label, headers: Record<string, string>) => {
    const request = modern('tools/list', {}, headers);
    if (headers['mcp-method'] === '') request.headers.delete('mcp-method');
    const response = await call(request);

    expect(response.status).toBe(400);
    expect((await rpc(response)).error?.code).toBe(-32020);
  });

  it('given tools/call without Mcp-Name, or with one that differs from the tool name, then 400 HeaderMismatch', async () => {
    const missing = modern('tools/call', { name: 'list_filter_values', arguments: {} });
    missing.headers.delete('mcp-name');
    const different = modern('tools/call', { name: 'list_filter_values', arguments: {} }, { 'mcp-name': 'get_resource' });

    for (const request of [missing, different]) {
      const response = await call(request);
      expect(response.status).toBe(400);
      expect((await rpc(response)).error?.code).toBe(-32020);
    }
  });

  it('given an Mcp-Name in the Base64 sentinel form, then it is decoded before the comparison', async () => {
    const { db } = emptyDb();
    const encoded = `=?base64?${btoa('list_filter_values')}?=`;
    const response = await call(modern('tools/call', { name: 'list_filter_values', arguments: {} }, { 'mcp-name': encoded }), envWith({ db }).env);

    expect(response.status).toBe(200);
    expect((await toolText(response)).isError).toBe(false);
  });

  it.each([
    ['no _meta', undefined],
    ['no clientCapabilities', { 'io.modelcontextprotocol/protocolVersion': MODERN_PROTOCOL_VERSION }],
  ])('given %s, then 400 invalid params', async (_label, meta) => {
    const response = await call(
      post(
        { jsonrpc: '2.0', id: 1, method: 'tools/list', params: meta ? { _meta: meta } : {} },
        { 'mcp-protocol-version': MODERN_PROTOCOL_VERSION, 'mcp-method': 'tools/list' },
      ),
    );

    expect(response.status).toBe(400);
    expect((await rpc(response)).error?.code).toBe(-32602);
  });

  it('given a method the server does not offer, initialize included, then 404 and method not found', async () => {
    for (const method of ['initialize', 'ping', 'resources/list', 'subscriptions/listen']) {
      const response = await call(modern(method));
      expect(response.status, method).toBe(404);
      expect((await rpc(response)).error?.code).toBe(-32601);
    }
  });

  it('given a notification, then 202 with no body', async () => {
    const response = await call(
      post({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1 } }, { 'mcp-protocol-version': MODERN_PROTOCOL_VERSION }),
    );
    expect(response.status).toBe(202);
    expect(await response.text()).toBe('');
  });

  it('given a JSON-RPC response from the client, then 400, since clients must not send them', async () => {
    const response = await call(post({ jsonrpc: '2.0', id: 1, result: {} }, { 'mcp-protocol-version': MODERN_PROTOCOL_VERSION }));
    expect(response.status).toBe(400);
  });
});

describe('tools/call', () => {
  it('given an unknown tool, then an invalid params protocol error', async () => {
    const body = await rpc(await call(legacy('tools/call', { name: 'delete_resource', arguments: { id: 'x' } })));
    expect(body.error?.code).toBe(-32602);
    expect(body.error?.message).toContain('delete_resource');
  });

  it('given arguments that are not an object, then an invalid params protocol error', async () => {
    const body = await rpc(await call(legacy('tools/call', { name: 'search_catalog', arguments: 'q=voxel' })));
    expect(body.error?.code).toBe(-32602);
  });

  it.each([
    [{ limit: 1000 }, 'limit must be a whole number from 1 to 100'],
    [{ limit: 2.5 }, 'limit must be a whole number from 1 to 100'],
    [{ sort: 'random' }, 'sort must be one of'],
    [{ moduleType: ['plugin'] }, 'moduleType must be one of'],
    [{ q: 42 }, 'q must be a string'],
    [{ ue: '5.4' }, 'ue must be an array of strings'],
    [{ showArchived: 'yes' }, 'showArchived must be a boolean'],
    [{ categories: ['ai'] }, 'unknown argument: categories'],
    [{ q: 'x'.repeat(201) }, 'q is at most 200 characters'],
  ])('given search_catalog with %j, then a tool error naming the problem, without the database', async (args, message) => {
    const { isError, text } = await toolText(await call(legacy('tools/call', { name: 'search_catalog', arguments: args })));

    expect(isError).toBe(true);
    expect(text).toContain(message);
  });

  it.each([[{}], [{ id: '' }], [{ id: 'x'.repeat(201) }], [{ id: 3 }], [{ id: 'a', extra: 1 }]])(
    'given get_resource with %j, then a tool error, without the database',
    async (args) => {
      const { isError, text } = await toolText(await call(legacy('tools/call', { name: 'get_resource', arguments: args })));
      expect(isError).toBe(true);
      expect(text).toMatch(/id|unknown argument/);
    },
  );

  it('given list_filter_values with an argument, then a tool error', async () => {
    const { isError } = await toolText(await call(legacy('tools/call', { name: 'list_filter_values', arguments: { all: true } })));
    expect(isError).toBe(true);
  });

  it('given an id with no listing, then a tool error saying so', async () => {
    const { db } = emptyDb();
    const { isError, text } = await toolText(
      await call(legacy('tools/call', { name: 'get_resource', arguments: { id: 'no-such-id' } }), envWith({ db }).env),
    );

    expect(isError).toBe(true);
    expect(text).toContain('no-such-id');
  });

  it('given the rate limit is spent, then a tool error asking to retry later, without the database', async () => {
    const rateLimiter = limiter(false);
    const { isError, text } = await toolText(
      await call(legacy('tools/call', { name: 'search_catalog', arguments: {} }, { 'cf-connecting-ip': '203.0.113.9' }), envWith({ rateLimiter }).env),
    );

    expect(isError).toBe(true);
    expect(text).toMatch(/rate limit/i);
    expect(rateLimiter.limit).toHaveBeenCalledWith({ key: 'mcp:203.0.113.9' });
  });

  it('given tools/list or server/discover, then the rate limit is not spent', async () => {
    const rateLimiter = limiter();
    await call(legacy('tools/list'), envWith({ rateLimiter }).env);
    await call(modern('server/discover'), envWith({ rateLimiter }).env);
    expect(rateLimiter.limit).not.toHaveBeenCalled();
  });

  it('given every tool is called, then the database only ever sees SELECT statements and no writes', async () => {
    const { db, statements, writes } = emptyDb();
    const { env } = envWith({ db });
    const calls = [
      { name: 'search_catalog', arguments: { q: 'voxel', ue: ['5.4'], sort: 'stars', showArchived: true } },
      { name: 'search_catalog', arguments: {} },
      { name: 'get_resource', arguments: { id: 'res-1' } },
      { name: 'list_filter_values', arguments: {} },
    ];
    for (const params of calls) await call(legacy('tools/call', params), env);

    expect(statements.length).toBeGreaterThan(0);
    for (const sql of statements) expect(sql.trim()).toMatch(/^SELECT\b/i);
    expect(writes).not.toHaveBeenCalled();
  });
});
