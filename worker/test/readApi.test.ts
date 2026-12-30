import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { D1Database, R2Bucket } from '@cloudflare/workers-types';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestHarness, type TestHarness } from 'wrangler';
import { defaultDirForKey, sortItems, ueVersionScore, type SortDir, type SortKey } from '../../app/src/lib/sort.js';
import type { CatalogResource } from '../../app/src/lib/types.js';
import { siteRecords } from '../scripts/load-catalog.mjs';
import { catalogRecords } from './catalogRecords.js';
import { loadIntoD1 } from './d1Target.js';
import { d1Baseline, emptyBucket } from './freshState.js';
import { copyWorkerProject } from './workerProject.js';

interface Bindings {
  DB: D1Database;
  BUCKET: R2Bucket;
}

interface CatalogBody {
  total: number;
  offset: number;
  limit: number;
  resources: CatalogResource[];
}

const loadCatalog = loadIntoD1;
const NOW = '2026-12-20T00:00:00Z';

// The app's catalog page (app/src/pages/index.astro): the fields each card carries, its
// filter predicate, and sortItems from app/src/lib/sort.ts, over the records loadCatalog
// keeps (curation status 'rejected' removed).
interface AppQuery {
  q?: string;
  categoryGroup?: string[];
  category?: string[];
  ue?: string[];
  license?: string[];
  moduleType?: string[];
  showArchived?: boolean;
  sort?: SortKey;
  dir?: SortDir;
}

function appCatalogIds(records: readonly CatalogResource[], query: AppQuery): string[] {
  const has = (selected: string[] | undefined, value: string) => !selected?.length || selected.includes(value);
  const q = (query.q ?? '').trim().toLowerCase();
  const cards = records
    .filter((r) => r.curation?.status !== 'rejected')
    .map((r, order) => {
      const pushed = r.defaultBranchCommittedAt || r.lastPushedAt;
      return {
        r,
        order,
        stars: r.githubStars,
        starsLastYear: r.starsLastYear,
        forks: r.githubForks ?? 0,
        pushedAt: pushed ? Date.parse(pushed) || 0 : 0,
        createdAt: r.repoCreatedAt ? Date.parse(r.repoCreatedAt) || 0 : 0,
        ueScore: ueVersionScore(r.ueVersions),
        name: r.name.toLowerCase(),
        author: (r.upluginMeta?.createdBy || r.githubOwner || '').toLowerCase(),
        sponsorable: (r.fundingLinks ?? []).length > 0 ? 1 : 0,
        isArchived: r.isArchived,
        text: [
          r.name.toLowerCase(),
          r.description.toLowerCase(),
          (r.githubOwner ?? '').toLowerCase(),
          (r.upluginMeta?.createdBy || r.githubOwner || '').toLowerCase(),
          (r.contributors ?? []).filter((c) => !c.isBot).map((c) => c.login.toLowerCase()).join(','),
          (r.topics ?? []).join(',').toLowerCase(),
          r.category.toLowerCase(),
          (r.categoryGroup ?? '').toLowerCase(),
        ],
      };
    })
    .filter((c) =>
      (!q || c.text.some((field) => field.includes(q))) &&
      has(query.categoryGroup, c.r.categoryGroupSlug ?? '') &&
      has(query.category, c.r.categorySlug) &&
      (!query.ue?.length || c.r.ueVersions.some((v) => query.ue?.includes(v))) &&
      has(query.license, c.r.license ?? '') &&
      has(query.moduleType, c.r.moduleType) &&
      (query.showArchived || !c.r.isArchived));
  // The app reads dir only alongside sort.
  const sort = query.sort ?? 'popular';
  const dir = query.sort && query.dir ? query.dir : defaultDirForKey(sort);
  return sortItems(cards, sort, dir).map((c) => c.r.id);
}

function searchOf(query: AppQuery): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (Array.isArray(value)) params.set(key, value.join(','));
    else if (typeof value === 'boolean') params.set(key, value ? '1' : '0');
    else if (value !== undefined) params.set(key, value);
  }
  return params.toString();
}

