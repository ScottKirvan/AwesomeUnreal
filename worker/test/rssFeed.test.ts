import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { D1Database } from '@cloudflare/workers-types';
import { SaxesParser } from 'saxes';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestHarness, type TestHarness } from 'wrangler';
import { generateCategoryRss } from '../../app/src/lib/generators.js';
import type { CatalogResource } from '../../app/src/lib/types.js';
import { siteAddress } from '../../site-address.mjs';
import { catalogRecords } from './catalogRecords.js';
import { loadIntoD1 } from './d1Target.js';
import { d1Baseline } from './freshState.js';
import { copyWorkerProject } from './workerProject.js';

interface XmlElement {
  name: string;
  attributes: Record<string, string>;
  children: XmlElement[];
  text: string;
}

// A strict XML 1.0 parser with namespaces: any well-formedness error throws.
function parseXml(xml: string): XmlElement {
  const parser = new SaxesParser({ xmlns: true });
  const document: XmlElement = { name: '#document', attributes: {}, children: [], text: '' };
  const open = [document];
  parser.on('error', (error) => {
    throw error;
  });
  parser.on('opentag', (tag) => {
    const element: XmlElement = {
      name: tag.name,
      attributes: Object.fromEntries(Object.entries(tag.attributes).map(([name, attribute]) => [name, attribute.value])),
      children: [],
      text: '',
    };
    open[open.length - 1].children.push(element);
    open.push(element);
  });
  parser.on('text', (text) => {
    open[open.length - 1].text += text;
  });
  parser.on('closetag', () => {
    open.pop();
  });
  parser.write(xml).close();
  expect(document.children).toHaveLength(1);
  return document.children[0];
}

function child(element: XmlElement, name: string): XmlElement {
  const found = element.children.find((c) => c.name === name);
  if (!found) throw new Error(`<${element.name}> has no <${name}>`);
  return found;
}

function channelOf(xml: string): XmlElement {
  const rss = parseXml(xml);
  expect(rss.name).toBe('rss');
  expect(rss.attributes.version).toBe('2.0');
  return child(rss, 'channel');
}

function itemsOf(xml: string): XmlElement[] {
  return channelOf(xml).children.filter((c) => c.name === 'item');
}

const itemBlocks = (xml: string) => xml.match(/ {4}<item>\n[\s\S]*?\n {4}<\/item>/g) ?? [];

const { appUrl } = siteAddress('production');
const STATIC_SHADOW = '<rss>a static file at the dynamic feed path</rss>';
const STATIC_AI_FEED = '<rss>the static AI feed</rss>';

interface CatalogBody {
  total: number;
  resources: CatalogResource[];
}

