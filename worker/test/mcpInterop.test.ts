import { rmSync } from 'node:fs';
import type { D1Database, R2Bucket } from '@cloudflare/workers-types';
import { Client as ModernClient, StreamableHTTPClientTransport as ModernTransport } from '@modelcontextprotocol/client';
import { Client as LegacyClient } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport as LegacyTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestHarness, type TestHarness } from 'wrangler';
import { siteAddress } from '../../site-address.mjs';
import type { CatalogResource } from '../../app/src/lib/types.js';
import { catalogRecords } from './catalogRecords.js';
import { loadIntoD1 } from './d1Target.js';
import { copyWorkerProject } from './workerProject.js';

const records = catalogRecords(240);
const visible = records.filter((r) => r.curation?.status !== 'rejected');
const { appUrl } = siteAddress();

interface ToolResult {
  content: Array<{ type: string; text?: string }>;
  isError?: boolean;
}

// The calls both SDK clients make; each SDK's Client has these two methods.
interface McpClient {
  listTools(): Promise<{ tools: Array<{ name: string; description?: string; inputSchema: { type: string } }> }>;
  callTool(params: { name: string; arguments?: Record<string, unknown> }): Promise<unknown>;
  close(): Promise<void>;
}

interface CompactResource {
  id: string;
  name: string;
  description: string | null;
  url: string;
  subjectUrl: string;
  categorySlug: string;
  categoryGroupSlug: string | null;
  license: string | null;
  moduleType: string;
  ueVersions: string[];
  githubStars: number;
  isArchived: boolean;
}

function text(result: unknown): string {
  const { content } = result as ToolResult;
  expect(content).toHaveLength(1);
  expect(content[0].type).toBe('text');
  return content[0].text ?? '';
}