describe('given the read API on local D1 and R2', () => {
  let root: string;
  let server: TestHarness;
  let db: D1Database;
  let bucket: R2Bucket;
  let restoreMigrated: () => Promise<void>;
  const records = catalogRecords(240);

  function get(url: string, method: 'GET' | 'HEAD' = 'GET') {
    return server.fetch(url, { method });
  }

  async function getJson<T>(url: string): Promise<T> {
    const response = await get(url);
    expect(response.status, url).toBe(200);
    return (await response.json()) as T;
  }

  // Every page of a query at the maximum page size, joined.
  async function allPages(search: string): Promise<{ total: number; resources: CatalogResource[] }> {
    const resources: CatalogResource[] = [];
    let total = 0;
    do {
      const separator = search ? '&' : '';
      const page = await getJson<CatalogBody>(`/api/catalog?${search}${separator}limit=100&offset=${resources.length}`);
      expect(page.limit).toBe(100);
      total = page.total;
      resources.push(...page.resources);
      if (page.resources.length === 0) break;
    } while (resources.length < total);
    return { total, resources };
  }

  async function insertImage(id: string, resourceId: string, sortOrder: number, bytes = `bytes of ${id}`) {
    const key = `images/${resourceId}/${id}.webp`;
    await bucket.put(key, bytes);
    await db
      .prepare(
        `INSERT INTO resource_images (id, resource_id, r2_key, alt_text, sort_order, width, height, content_type, bytes, uploaded_by, created_at)
         VALUES (?, ?, ?, ?, ?, 640, 360, 'image/webp', ?, 'admin@example.com', '2026-12-20T00:00:00Z')`,
      )
      .bind(id, resourceId, key, `Screenshot ${id}`, sortOrder, bytes.length)
      .run();
  }

  beforeAll(async () => {
    const copy = copyWorkerProject('worker-read-api-');
    root = copy.root;
    server = createTestHarness({ root: copy.workerRoot, workers: [{ configPath: './wrangler.jsonc' }] });
    await server.listen();
    const worker = server.getWorker<Bindings>();
    await worker.applyD1Migrations('DB');
    ({ DB: db, BUCKET: bucket } = await worker.getEnv());
    restoreMigrated = await d1Baseline(db);
  });

  beforeEach(async () => {
    await restoreMigrated();
    await emptyBucket(bucket);
  });

  afterAll(async () => {
    await server?.close();
    rmSync(root, { recursive: true, force: true });
  });

  describe('given a loaded catalog of 240 records', () => {
    beforeEach(async () => {
      await loadCatalog(db, records);
    });

    it('when GET /api/catalog is called, then it returns the visible records exactly as stored, in the app default order', async () => {
      const body = await allPages('');

      const expected = appCatalogIds(records, {});
      expect(body.total).toBe(expected.length);
      expect(body.resources.map((r) => r.id)).toEqual(expected);
      const byId = new Map(records.map((r) => [r.id, r]));
      for (const resource of body.resources) expect(resource).toStrictEqual(byId.get(resource.id));
    });

    it('when no limit is given, then the first 50 are returned with the total', async () => {
      const body = await getJson<CatalogBody>('/api/catalog');

      expect(body).toMatchObject({ offset: 0, limit: 50 });
      expect(body.resources.map((r) => r.id)).toEqual(appCatalogIds(records, {}).slice(0, 50));
    });

    it('when paging with offset and limit, then the pages are consecutive slices of the same order', async () => {
      const expected = appCatalogIds(records, { sort: 'stars' });
      const pages: string[] = [];
      for (let offset = 0; offset < expected.length + 30; offset += 30) {
        const body = await getJson<CatalogBody>(`/api/catalog?sort=stars&limit=30&offset=${offset}`);
        expect(body.total).toBe(expected.length);
        pages.push(...body.resources.map((r) => r.id));
      }
      expect(pages).toEqual(expected);
    });

    it('when filtering, searching and sorting, then the results and order match the app catalog page', async () => {
      const queries: AppQuery[] = [
        { showArchived: true },
        { showArchived: false },
        { q: 'VOXEL' },
        { q: '  terrain ' },
        { q: 'über' },
        { q: 'ag' },
        { q: 'a' },
        { q: 'owner1' },
        { q: 'maker 3' },
        { q: 'helper7' },
        { q: 'dependabot' },
        { q: 'marching-cubes' },
        { q: 'networking too' },
        { q: 'learning' },
        { q: 'lorem ipsum' },
        { q: 'no such text anywhere' },
        { q: 'a"b or c*' },
        { q: '%' },
        { q: '_' },
        { q: ' T. ' },
        { q: 'Üb' },
        { q: 'ö' },
        { q: 'ÁG' },
        { q: 'owner3,helper3' },
        { q: 'multiplayer,cpp' },
        { q: ',' },
        { q: '"vox' },
        { q: '"' },
        { dir: 'asc' },
        { dir: 'asc', showArchived: true, category: ['ai'] },
        { categoryGroup: ['plugins'] },
        { categoryGroup: ['tools', 'learning'], showArchived: true },
        { category: ['ai', 'audio'] },
        { category: ['misc'] },
        { ue: ['5.7'] },
        { ue: ['UE4', '5.3'] },
        { license: ['MIT'] },
        { license: ['Apache-2.0', 'GPL-3.0'] },
        { moduleType: ['runtime', 'both'] },
        { moduleType: ['unknown'] },
        { q: 'shader', category: ['ai', 'audio', 'networking'], ue: ['UE5', '5.4'], showArchived: true, sort: 'name' },
        ...(['popular', 'readme', 'stars', 'updated', 'name', 'author', 'sponsorable', 'forks', 'created', 'ue'] as const)
          .flatMap((sort) => [{ sort }, { sort, dir: 'asc' as const }, { sort, dir: 'desc' as const, showArchived: true }]),
      ];
      for (const query of queries) {
        const url = `/api/catalog?${searchOf(query)}`;
        const body = await allPages(searchOf(query));
        const expected = appCatalogIds(records, query);
        const matchesNothing = ['no such text anywhere', 'dependabot', 'a"b or c*', '%'].includes(query.q ?? '');
        expect(expected.length > 0, `${url} matches something`).toBe(!matchesNothing);
        expect(body.resources.map((r) => r.id), url).toEqual(expected);
        expect(body.total, url).toBe(expected.length);
      }
    });

    it('then staging and fork records are listed, rejected ones are not, and archived ones only when asked', async () => {
      const ids = (await allPages('')).resources.map((r) => r.id);
      const withArchived = (await allPages('showArchived=1')).resources.map((r) => r.id);
      const staging = records.filter((r) => r.isStaging && !r.isArchived && r.curation?.status !== 'rejected');
      const forks = records.filter((r) => r.isFork && !r.isArchived && r.curation?.status !== 'rejected');
      expect(staging.length).toBeGreaterThan(0);
      expect(forks.length).toBeGreaterThan(0);
      for (const r of [...staging, ...forks]) expect(ids).toContain(r.id);
      for (const r of records.filter((x) => x.curation?.status === 'rejected')) expect(withArchived).not.toContain(r.id);
      for (const r of records.filter((x) => x.isArchived && x.curation?.status !== 'rejected')) {
        expect(ids).not.toContain(r.id);
        expect(withArchived).toContain(r.id);
      }
    });

    it('then the catalog response is JSON with no-cache for browsers', async () => {
      const response = await get('/api/catalog?limit=1');

      expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
      expect(response.headers.get('cache-control')).toBe('no-cache');
    });

    it('when HEAD /api/catalog is called, then it answers 200 with the headers and no body', async () => {
      const response = await get('/api/catalog?limit=1', 'HEAD');

      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
      expect(await response.text()).toBe('');
    });

    it('when a parameter is invalid, then 400 with a JSON error naming it, and unknown parameters are ignored', async () => {
      const bad = await get('/api/catalog?moduleType=plugin');
      expect(bad.status).toBe(400);
      expect(await bad.json()).toMatchObject({ error: 'invalid_parameter', parameter: 'moduleType' });

      const withUnknown = await getJson<CatalogBody>('/api/catalog?limit=5&utm_source=feed');
      const without = await getJson<CatalogBody>('/api/catalog?limit=5');
      expect(withUnknown).toEqual(without);
    });

    it('when a record changes, is added or is removed, then the next identical request reflects it', async () => {
      const ids = async () => (await allPages('sort=name')).resources.map((r) => r.id);
      const first = await allPages('sort=name');
      const target = first.resources[0];

      const renamed = records.map((r) => (r.id === target.id ? { ...r, name: 'zzz Renamed' } : r));
      await loadCatalog(db, renamed);
      expect(await ids()).toEqual(appCatalogIds(renamed, { sort: 'name' }));
      expect(await ids()).not.toEqual(first.resources.map((r) => r.id));

      const added: CatalogResource = { ...records[0], id: 'res-new', subjectUrl: 'https://github.com/new/one', name: 'New One', isArchived: false };
      const withAdded = [...renamed.slice(0, 5), added, ...renamed.slice(5)];
      await loadCatalog(db, withAdded);
      expect(await ids()).toEqual(appCatalogIds(withAdded, { sort: 'name' }));

      await loadCatalog(db, renamed);
      expect(await ids()).toEqual(appCatalogIds(renamed, { sort: 'name' }));
    });

    it('when the catalog is reordered, then the README sort and every tie-break follow the new order', async () => {
      const reordered = [...records.slice(120), ...records.slice(40, 120).reverse(), ...records.slice(0, 40)];
      const result = await loadCatalog(db, reordered);
      expect(result).toMatchObject({ inserted: 0, updated: 0, deleted: 0 });
      expect(result.reordered).toBeGreaterThan(0);

      for (const query of [{ sort: 'readme' as const }, { sort: 'readme' as const, dir: 'desc' as const }, { sort: 'sponsorable' as const }, { sort: 'ue' as const }, {}]) {
        expect((await allPages(searchOf(query))).resources.map((r) => r.id), JSON.stringify(query)).toEqual(appCatalogIds(reordered, query));
      }
    });

    it('when the search index changes without a generation bump, then the cached response is served, under the normalized key', async () => {
      const url = '/api/catalog?q=voxel&ue=5.7,UE5&limit=100';
      const first = await getJson<CatalogBody>(url);
      expect(first.total).toBeGreaterThan(0);

      await db.prepare(`INSERT INTO resources_fts(resources_fts) VALUES ('delete-all')`).run();

      const uncached = await getJson<CatalogBody>('/api/catalog?q=terrain&limit=100');
      expect(uncached.total).toBe(0);
      expect(await getJson<CatalogBody>(url)).toEqual(first);
      expect(await getJson<CatalogBody>('/api/catalog?limit=100&ue=UE5&ue=5.7&q=Voxel&utm=x')).toEqual(first);

      await db.prepare(`INSERT INTO resources_fts(resources_fts) VALUES ('rebuild')`).run();
      await db.prepare(`UPDATE cache_generation SET generation = generation + 1`).run();
      expect((await getJson<CatalogBody>('/api/catalog?q=terrain&limit=100')).total).toBeGreaterThan(0);
    });
  });

  describe('given catalog.json records that the app curates and normalizes, loaded by the loader', () => {
    const [edited, rejected, unnormalized] = catalogRecords(3, 21).map((r) => ({ ...r, isArchived: false }));
    let appRoot: string;

    beforeEach(async () => {
      appRoot = mkdtempSync(path.join(tmpdir(), 'site-records-'));
      mkdirSync(path.join(appRoot, 'src/data'), { recursive: true });
      writeFileSync(path.join(appRoot, 'src/data/curation.json'), JSON.stringify({
        overrides: {
          [edited.id]: { status: 'approved', note: '', reviewedAt: NOW, fields: { license: 'Zlib', name: 'Edited Name' } },
          [rejected.id]: { status: 'rejected', note: 'Not a UE resource', reviewedAt: NOW },
        },
      }));
      const catalog = { resources: [edited, rejected, { ...unnormalized, ueVersions: ['5.07', 'ue5'] }] };
      await loadCatalog(db, siteRecords(catalog, appRoot));
    });

    afterEach(() => {
      rmSync(appRoot, { recursive: true, force: true });
    });

    it('then a curation field edit is what the API serves, filters and searches on', async () => {
      const body = await getJson<{ resource: CatalogResource }>(`/api/resources/${edited.id}`);
      expect(body.resource).toMatchObject({ name: 'Edited Name', license: 'Zlib', curation: { status: 'approved' } });
      expect((await getJson<CatalogBody>('/api/catalog?license=Zlib')).resources.map((r) => r.id)).toEqual([edited.id]);
      expect((await getJson<CatalogBody>('/api/catalog?q=edited%20name')).resources.map((r) => r.id)).toEqual([edited.id]);
    });

    it('then a rejected record is neither listed nor served, as the site has no page for it', async () => {
      expect((await allPages('showArchived=1')).resources.map((r) => r.id)).not.toContain(rejected.id);
      expect((await get(`/api/resources/${rejected.id}`)).status).toBe(404);
      expect((await get(`/api/resources/${rejected.id}/images`)).status).toBe(404);
      await insertImage('img-rejected', rejected.id, 0);
      expect((await get('/api/images/img-rejected')).status).toBe(404);
    });

    it('then UE versions are normalized as the site shows and filters them', async () => {
      const body = await getJson<{ resource: CatalogResource }>(`/api/resources/${unnormalized.id}`);
      expect(body.resource.ueVersions).toEqual(['5.7', 'UE5']);
      expect((await getJson<CatalogBody>('/api/catalog?ue=5.7')).resources.map((r) => r.id)).toContain(unnormalized.id);
    });
  });

  describe('given a resource with images', () => {
    const resource = catalogRecords(3, 9)[1];

    beforeEach(async () => {
      await loadCatalog(db, catalogRecords(3, 9));
      await insertImage('img-b', resource.id, 2);
      await insertImage('img-a', resource.id, 1);
      await insertImage('img-c', resource.id, 3);
    });

    it('when GET /api/resources/:id is called, then it returns the stored record and its images in order', async () => {
      const response = await get(`/api/resources/${resource.id}`);

      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
      expect(response.headers.get('cache-control')).toBe('no-cache');
      const body = (await response.json()) as { resource: CatalogResource; images: Array<Record<string, unknown>> };
      expect(Object.keys(body)).toEqual(['resource', 'images']);
      expect(body.resource).toStrictEqual(resource);
      expect(body.images).toEqual([
        { id: 'img-a', url: '/api/images/img-a', altText: 'Screenshot img-a', sortOrder: 1, width: 640, height: 360, contentType: 'image/webp' },
        { id: 'img-b', url: '/api/images/img-b', altText: 'Screenshot img-b', sortOrder: 2, width: 640, height: 360, contentType: 'image/webp' },
        { id: 'img-c', url: '/api/images/img-c', altText: 'Screenshot img-c', sortOrder: 3, width: 640, height: 360, contentType: 'image/webp' },
      ]);
    });

    it('when GET /api/resources/:id/images is called, then it returns the images in sort_order', async () => {
      const body = await getJson<{ images: Array<{ id: string }> }>(`/api/resources/${resource.id}/images`);

      expect(body.images.map((i) => i.id)).toEqual(['img-a', 'img-b', 'img-c']);
    });

    it('when an image URL from the listing is loaded, then it serves the R2 object with its content type', async () => {
      const { images } = await getJson<{ images: Array<{ url: string }> }>(`/api/resources/${resource.id}/images`);

      const response = await get(images[0].url);

      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('image/webp');
      expect(await response.text()).toBe('bytes of img-a');
    });

    it('when an image is added or removed, then the next listing reflects it', async () => {
      const url = `/api/resources/${resource.id}/images`;
      await getJson(url);
      await getJson(`/api/resources/${resource.id}`);

      await insertImage('img-0', resource.id, 0);
      expect((await getJson<{ images: Array<{ id: string }> }>(url)).images[0].id).toBe('img-0');
      expect((await getJson<{ images: Array<{ id: string }> }>(`/api/resources/${resource.id}`)).images[0].id).toBe('img-0');

      await db.prepare(`DELETE FROM resource_images WHERE id = 'img-0'`).run();
      expect((await getJson<{ images: Array<{ id: string }> }>(url)).images.map((i) => i.id)).toEqual(['img-a', 'img-b', 'img-c']);
    });

    it('when a resource has no images, then images is empty', async () => {
      const other = catalogRecords(3, 9)[0];
      expect((await getJson<{ images: unknown[] }>(`/api/resources/${other.id}`)).images).toEqual([]);
      expect((await getJson<{ images: unknown[] }>(`/api/resources/${other.id}/images`)).images).toEqual([]);
    });

    it('when an unknown id is asked for, then a JSON 404', async () => {
      for (const url of ['/api/resources/no-such-id', '/api/resources/no-such-id/images', '/api/images/no-such-image']) {
        const response = await get(url);
        expect(response.status, url).toBe(404);
        expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
        expect(await response.json()).toEqual({ error: 'not_found' });
      }
    });

    it('when HEAD /api/resources/:id is called, then 200 with no body', async () => {
      const response = await get(`/api/resources/${resource.id}`, 'HEAD');

      expect(response.status).toBe(200);
      expect(await response.text()).toBe('');
    });
  });
});