describe('given the dynamic RSS feed of the production Worker on local D1, with static feeds staged beside it', () => {
  let root: string;
  let server: TestHarness;
  let db: D1Database;
  let restoreMigrated: () => Promise<void>;
  const records = catalogRecords(240);

  const get = (url: string, init: { method?: string; headers?: Record<string, string> } = {}) => server.fetch(url, init);

  async function text(url: string): Promise<string> {
    const response = await get(url);
    expect(response.status, url).toBe(200);
    return response.text();
  }

  async function api(search: string): Promise<CatalogBody> {
    const response = await get(`/api/catalog?${search}`);
    expect(response.status, search).toBe(200);
    return (await response.json()) as CatalogBody;
  }

  beforeAll(async () => {
    const copy = copyWorkerProject('worker-rss-feed-');
    root = copy.root;
    const feeds = path.join(copy.workerRoot, '.assets', 'feeds');
    mkdirSync(feeds, { recursive: true });
    writeFileSync(path.join(feeds, 'rss.xml'), STATIC_SHADOW);
    writeFileSync(path.join(feeds, 'ai.xml'), STATIC_AI_FEED);
    server = createTestHarness({ root: copy.workerRoot, workers: [{ configPath: './wrangler.jsonc' }] });
    await server.listen();
    const worker = server.getWorker<{ DB: D1Database }>();
    await worker.applyD1Migrations('DB');
    ({ DB: db } = await worker.getEnv());
    restoreMigrated = await d1Baseline(db);
  });

  beforeEach(async () => {
    await restoreMigrated();
    await loadIntoD1(db, records);
  });

  afterAll(async () => {
    await server?.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('then a parser that is strict about XML 1.0 rejects a control character, so the parses below prove well-formedness', () => {
    expect(() => parseXml('<a>\u0001</a>')).toThrow();
    expect(() => parseXml('<a>&</a>')).toThrow();
  });

  it('when asked with any /api/catalog query, then it lists the same resources in the same order, each item as the static category feeds render it', async () => {
    const searches = [
      '',
      'showArchived=1&limit=100',
      'q=voxel',
      'q=ag&sort=created',
      'sort=name&dir=asc&limit=100&offset=100',
      'category=ai,audio&ue=UE5',
      'category=ai&category=audio&ue=UE5&utm_source=feed',
      'license=MIT&moduleType=runtime,both&sort=stars',
      'categoryGroup=tools&showArchived=1&sort=updated&dir=asc',
      'sort=ue&limit=7&offset=3',
      'q=no such text anywhere',
    ];
    for (const search of searches) {
      const expected = await api(search);
      const feed = await text(`/feeds/rss.xml?${search}`);

      const items = itemsOf(feed);
      expect(items.map((item) => child(item, 'guid').text), search).toEqual(expected.resources.map((r) => r.id));
      const staticFeed = generateCategoryRss('Any', 'any', expected.resources, appUrl, 'Thu, 01 Jan 2026 00:00:00 GMT');
      expect(itemBlocks(feed), search).toEqual(itemBlocks(staticFeed));
      expect(itemBlocks(feed)).toHaveLength(expected.resources.length);
    }
    expect((await api('q=voxel')).resources.length).toBeGreaterThan(0);
  });

  it('then every item carries the title, link, guid, description, comments and date of its resource, with absolute URLs on the app address', async () => {
    const [resource] = (await api('sort=name&limit=1')).resources;
    const [item] = itemsOf(await text('/feeds/rss.xml?sort=name&limit=1'));

    expect(child(item, 'title').text).toBe(resource.name);
    expect(child(item, 'link').text).toBe(resource.subjectUrl);
    expect(child(item, 'guid').attributes.isPermaLink).toBe('false');
    expect(child(item, 'description').text.startsWith(resource.description)).toBe(true);
    expect(child(item, 'comments').text).toBe(`${appUrl}resources/${resource.id}`);
    if (resource.lastPushedAt) expect(child(item, 'pubDate').text).toBe(new Date(resource.lastPushedAt).toUTCString());
  });

  it('then the channel names the query, links to the app, and its atom:link rel="self" is the canonical URL of the request', async () => {
    const feed = await text('/feeds/rss.xml?ue=UE5&category=audio,ai&q=%20Voxel%20&ue=5.4&utm_source=x');
    const channel = channelOf(feed);

    expect(child(channel, 'title').text).toBe('Awesome Unreal — search "voxel"; category ai, audio; UE 5.4, UE5');
    expect(child(channel, 'description').text).toBe(
      'Unreal Engine resources matching search "voxel"; category ai, audio; UE 5.4, UE5, sorted by popular (descending), results 1 to 50',
    );
    expect(child(channel, 'link').text).toBe(appUrl.replace(/\/$/, ''));
    const self = channel.children.find((c) => c.name === 'atom:link');
    expect(self?.attributes).toMatchObject({ rel: 'self', type: 'application/rss+xml' });
    const href = new URL(self?.attributes.href ?? '');
    expect(href.pathname + href.search).toBe(
      '/feeds/rss.xml?q=voxel&category=ai%2Caudio&ue=5.4%2CUE5&sort=popular&dir=desc&limit=50&offset=0',
    );
    expect(href.origin).toMatch(/^http/);

    const respelled = await text('/feeds/rss.xml?q=voxel&category=ai&category=audio&ue=5.4,UE5');
    expect(respelled).toBe(feed);

    const all = channelOf(await text('/feeds/rss.xml?sort=name&dir=asc&limit=20&offset=40&showArchived=1'));
    expect(child(all, 'title').text).toBe('Awesome Unreal — including archived');
    expect(child(all, 'description').text).toBe(
      'Unreal Engine resources matching including archived, sorted by name (ascending), results 41 to 60',
    );
    expect(child(channelOf(await text('/feeds/rss.xml')), 'title').text).toBe('Awesome Unreal — all resources');
  });

  it('given names, descriptions and a query with markup, quotes, non-ASCII and control characters, then the feed parses and keeps the text', async () => {
    const raw = 'Tom & Jerry <b>"quoted"</b> \'apos\' Über 日本 😀\u0001\u0008\u000b\u001f￾ end';
    const kept = 'Tom & Jerry <b>"quoted"</b> \'apos\' Über 日本 😀 end';
    const [base] = catalogRecords(1, 5);
    const tricky: CatalogResource = {
      ...base,
      id: 'tricky&<id>',
      name: raw,
      description: `${raw} ]]> --> <![CDATA[`,
      subjectUrl: 'https://example.test/tool?a=1&b=<2>',
      license: 'MIT & "Apache"',
      githubStars: 42,
      isArchived: false,
      ueVersions: ['5.4'],
    };
    await loadIntoD1(db, [tricky, ...records]);

    const feed = await text(`/feeds/rss.xml?q=${encodeURIComponent('tom & jerry <b>"quoted"')}`);
    const channel = channelOf(feed);
    const items = itemsOf(feed);

    expect(child(channel, 'title').text).toBe('Awesome Unreal — search "tom & jerry <b>"quoted""');
    expect(items).toHaveLength(1);
    expect(child(items[0], 'title').text).toBe(kept);
    expect(child(items[0], 'guid').text).toBe('tricky&<id>');
    expect(child(items[0], 'link').text).toBe('https://example.test/tool?a=1&b=<2>');
    expect(child(items[0], 'comments').text).toBe(`${appUrl}resources/tricky&<id>`);
    expect(child(items[0], 'description').text).toBe(`${kept} ]]> --> <![CDATA[ | License: MIT & "Apache" | Stars: 42 | UE: 5.4`);
    const self = new URL(channel.children.find((c) => c.name === 'atom:link')?.attributes.href ?? '');
    expect(self.searchParams.get('q')).toBe('tom & jerry <b>"quoted"');
  });

  it('then it is served as RSS with no-cache and an ETag, and HEAD gets the headers without a body', async () => {
    const response = await get('/feeds/rss.xml?limit=3');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/rss+xml; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('no-cache');
    expect(response.headers.get('etag')).toMatch(/^"[0-9a-f]{32}"$/);
    await response.text();

    const head = await get('/feeds/rss.xml?limit=3', { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(head.headers.get('content-type')).toBe('application/rss+xml; charset=utf-8');
    expect(head.headers.get('etag')).toBe(response.headers.get('etag'));
    expect(await head.text()).toBe('');
  });

  it.each(['POST', 'PUT', 'DELETE'])('when %s is sent, then 405 with Allow: GET, HEAD', async (method) => {
    const response = await get('/feeds/rss.xml', { method });
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('GET, HEAD');
    expect(await response.json()).toEqual({ error: 'method_not_allowed' });
  });

  it('when a parameter is invalid, then the same 400 JSON error as /api/catalog', async () => {
    for (const search of ['moduleType=plugin', 'sort=name&sort=stars', 'limit=101', 'offset=-1', 'showArchived=yes']) {
      const fromApi = await get(`/api/catalog?${search}`);
      const fromFeed = await get(`/feeds/rss.xml?${search}`);
      expect(fromFeed.status, search).toBe(400);
      expect(fromFeed.headers.get('content-type')).toBe('application/json; charset=utf-8');
      expect(fromFeed.headers.get('cache-control')).toBe('no-store');
      expect(await fromFeed.json(), search).toEqual(await fromApi.json());
    }
  });

  it('then it holds 50 items by default and never more than 100', async () => {
    expect(itemsOf(await text('/feeds/rss.xml?showArchived=1'))).toHaveLength(50);
    expect(itemsOf(await text('/feeds/rss.xml?showArchived=1&limit=100'))).toHaveLength(100);
    expect((await get('/feeds/rss.xml?limit=101')).status).toBe(400);
  });

  it('when the search index changes without a generation bump, then the cached feed is served; after a bump, the new one', async () => {
    const url = '/feeds/rss.xml?q=voxel&ue=5.7,UE5&limit=100';
    const first = await text(url);
    expect(itemsOf(first).length).toBeGreaterThan(0);

    await db.prepare(`INSERT INTO resources_fts(resources_fts) VALUES ('delete-all')`).run();

    expect(itemsOf(await text('/feeds/rss.xml?q=terrain&limit=100'))).toHaveLength(0);
    expect(await text(url)).toBe(first);
    expect(await text('/feeds/rss.xml?limit=100&ue=UE5&ue=5.7&q=Voxel&utm=x')).toBe(first);

    await db.prepare(`INSERT INTO resources_fts(resources_fts) VALUES ('rebuild')`).run();
    await db.prepare(`UPDATE cache_generation SET generation = generation + 1`).run();
    expect(itemsOf(await text('/feeds/rss.xml?q=terrain&limit=100')).length).toBeGreaterThan(0);
  });

  it('when a record changes, then the next request shows it', async () => {
    const [target] = (await api('sort=name&limit=1')).resources;
    expect(child(itemsOf(await text('/feeds/rss.xml?sort=name&limit=1'))[0], 'guid').text).toBe(target.id);

    await loadIntoD1(db, records.map((r) => (r.id === target.id ? { ...r, name: 'zzz Renamed' } : r)));

    const [first] = itemsOf(await text('/feeds/rss.xml?sort=name&limit=1'));
    expect(child(first, 'guid').text).not.toBe(target.id);
    const [last] = itemsOf(await text('/feeds/rss.xml?sort=name&dir=desc&limit=1'));
    expect(child(last, 'title').text).toBe('zzz Renamed');
  });

  it('given If-None-Match with the current ETag, then 304 with no body; with an old one after a change, then 200 and a new ETag', async () => {
    const url = '/feeds/rss.xml?sort=name&limit=5';
    const first = await get(url);
    const etag = first.headers.get('etag') ?? '';
    const body = await first.text();
    expect(etag).not.toBe('');

    for (const ifNoneMatch of [etag, `W/${etag}`, `"other", ${etag}`, '*']) {
      const notModified = await get(url, { headers: { 'if-none-match': ifNoneMatch } });
      expect(notModified.status, ifNoneMatch).toBe(304);
      expect(notModified.headers.get('etag')).toBe(etag);
      expect(notModified.headers.get('cache-control')).toBe('no-cache');
      expect(await notModified.text()).toBe('');
    }
    const head = await get(url, { method: 'HEAD', headers: { 'if-none-match': etag } });
    expect(head.status).toBe(304);
    await head.text();

    const other = await get(url, { headers: { 'if-none-match': '"other"' } });
    expect(other.status).toBe(200);
    expect(await other.text()).toBe(body);

    const [target] = (await api('sort=name&limit=1')).resources;
    await loadIntoD1(db, records.map((r) => (r.id === target.id ? { ...r, description: 'Changed.' } : r)));

    const changed = await get(url, { headers: { 'if-none-match': etag } });
    expect(changed.status).toBe(200);
    expect(changed.headers.get('etag')).not.toBe(etag);
    expect(await changed.text()).toContain('Changed.');
  });

  it('given a static file staged at feeds/rss.xml, then /feeds/rss.xml is still the Worker feed, and the other static feeds are still served', async () => {
    const response = await get('/feeds/rss.xml');
    expect(response.headers.get('content-type')).toBe('application/rss+xml; charset=utf-8');
    const body = await response.text();
    expect(body).not.toBe(STATIC_SHADOW);
    expect(itemsOf(body)).toHaveLength(50);

    expect(await text('/feeds/ai.xml')).toBe(STATIC_AI_FEED);
  });
});

describe('given the dynamic RSS feed of the staging Worker on local D1', () => {
  let root: string;
  let server: TestHarness;
  const staging = siteAddress('staging');
  const production = siteAddress('production');

  beforeAll(async () => {
    const copy = copyWorkerProject('worker-rss-feed-staging-');
    root = copy.root;
    server = createTestHarness({ root: copy.workerRoot, workers: [{ configPath: './wrangler.jsonc', env: 'staging' }] });
    await server.listen();
    const worker = server.getWorker<{ DB: D1Database }>();
    await worker.applyD1Migrations('DB');
    await loadIntoD1((await worker.getEnv()).DB, catalogRecords(3));
  });

  afterAll(async () => {
    await server?.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('then the channel and every item link to the staging app, and nothing names the production address', async () => {
    const response = await server.fetch('/feeds/rss.xml?showArchived=1');
    expect(response.status).toBe(200);
    const feed = await response.text();
    expect(child(channelOf(feed), 'link').text).toBe(staging.appUrl.replace(/\/$/, ''));
    const items = itemsOf(feed);
    expect(items).toHaveLength(3);
    for (const item of items) expect(child(item, 'comments').text).toMatch(new RegExp(`^${staging.appUrl}resources/`));
    expect(feed).not.toContain(production.origin);
  });
});