describe('given the Worker in local workerd with 240 catalog records', () => {
  let root: string;
  let server: TestHarness;
  let mcpUrl: URL;

  async function api(path: string): Promise<string> {
    const response = await server.fetch(path);
    expect(response.status, path).toBe(200);
    return response.text();
  }

  beforeAll(async () => {
    const copy = copyWorkerProject('worker-mcp-');
    root = copy.root;
    server = createTestHarness({ root: copy.workerRoot, workers: [{ configPath: './wrangler.jsonc' }] });
    const { url } = await server.listen();
    mcpUrl = new URL('/mcp', url);

    const worker = server.getWorker<{ DB: D1Database; BUCKET: R2Bucket }>();
    await worker.applyD1Migrations('DB');
    const { DB: db } = await worker.getEnv();
    await loadIntoD1(db, records);
    await db
      .prepare(
        `INSERT INTO resource_images (id, resource_id, r2_key, alt_text, sort_order, width, height, content_type, bytes, uploaded_by, created_at)
         VALUES ('img-1', 'res-1', 'images/res-1/img-1.webp', 'Screenshot', 0, 640, 360, 'image/webp', 10, 'admin@example.com', '2026-12-20T00:00:00Z')`,
      )
      .run();
  });

  afterAll(async () => {
    await server?.close();
    rmSync(root, { recursive: true, force: true });
  });

  const clients: Array<[string, string, () => Promise<{ client: McpClient; version: () => string | undefined }>]> = [
    [
      '@modelcontextprotocol/sdk 1.32.3 (initialize handshake)',
      '2025-11-25',
      async () => {
        const client = new LegacyClient({ name: 'interop-test', version: '1' });
        const transport = new LegacyTransport(mcpUrl);
        await client.connect(transport);
        return { client: client as unknown as McpClient, version: () => transport.protocolVersion };
      },
    ],
    [
      '@modelcontextprotocol/client 2.6.0 pinned to 2026-07-28 (per-request metadata)',
      '2026-07-28',
      async () => {
        const client = new ModernClient({ name: 'interop-test', version: '1' }, { versionNegotiation: { mode: { pin: '2026-07-28' } } });
        await client.connect(new ModernTransport(mcpUrl));
        return { client: client as unknown as McpClient, version: () => client.getNegotiatedProtocolVersion() };
      },
    ],
    [
      '@modelcontextprotocol/client 2.6.0 negotiating automatically',
      '2026-07-28',
      async () => {
        const client = new ModernClient({ name: 'interop-test', version: '1' }, { versionNegotiation: { mode: 'auto' } });
        await client.connect(new ModernTransport(mcpUrl));
        return { client: client as unknown as McpClient, version: () => client.getNegotiatedProtocolVersion() };
      },
    ],
  ];

  describe.each(clients)('when %s connects to /mcp', (_label, expectedVersion, connect) => {
    let client: McpClient;
    let version: () => string | undefined;

    beforeAll(async () => {
      ({ client, version } = await connect());
    });

    afterAll(async () => {
      await client?.close();
    });

    it(`then it negotiates ${expectedVersion}`, () => {
      expect(version()).toBe(expectedVersion);
    });

    it('then it lists the three tools', async () => {
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name)).toEqual(['search_catalog', 'get_resource', 'list_filter_values']);
    });

    it('then search_catalog returns the same page as /api/catalog for the same query, compacted', async () => {
      const args = { q: 'voxel', ue: ['UE5', '5.4'], sort: 'stars', showArchived: true, limit: 100 };
      const body = JSON.parse(text(await client.callTool({ name: 'search_catalog', arguments: args }))) as {
        total: number; offset: number; limit: number; resources: CompactResource[];
      };
      const expected = JSON.parse(await api('/api/catalog?q=voxel&ue=UE5,5.4&sort=stars&showArchived=1&limit=100')) as {
        total: number; offset: number; limit: number; resources: CatalogResource[];
      };

      expect(body.resources.length).toBeGreaterThan(0);
      expect({ total: body.total, offset: body.offset, limit: body.limit }).toEqual({
        total: expected.total, offset: expected.offset, limit: expected.limit,
      });
      expect(body.resources.map((r) => r.id)).toEqual(expected.resources.map((r) => r.id));
      expected.resources.forEach((full, i) => {
        const compact = body.resources[i];
        expect(compact).toMatchObject({
          name: full.name,
          url: `${appUrl}resources/${full.id}`,
          subjectUrl: full.subjectUrl,
          categorySlug: full.categorySlug,
          categoryGroupSlug: full.categoryGroupSlug ?? null,
          license: full.license,
          moduleType: full.moduleType,
          ueVersions: full.ueVersions,
          githubStars: full.githubStars,
          isArchived: full.isArchived,
        });
        expect(compact.description!.length).toBeLessThanOrEqual(280);
        expect(full.description.startsWith(compact.description!.replace(/…$/, ''))).toBe(true);
      });
    });

    it('then search_catalog with no arguments matches /api/catalog with none', async () => {
      const body = JSON.parse(text(await client.callTool({ name: 'search_catalog', arguments: {} }))) as { total: number; resources: CompactResource[] };
      const expected = JSON.parse(await api('/api/catalog')) as { total: number; resources: CatalogResource[] };

      expect(body.total).toBe(expected.total);
      expect(body.resources.map((r) => r.id)).toEqual(expected.resources.map((r) => r.id));
    });

    it('then get_resource returns exactly the body of /api/resources/:id', async () => {
      const result = await client.callTool({ name: 'get_resource', arguments: { id: 'res-1' } });

      expect((result as ToolResult).isError).toBeFalsy();
      expect(text(result)).toBe(await api('/api/resources/res-1'));
      expect(JSON.parse(text(result)).images).toHaveLength(1);
    });

    it('then get_resource for a rejected listing is a tool error, as the API answers 404', async () => {
      const rejected = records.find((r) => r.curation?.status === 'rejected')!;
      const result = (await client.callTool({ name: 'get_resource', arguments: { id: rejected.id } })) as ToolResult;

      expect(result.isError).toBe(true);
      expect((await server.fetch(`/api/resources/${rejected.id}`)).status).toBe(404);
    });

    it('then list_filter_values lists every value the visible catalog uses, each of which filters /api/catalog to its count', async () => {
      const values = JSON.parse(text(await client.callTool({ name: 'list_filter_values', arguments: {} }))) as {
        categoryGroups: Array<{ slug: string; name: string; count: number }>;
        categories: Array<{ slug: string; name: string; groupSlug: string | null; count: number }>;
        ueVersions: Array<{ value: string; count: number }>;
        licenses: Array<{ value: string; count: number }>;
        moduleTypes: Array<{ value: string; count: number }>;
        sorts: string[];
      };

      const unique = (items: Array<string | null | undefined>) => [...new Set(items.filter((v): v is string => !!v))].sort();
      expect(values.categories.map((c) => c.slug).sort()).toEqual(unique(visible.map((r) => r.categorySlug)));
      expect(values.categoryGroups.map((c) => c.slug).sort()).toEqual(unique(visible.map((r) => r.categoryGroupSlug)));
      expect(values.ueVersions.map((v) => v.value).sort()).toEqual(unique(visible.flatMap((r) => r.ueVersions)));
      expect(values.licenses.map((v) => v.value).sort()).toEqual(unique(visible.map((r) => r.license)));
      expect(values.moduleTypes.map((v) => v.value).sort()).toEqual(unique(visible.map((r) => r.moduleType)));
      expect(values.sorts).toContain('popular');

      const checks: Array<[string, string, number]> = [
        ...values.categories.map((c): [string, string, number] => ['category', c.slug, c.count]),
        ...values.categoryGroups.map((c): [string, string, number] => ['categoryGroup', c.slug, c.count]),
        ...values.ueVersions.map((v): [string, string, number] => ['ue', v.value, v.count]),
        ...values.licenses.map((v): [string, string, number] => ['license', v.value, v.count]),
        ...values.moduleTypes.map((v): [string, string, number] => ['moduleType', v.value, v.count]),
      ];
      for (const [parameter, value, count] of checks) {
        const page = JSON.parse(await api(`/api/catalog?showArchived=1&limit=1&${parameter}=${encodeURIComponent(value)}`)) as { total: number };
        expect(page.total, `${parameter}=${value}`).toBe(count);
      }
    });

    it('then invalid input is a tool error with the API message, not a crash', async () => {
      const result = (await client.callTool({ name: 'search_catalog', arguments: { limit: 1000 } })) as ToolResult;

      expect(result.isError).toBe(true);
      expect(text(result)).toContain('limit must be a whole number from 1 to 100');
    });
  });
});

describe('given the MCP endpoint of the staging Worker in local workerd', () => {
  let root: string;
  let server: TestHarness;
  const staging = siteAddress('staging');
  const production = siteAddress('production');

  function initialize(origin: string): Promise<Response> {
    return server.fetch('/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', origin },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'staging-check', version: '1' } },
      }),
    });
  }

  beforeAll(async () => {
    const copy = copyWorkerProject('worker-mcp-staging-');
    root = copy.root;
    server = createTestHarness({ root: copy.workerRoot, workers: [{ configPath: './wrangler.jsonc', env: 'staging' }] });
    await server.listen();
    await server.getWorker<{ DB: D1Database }>().applyD1Migrations('DB');
  });

  afterAll(async () => {
    await server?.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('when a browser on the staging site connects, then it is allowed and the server names the staging site', async () => {
    const response = await initialize(staging.origin);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { result: { serverInfo: { websiteUrl: string } } };
    expect(body.result.serverInfo.websiteUrl).toBe(staging.appUrl);
  });

  it('when a page on the production site connects, then the staging endpoint refuses it', async () => {
    const response = await initialize(production.origin);
    expect(response.status).toBe(403);
  });
});
